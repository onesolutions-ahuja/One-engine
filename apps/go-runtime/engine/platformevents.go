package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

// Platform-event delivery, copying main: publish only persists a
// pending message (platform-event-runtime.ts). The worker poll
// (job-worker-entrypoint.ts, 5s in main; the 1s continuation tick
// here) runs PlatformEventDispatcher.enqueuePending: pending
// messages in published order become md_platform_event_deliveries
// rows plus durable jobs (maxAttempts 1, idempotency key
// platform-event-delivery:<id>), actor = tenant automation user.
// The job handler re-authorizes (actor enabled, subscription and
// event still active, app entitled, Flow execute) and runs the
// subscriber in its own transaction; delivery ends completed or
// failed (EVENT_DISABLED / APP_NOT_ENTITLED /
// AUTHORIZATION_CHANGED / FLOW_EXECUTION_FAILED) and the message
// completes when no queued delivery remains. No retry: an expired
// lease is reconciliation, never replay.
//
// GO Publish adaptation: subscriber flows come from loaded
// packages (triggerSubscriptions), delivery rows are created only
// for flows that also exist in md_flow_definitions (the table's
// foreign key), and the durable job is a go_publish_scheduled_actions
// row claimed once with SKIP LOCKED, as WAIT continuations are.
// Memory mode queues in core and drains on the poller tick once an
// event is 2s old, or immediately via drainPlatformEvents (tests).

type platformEventJob struct {
	TenantID    string `json:"tenantId"`
	DeliveryID  string `json:"deliveryId"`
	EventID     string `json:"eventId"`
	EventAPI    string `json:"eventApi"`
	FlowAPI     string `json:"flowApi"`
	AppAPI      string `json:"appApi"`
	ActorUserID string `json:"actorUserId"`
	Version     int64  `json:"version"`
}

// dispatchPlatformEvents is one worker tick: enqueue pending, then
// run queued deliveries. Called from the continuation poller.
func (core *engineCore) dispatchPlatformEvents(ctx context.Context) {
	if !core.postgres() {
		core.drainPlatformEventsOlderThan(ctx, 2*time.Second)
		return
	}
	core.enqueuePendingPlatformEvents(ctx, 50)
	core.runQueuedPlatformEventDeliveries(ctx, 10)
}

// enqueuePendingPlatformEvents copies PlatformEventDispatcher.
func (core *engineCore) enqueuePendingPlatformEvents(ctx context.Context, limit int) {
	if limit < 1 || limit > 100 {
		return
	}
	_ = core.database.transaction(ctx, func(tx querier) error {
		events, err := tx.query(ctx, `
			SELECT id,tenant_id,event_api_name,status FROM md_platform_event_messages
			WHERE status='pending' ORDER BY published_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`, limit)
		if err != nil {
			return err
		}
		for _, event := range events {
			eventID := rowString(event, "id")
			tenantID := rowString(event, "tenant_id")
			eventAPI := rowString(event, "event_api_name")
			if !flowServiceNamePattern.MatchString(eventAPI) {
				return flowErrorf("Invalid stored Platform Event name")
			}
			definition, err := tx.query(ctx, `
				SELECT 1 AS found FROM md_system_definitions
				WHERE tenant_id=$1 AND kind='platform-events' AND api_name=$2 AND enabled=true`,
				tenantID, eventAPI)
			if err != nil {
				return err
			}
			if len(definition) == 0 {
				if _, err := tx.exec(ctx, `
					UPDATE md_platform_event_messages SET status='failed',error_code='EVENT_DISABLED'
					WHERE tenant_id=$1 AND id=$2 AND status='pending'`, tenantID, eventID); err != nil {
					return err
				}
				continue
			}
			actors, err := tx.query(ctx, `
				SELECT s.flow_service_user_id FROM md_tenant_automation_settings s
				JOIN md_users u ON u.tenant_id=s.tenant_id AND u.id=s.flow_service_user_id AND u.enabled=true
				WHERE s.tenant_id=$1 AND s.flow_service_user_id IS NOT NULL`, tenantID)
			if err != nil {
				return err
			}
			if len(actors) == 0 {
				// Main leaves the message pending until an
				// automation user exists.
				continue
			}
			actorID := rowString(actors[0], "flow_service_user_id")
			subscriptions, err := tx.query(ctx, `
				SELECT f.id,f.api_name,f.version,s.app_api_name
				FROM md_flow_trigger_subscriptions s
				JOIN md_flow_definitions f ON f.tenant_id=s.tenant_id AND f.id=s.flow_id
				WHERE s.tenant_id=$1 AND s.flow_type='Platform Event-Triggered Flow'
				 AND s.trigger_key=$2 AND s.active=true AND f.active=true AND f.archived=false
				ORDER BY f.api_name LIMIT 501`, tenantID, eventAPI)
			if err != nil {
				return err
			}
			if len(subscriptions) > 500 {
				return flowErrorf("Platform Event subscriber limit exceeded (500)")
			}
			for _, subscription := range subscriptions {
				inserted, err := tx.query(ctx, `
					INSERT INTO md_platform_event_deliveries
					 (tenant_id,event_id,flow_id,flow_version,actor_user_id)
					VALUES($1,$2,$3,$4,$5)
					ON CONFLICT(tenant_id,event_id,flow_id) DO UPDATE
					 SET flow_version=EXCLUDED.flow_version,actor_user_id=EXCLUDED.actor_user_id
					 WHERE md_platform_event_deliveries.status='queued'
					RETURNING id,status`,
					tenantID, eventID, rowString(subscription, "id"),
					subscription["version"], actorID)
				if err != nil {
					return err
				}
				if len(inserted) == 0 {
					continue
				}
				deliveryID := rowString(inserted[0], "id")
				appAPI, _ := subscription["app_api_name"].(string)
				entitled, err := core.flowAppEntitled(ctx, tx, tenantID, appAPI)
				if err != nil {
					return err
				}
				if !entitled {
					if _, err := tx.exec(ctx, `
						UPDATE md_platform_event_deliveries
						SET status='failed',error_code='APP_NOT_ENTITLED',completed_at=now()
						WHERE tenant_id=$1 AND id=$2 AND status='queued'`,
						tenantID, deliveryID); err != nil {
						return err
					}
					continue
				}
				version := int64(0)
				switch typed := subscription["version"].(type) {
				case int32:
					version = int64(typed)
				case int64:
					version = typed
				}
				job := platformEventJob{
					TenantID: tenantID, DeliveryID: deliveryID, EventID: eventID,
					EventAPI: eventAPI, FlowAPI: rowString(subscription, "api_name"),
					AppAPI: appAPI, ActorUserID: actorID, Version: version,
				}
				if err := core.enqueuePlatformEventJob(ctx, tx, job); err != nil {
					return err
				}
			}
			remaining, err := tx.query(ctx, `
				SELECT 1 AS found FROM md_platform_event_deliveries
				WHERE tenant_id=$1 AND event_id=$2 AND status='queued' LIMIT 1`,
				tenantID, eventID)
			if err != nil {
				return err
			}
			status := "completed"
			if len(remaining) > 0 {
				status = "queued"
			}
			if _, err := tx.exec(ctx, `
				UPDATE md_platform_event_messages SET status=$3
				WHERE tenant_id=$1 AND id=$2 AND status='pending'`,
				tenantID, eventID, status); err != nil {
				return err
			}
		}
		return nil
	})
}

// flowAppEntitled copies flowAppIsEntitled: no app means entitled;
// otherwise the app must be installed/entitled for the tenant.
func (core *engineCore) flowAppEntitled(ctx context.Context, querier querier, tenantID, appAPI string) (bool, error) {
	if appAPI == "" {
		return true, nil
	}
	if !flowServiceNamePattern.MatchString(appAPI) {
		return false, nil
	}
	rows, err := querier.query(ctx, `
		SELECT 1 AS found FROM md_apps a
		JOIN md_app_installations i ON i.app_id=a.id AND i.tenant_id=$1
		JOIN md_app_entitlements e ON e.app_id=a.id AND e.tenant_id=$1
		WHERE a.api_name=$2 AND a.enabled=true AND e.active=true
		 AND (e.expires_at IS NULL OR e.expires_at>now())
		 AND (a.tenant_owner_id IS NULL OR a.tenant_owner_id=$1)`,
		tenantID, appAPI)
	if err != nil {
		return false, err
	}
	return len(rows) > 0, nil
}

func (core *engineCore) enqueuePlatformEventJob(ctx context.Context, querier querier, job platformEventJob) error {
	if _, err := querier.exec(ctx, scheduledActionsDDL); err != nil {
		return err
	}
	payload, err := json.Marshal(map[string]any{"platformEvent": job})
	if err != nil {
		return err
	}
	_, err = querier.exec(ctx, `
		INSERT INTO go_publish_scheduled_actions (id, run_at, payload)
		VALUES ($1, now(), $2::jsonb) ON CONFLICT (id) DO NOTHING`,
		"platform-event-delivery:"+job.DeliveryID, string(payload))
	return err
}

// runQueuedPlatformEventDeliveries claims due delivery jobs once
// (maxAttempts 1) and executes each in its own transaction.
func (core *engineCore) runQueuedPlatformEventDeliveries(ctx context.Context, limit int) {
	if _, err := core.database.exec(ctx, scheduledActionsDDL); err != nil {
		return
	}
	for claimed := 0; claimed < limit; claimed++ {
		rows, err := core.database.query(ctx, `
			UPDATE go_publish_scheduled_actions SET claimed_at = now()
			WHERE id = (SELECT id FROM go_publish_scheduled_actions
			  WHERE run_at <= now() AND claimed_at IS NULL
			    AND id LIKE 'platform-event-delivery:%'
			  ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
			RETURNING id, payload::text AS payload`)
		if err != nil || len(rows) == 0 {
			return
		}
		id := rowString(rows[0], "id")
		var wrapper struct {
			PlatformEvent platformEventJob `json:"platformEvent"`
		}
		raw, _ := rows[0]["payload"].([]byte)
		if raw == nil {
			if text, ok := rows[0]["payload"].(string); ok {
				raw = []byte(text)
			}
		}
		runErr := json.Unmarshal(raw, &wrapper)
		if runErr == nil {
			runErr = core.executePlatformEventDelivery(ctx, wrapper.PlatformEvent)
		}
		if runErr != nil {
			_, _ = core.database.exec(ctx, `
				UPDATE go_publish_scheduled_actions SET done_at = now(), error = $2 WHERE id = $1`,
				id, runErr.Error())
		} else {
			_, _ = core.database.exec(ctx, `
				UPDATE go_publish_scheduled_actions SET done_at = now() WHERE id = $1`, id)
		}
	}
}

// executePlatformEventDelivery copies the flow.platform-event job
// handler + executePlatformEventDelivery authorization and finish
// semantics. The packaged flow body runs; identity, subscription,
// event and actor are re-checked in SQL exactly as main.
func (core *engineCore) executePlatformEventDelivery(ctx context.Context, job platformEventJob) error {
	fail := func(code string) error {
		_, _ = core.database.exec(ctx, `
			WITH finished AS (
			 UPDATE md_platform_event_deliveries SET status='failed',
			  error_code=$3,completed_at=now()
			 WHERE tenant_id=$1 AND id=$2 AND status='queued'
			 RETURNING tenant_id,event_id)
			UPDATE md_platform_event_messages e SET status='completed'
			FROM finished d WHERE e.tenant_id=d.tenant_id AND e.id=d.event_id
			 AND NOT EXISTS(SELECT 1 FROM md_platform_event_deliveries x
			  WHERE x.tenant_id=d.tenant_id AND x.event_id=d.event_id AND x.status='queued')`,
			job.TenantID, job.DeliveryID, code)
		return flowErrorf("Platform Event delivery failed: %s", code)
	}
	rows, err := core.database.query(ctx, `
		SELECT d.event_id,e.event_api_name,f.api_name AS flow_api,s.app_api_name
		FROM md_platform_event_deliveries d
		JOIN md_platform_event_messages e ON e.tenant_id=d.tenant_id AND e.id=d.event_id
		JOIN md_flow_definitions f ON f.tenant_id=d.tenant_id AND f.id=d.flow_id
		JOIN md_flow_trigger_subscriptions s ON s.tenant_id=f.tenant_id AND s.flow_id=f.id
		JOIN md_tenant_automation_settings a ON a.tenant_id=d.tenant_id
		 AND a.flow_service_user_id=d.actor_user_id
		JOIN md_users u ON u.tenant_id=d.tenant_id AND u.id=d.actor_user_id AND u.enabled=true
		JOIN md_tenants t ON t.id=d.tenant_id AND t.status='ACTIVE'
		WHERE d.tenant_id=$1 AND d.id=$2 AND d.actor_user_id=$3 AND d.flow_version=$4
		 AND d.status='queued' AND e.status='queued' AND f.version=d.flow_version
		 AND f.flow_type='Platform Event-Triggered Flow' AND f.active=true AND f.archived=false
		 AND s.active=true AND s.flow_type=f.flow_type AND s.trigger_key=e.event_api_name
		 AND EXISTS(SELECT 1 FROM md_system_definitions x WHERE x.tenant_id=d.tenant_id
		  AND x.kind='platform-events' AND x.api_name=e.event_api_name AND x.enabled=true)`,
		job.TenantID, job.DeliveryID, job.ActorUserID, job.Version)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return fail("AUTHORIZATION_CHANGED")
	}
	appAPI, _ := rows[0]["app_api_name"].(string)
	if appAPI != job.AppAPI {
		return fail("AUTHORIZATION_CHANGED")
	}
	entitled, err := core.flowAppEntitled(ctx, core.database, job.TenantID, appAPI)
	if err != nil {
		return err
	}
	if !entitled {
		return fail("APP_NOT_ENTITLED")
	}
	pkg, flow := core.packagedPlatformEventFlow(job.TenantID, job.FlowAPI, appAPI, job.EventAPI)
	if pkg == nil || flow == nil {
		return fail("AUTHORIZATION_CHANGED")
	}
	session, err := core.automationSession(ctx, pkg)
	if err != nil || session.userID != job.ActorUserID {
		return fail("AUTHORIZATION_CHANGED")
	}
	if err := core.services.Permissions.Require(ctx, session,
		"Flow:"+job.FlowAPI, PermissionExecute); err != nil {
		return fail("AUTHORIZATION_CHANGED")
	}
	values, err := core.platformEventValues(ctx, job)
	if err != nil {
		return fail("FLOW_EXECUTION_FAILED")
	}
	runErr := core.runPlatformEventSubscriber(ctx, session, pkg, flow, job.EventAPI, values)
	if runErr != nil {
		return fail("FLOW_EXECUTION_FAILED")
	}
	_, err = core.database.exec(ctx, `
		WITH finished AS (
		 UPDATE md_platform_event_deliveries SET status='completed',completed_at=now()
		 WHERE tenant_id=$1 AND id=$2 AND status='queued'
		 RETURNING tenant_id,event_id)
		UPDATE md_platform_event_messages e SET status='completed'
		FROM finished d WHERE e.tenant_id=d.tenant_id AND e.id=d.event_id
		 AND NOT EXISTS(SELECT 1 FROM md_platform_event_deliveries x
		  WHERE x.tenant_id=d.tenant_id AND x.event_id=d.event_id AND x.status='queued')`,
		job.TenantID, job.DeliveryID)
	return err
}

func (core *engineCore) platformEventValues(ctx context.Context, job platformEventJob) (Record, error) {
	rows, err := core.database.query(ctx, `
		SELECT field_api,value_kind,value_text FROM md_platform_event_values
		WHERE tenant_id=$1 AND event_id=$2`, job.TenantID, job.EventID)
	if err != nil {
		return nil, err
	}
	record := Record{}
	for _, row := range rows {
		field := rowString(row, "field_api")
		kind := rowString(row, "value_kind")
		text, _ := row["value_text"].(string)
		switch kind {
		case "null":
			record[field] = nil
		case "boolean":
			record[field] = text == "true"
		case "number":
			var number float64
			if _, err := fmt.Sscan(text, &number); err != nil {
				return nil, flowErrorf("Invalid stored Platform Event value")
			}
			record[field] = number
		default:
			record[field] = text
		}
	}
	return record, nil
}

func (core *engineCore) packagedPlatformEventFlow(tenantID, flowAPI, appAPI, eventAPI string) (*tenantPackage, *packageFlow) {
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != tenantID {
			continue
		}
		if appAPI != "" && pkg.app.AppAPI != appAPI {
			continue
		}
		flow := pkg.flowByAPI(flowAPI)
		if flow != nil && flow.isActive() && platformEventFlow(flow, eventAPI) {
			return pkg, flow
		}
	}
	return nil, nil
}

// runPlatformEventSubscriber runs one subscriber in its own
// transaction, $Record = event values, entry conditions honoured.
func (core *engineCore) runPlatformEventSubscriber(ctx context.Context, session Session, pkg *tenantPackage, flow *packageFlow, eventAPI string, record Record) error {
	ctx = context.WithValue(ctx, platformEventContextKey{}, true)
	if start := flow.startElement(); start != nil {
		conditions := parseFlowConditions(cfgList(start.Config, "entryConditions"))
		if len(conditions) > 0 {
			probe, err := core.newFlowRun(session, pkg, flow, nil, record, nil, flowPhasePlatformEvent, nil)
			if err != nil {
				return err
			}
			matched, err := probe.entryConditionsMatch(ctx, conditions,
				cfgText(start.Config, "conditionLogic"), record, nil)
			if err != nil {
				return err
			}
			if !matched {
				return nil
			}
		}
	}
	queue := &postCommitQueue{}
	actionContext := context.WithValue(ctx, postCommitContextKey{}, queue)
	err := core.services.Transactions.InTransaction(actionContext, session,
		TransactionOptions{}, func(tx Services) error {
			txCore := *core
			if txTransactions, ok := tx.Transactions.(*transactionService); ok {
				txCore = *txTransactions.core
			}
			txCore.services = tx
			_, _, _, err := txCore.runFlowInternal(actionContext, session, pkg, flow,
				nil, record, nil, flowPhasePlatformEvent)
			return err
		})
	if err != nil {
		return err
	}
	if warnings := queue.run(); len(warnings) > 0 {
		return fmt.Errorf("%s", warnings[0])
	}
	return nil
}

// --- memory queue ----------------------------------------------------------

// drainPlatformEvents runs every queued memory event now, in
// publish order, one transaction per subscriber. Tests use it to
// prove publish returns before subscribers run.
func (core *engineCore) drainPlatformEvents(ctx context.Context) error {
	return core.drainPlatformEventsOlderThan(ctx, 0)
}

func (core *engineCore) drainPlatformEventsOlderThan(ctx context.Context, age time.Duration) error {
	if core.flowSvcMu == nil {
		return nil
	}
	now := time.Now()
	core.flowSvcMu.Lock()
	var due, keep []publishedEvent
	for _, event := range core.platformEventQueue {
		if age <= 0 || now.Sub(event.queuedAt) >= age {
			due = append(due, event)
		} else {
			keep = append(keep, event)
		}
	}
	core.platformEventQueue = keep
	core.flowSvcMu.Unlock()
	sort.SliceStable(due, func(i, j int) bool { return due[i].queuedAt.Before(due[j].queuedAt) })
	var firstErr error
	for _, event := range due {
		if err := core.deliverMemoryPlatformEvent(ctx, event); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func (core *engineCore) deliverMemoryPlatformEvent(ctx context.Context, event publishedEvent) error {
	record := Record{}
	for key, value := range event.values {
		record[key] = value
	}
	var firstErr error
	for _, pkg := range core.loader.all() {
		if pkg.app.TenantID != event.tenantID {
			continue
		}
		session, err := core.automationSession(ctx, pkg)
		if err != nil {
			return err
		}
		for index := range pkg.functions.Flows {
			flow := &pkg.functions.Flows[index]
			if !flow.isActive() || !platformEventFlow(flow, event.eventAPI) {
				continue
			}
			if err := core.runPlatformEventSubscriber(ctx, session, pkg, flow, event.eventAPI, record); err != nil && firstErr == nil {
				firstErr = err
			}
		}
	}
	if firstErr != nil && !strings.Contains(firstErr.Error(), "Platform Event") {
		return firstErr
	}
	return firstErr
}
