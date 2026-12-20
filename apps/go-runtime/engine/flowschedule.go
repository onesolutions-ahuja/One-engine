package engine

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"
)

// Schedule-Triggered Flows, copying the main dispatcher: latest
// occurrence at or before now inside the catch-up window (Once and
// Daily 36h, Weekly 8 days, Monthly 35 days), deduped by a durable
// idempotency key, no auto-retry on failure. Each matching record
// runs in its own transaction with $Record set; one failure aborts
// the remaining records.

// latestOccurrence returns the most recent scheduled instant at or
// before now inside the catch-up window, if any.
func latestOccurrence(job scheduledJob, now time.Time) (time.Time, bool, error) {
	location, err := time.LoadLocation(job.TimeZone)
	if err != nil {
		if job.TimeZone == "" {
			location = time.UTC
		} else {
			return time.Time{}, false, flowErrorf("Invalid active Schedule-Triggered Flow configuration: %s", job.FlowAPIName)
		}
	}
	startDate, err := time.ParseInLocation("2006-01-02", job.StartDate, location)
	if err != nil {
		return time.Time{}, false, flowErrorf("Invalid active Schedule-Triggered Flow configuration: %s", job.FlowAPIName)
	}
	var hour, minute int
	if _, err := fmt.Sscanf(job.StartTime, "%d:%d", &hour, &minute); err != nil ||
		hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return time.Time{}, false, flowErrorf("Invalid active Schedule-Triggered Flow configuration: %s", job.FlowAPIName)
	}
	var maxAge time.Duration
	switch job.Frequency {
	case "Once", "Daily":
		maxAge = 36 * time.Hour
	case "Weekly":
		maxAge = 8 * 24 * time.Hour
	case "Monthly":
		maxAge = 35 * 24 * time.Hour
	default:
		return time.Time{}, false, flowErrorf("Invalid active Schedule-Triggered Flow configuration: %s", job.FlowAPIName)
	}
	localNow := now.In(location)
	var candidates []time.Time
	addCandidate := func(year int, month time.Month, day int) {
		date := time.Date(year, month, day, 0, 0, 0, 0, location)
		if date.Before(startDate) {
			return
		}
		wall := fmt.Sprintf("%04d-%02d-%02dT%02d:%02d", year, int(month), day, hour, minute)
		instant, err := parseLocalWallTime(wall, location)
		if err != nil {
			// Nonexistent local time: skipped for recurring,
			// throws for Once (handled by caller flag below).
			if job.Frequency == "Once" {
				candidates = append(candidates, time.Time{})
			}
			return
		}
		candidates = append(candidates, instant)
	}
	switch job.Frequency {
	case "Once":
		addCandidate(startDate.Year(), startDate.Month(), startDate.Day())
		if len(candidates) == 1 && candidates[0].IsZero() {
			return time.Time{}, false, flowErrorf("Scheduled Flow local time does not exist in this time zone: %s", job.FlowAPIName)
		}
	case "Daily":
		for offset := 0; offset <= 1; offset++ {
			day := localNow.AddDate(0, 0, -offset)
			addCandidate(day.Year(), day.Month(), day.Day())
		}
	case "Weekly":
		for offset := 0; offset <= 7; offset++ {
			day := localNow.AddDate(0, 0, -offset)
			date := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, location)
			days := int(date.Sub(startDate).Hours() / 24)
			if days >= 0 && days%7 == 0 {
				addCandidate(day.Year(), day.Month(), day.Day())
			}
		}
	case "Monthly":
		for offset := 0; offset <= 2; offset++ {
			month := time.Date(localNow.Year(), localNow.Month(), 1, 0, 0, 0, 0, location).AddDate(0, -offset, 0)
			lastDay := time.Date(month.Year(), month.Month()+1, 0, 0, 0, 0, 0, location).Day()
			day := startDate.Day()
			if day > lastDay {
				day = lastDay
			}
			addCandidate(month.Year(), month.Month(), day)
		}
	}
	var latest time.Time
	for _, candidate := range candidates {
		if candidate.IsZero() || candidate.After(now) {
			continue
		}
		if now.Sub(candidate) > maxAge {
			continue
		}
		if candidate.After(latest) {
			latest = candidate
		}
	}
	return latest, !latest.IsZero(), nil
}

func scheduledIdempotencyKey(flowAPI string, version int64, occurrence time.Time) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s:%d:%s", flowAPI, version, occurrence.UTC().Format(time.RFC3339))))
	return "flow-scheduled:" + hex.EncodeToString(sum[:])
}

// dispatchScheduledJobs runs due scheduled flows across loaded
// packages. Called from the continuation poller tick.
func (core *engineCore) dispatchScheduledJobs(ctx context.Context, now time.Time) {
	for _, pkg := range core.loader.all() {
		for _, job := range pkg.functions.ScheduledJobs {
			flow := pkg.flowByAPI(job.FlowAPIName)
			if flow == nil || !flow.isActive() {
				continue
			}
			occurrence, due, err := latestOccurrence(job, now)
			if err != nil || !due {
				continue
			}
			key := scheduledIdempotencyKey(job.FlowAPIName, flow.Version, occurrence)
			claimed, err := core.claimScheduledJob(ctx, key)
			if err != nil || !claimed {
				continue
			}
			// No auto-retry: a failure is recorded on the job row
			// and the occurrence does not run again.
			runErr := core.executeScheduledJob(ctx, pkg, flow, job, occurrence)
			core.finishScheduledJob(ctx, key, runErr)
		}
	}
}

// claimScheduledJob dedupes one occurrence durably (Postgres) or in
// memory (tests).
func (core *engineCore) claimScheduledJob(ctx context.Context, key string) (bool, error) {
	if !core.postgres() {
		core.waitMu.Lock()
		defer core.waitMu.Unlock()
		if core.scheduledSeen == nil {
			core.scheduledSeen = map[string]bool{}
		}
		if core.scheduledSeen[key] {
			return false, nil
		}
		core.scheduledSeen[key] = true
		return true, nil
	}
	if _, err := core.database.exec(ctx, scheduledActionsDDL); err != nil {
		return false, err
	}
	affected, err := core.database.exec(ctx, `
INSERT INTO go_publish_scheduled_actions (id, run_at, payload, claimed_at)
VALUES ($1, now(), '{}'::jsonb, now())
ON CONFLICT (id) DO NOTHING`, key)
	return affected > 0, err
}

func (core *engineCore) finishScheduledJob(ctx context.Context, key string, runErr error) {
	if !core.postgres() {
		return
	}
	if runErr != nil {
		_, _ = core.database.exec(ctx, `
UPDATE go_publish_scheduled_actions SET done_at = now(), error = $2 WHERE id = $1`,
			key, runErr.Error())
	} else {
		_, _ = core.database.exec(ctx, `
UPDATE go_publish_scheduled_actions SET done_at = now() WHERE id = $1`, key)
	}
}

// automationSession resolves the tenant automation user. Memory mode
// uses a session-less system session from the package tenant.
func (core *engineCore) automationSession(ctx context.Context, pkg *tenantPackage) (Session, error) {
	if !core.postgres() {
		// Memory mode has no automation settings; run as a
		// configured tenant user when one exists (tests), else a
		// session-less system session for the package tenant.
		for _, user := range core.memory.users {
			if user.TenantID == pkg.app.TenantID {
				return Session{tenantID: pkg.app.TenantID, userID: user.UserID,
					appAPI: pkg.app.AppAPI, displayName: user.DisplayName, email: user.Email}, nil
			}
		}
		return Session{tenantID: pkg.app.TenantID, userID: "automation", appAPI: pkg.app.AppAPI}, nil
	}
	rows, err := core.database.query(ctx, `
SELECT s.flow_service_user_id AS user_id, u.display_name, u.email,
       u.time_zone, u.locale, u.currency_iso_code
FROM md_tenant_automation_settings s
JOIN md_users u ON u.tenant_id = s.tenant_id AND u.id = s.flow_service_user_id
WHERE s.tenant_id = $1 AND u.enabled = true`, pkg.app.TenantID)
	if err != nil {
		return Session{}, err
	}
	if len(rows) == 0 {
		return Session{}, &Error{Code: CodeUnavailable,
			Message: "Scheduled Flow requires an enabled tenant automation user"}
	}
	row := rows[0]
	return Session{
		tenantID:        pkg.app.TenantID,
		userID:          rowString(row, "user_id"),
		appAPI:          pkg.app.AppAPI,
		displayName:     rowString(row, "display_name"),
		email:           rowString(row, "email"),
		timeZone:        rowString(row, "time_zone"),
		locale:          rowString(row, "locale"),
		currencyISOCode: rowString(row, "currency_iso_code"),
	}, nil
}

// executeScheduledJob runs one occurrence over matching records.
func (core *engineCore) executeScheduledJob(ctx context.Context, pkg *tenantPackage, flow *packageFlow, job scheduledJob, occurrence time.Time) error {
	session, err := core.automationSession(ctx, pkg)
	if err != nil {
		return err
	}
	if core.postgres() {
		if err := core.services.Permissions.Require(ctx, session, "Flow:"+flow.APIName, PermissionExecute); err != nil {
			return err
		}
	}
	object := job.Object
	start := flow.startElement()
	var entryConditions []flowCondition
	var conditionLogic string
	if start != nil {
		if object == "" {
			object = cfgText(start.Config, "object")
		}
		entryConditions = parseFlowConditions(cfgList(start.Config, "entryConditions"))
		conditionLogic = cfgText(start.Config, "conditionLogic")
	}
	if object == "" {
		// No object: one run with no $Record.
		_, _, _, err := core.runFlowInternal(ctx, session, pkg, flow, nil, nil, nil, flowPhaseScheduled)
		return err
	}
	// All records of the object, paged; total over 500 is an error
	// even when few match, as the main executor.
	probe, err := core.newFlowRun(session, pkg, flow, nil, nil, nil, flowPhaseScheduled, nil)
	if err != nil {
		return err
	}
	var matching []Record
	offset := 0
	for {
		query := Query{Object: object, AllFields: true, Limit: 100, Offset: offset}
		if schemaObject, ok := pkg.data.Schema.Objects[object]; ok {
			for _, field := range schemaObject.Fields {
				query.Fields = append(query.Fields, FieldRef{Field: field})
			}
		}
		result, err := core.services.Data.Query(ctx, session, query)
		if err != nil {
			return err
		}
		if result.Total > 500 {
			return flowErrorf("Scheduled Flow record limit exceeded (500)")
		}
		for _, record := range result.Records {
			matched, err := probe.entryConditionsMatch(ctx, entryConditions, conditionLogic, record, nil)
			if err != nil {
				return err
			}
			if matched {
				matching = append(matching, record)
			}
		}
		offset += len(result.Records)
		if len(result.Records) < 100 || int64(offset) >= result.Total {
			break
		}
	}
	if len(matching) > 500 {
		return flowErrorf("Scheduled Flow execution limit exceeded (500)")
	}
	for _, record := range matching {
		id, _ := record["Id"].(string)
		if id == "" {
			return flowErrorf("Scheduled Flow received a record without a valid ID")
		}
		// Each record its own transaction; one failure aborts rest.
		err := core.services.Transactions.InTransaction(ctx, session, TransactionOptions{},
			func(tx Services) error {
				txCore := *core
				if txTransactions, ok := tx.Transactions.(*transactionService); ok {
					txCore = *txTransactions.core
				}
				txCore.services = tx
				_, _, _, err := txCore.runFlowInternal(ctx, session, pkg, flow, nil, record, nil, flowPhaseScheduled)
				return err
			})
		if err != nil {
			return err
		}
	}
	return nil
}

// entryConditionsMatch evaluates Start entry conditions over one
// record (scheduled and record-triggered share the shape). Condition
// field is a bare field name; values coerce to the record's type.
func (run *flowRun) entryConditionsMatch(ctx context.Context, conditions []flowCondition, logic string, record, prior Record) (bool, error) {
	if len(conditions) == 0 {
		return true, nil
	}
	return run.evalConditions(ctx, conditions, logic,
		func(index int, condition flowCondition) (*Value, error) {
			field, _ := condition.field.(string)
			if field == "" || strings.Contains(field, ".") || strings.Contains(field, "{") {
				return nil, flowErrorf("Scheduled Flow entry condition has an invalid field")
			}
			value := record[field]
			return &value, nil
		})
}
