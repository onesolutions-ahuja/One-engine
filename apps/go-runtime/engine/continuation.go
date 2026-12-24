package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// WAIT continuations, matching the main runtime: WAIT stops the
// action, the save before it commits, and the steps after WAIT run
// later as a durable scheduled job (1 second to 365 days). FLOW and
// CREATEPDF after WAIT therefore run server-side. Postgres jobs live
// in a go-runtime-owned table; memory mode uses an in-memory timer
// (tests only, lost on restart, as memory mode always is).

var errWait = errors.New("action waits")

// ResumeStep identifies where the action resumes. Generated code
// returns its own step identifier (for example "step-12"); the
// interpreter returns "wait:<uuid>" and stores the remaining steps
// in the job payload. Either way the engine later calls
// ExecuteAction (registered code) or runs the stored steps
// (interpreter) with ActionInputs.Continuation = ResumeStep.
type continuationPayload struct {
	ResumeStep string           `json:"resumeStep"`
	Session    sessionSnapshot  `json:"session"`
	App        App              `json:"app"`
	BindingKey string           `json:"bindingKey"`
	Event      string           `json:"event"`
	Values     map[string]Value `json:"values"`
	Variables  map[string]Value `json:"variables"`
	Steps      []*step          `json:"steps"`
	Flow       *flowResume      `json:"flow,omitempty"`
	// Interview: a flow the live UI started, kept in md_flow_runs.
	Interview string `json:"interview,omitempty"`
	// Page: the waiting action is one of the live UI's.
	Page *continuationPage `json:"page,omitempty"`
}

type continuationPage struct {
	RowObject string            `json:"rowObject"`
	Aliases   map[string]string `json:"aliases"`
}

// flowResume is a paused flow interview (Wait element): resume at
// ElementID with variables, trigger record and loop state intact.
type flowResume struct {
	FlowAPI       string                      `json:"flowApi"`
	ElementID     string                      `json:"elementId"`
	Phase         string                      `json:"phase"`
	Variables     map[string]Value            `json:"variables"`
	Record        Record                      `json:"record,omitempty"`
	Prior         Record                      `json:"prior,omitempty"`
	Object        string                      `json:"object,omitempty"`
	Steps         int                         `json:"steps"`
	FaultMessage  Value                       `json:"faultMessage,omitempty"`
	FaultCode     Value                       `json:"faultCode,omitempty"`
	LoopVariables map[string]flowLoopSnapshot `json:"loops,omitempty"`
}

type flowLoopSnapshot struct {
	Index int `json:"index"`
}

type sessionSnapshot struct {
	TenantID        string    `json:"tenantId"`
	UserID          string    `json:"userId"`
	StaffID         string    `json:"staffId"`
	StaffName       string    `json:"staffName"`
	FamilyID        string    `json:"familyId"`
	AppAPI          string    `json:"appApi"`
	ProfileAPI      string    `json:"profileApi"`
	DisplayName     string    `json:"displayName"`
	Email           string    `json:"email"`
	TimeZone        string    `json:"timeZone"`
	Locale          string    `json:"locale"`
	CurrencyISOCode string    `json:"currencyIsoCode"`
	ManagerID       string    `json:"managerId"`
	ManagerName     string    `json:"managerName"`
	Guest           bool      `json:"guest"`
	ExpiresAt       time.Time `json:"expiresAt"`
}

func snapshotSession(session Session) sessionSnapshot {
	return sessionSnapshot{
		TenantID: session.tenantID, UserID: session.userID,
		StaffID: session.staffID, StaffName: session.staffName,
		FamilyID: session.familyID, AppAPI: session.appAPI,
		ProfileAPI: session.profileAPI, DisplayName: session.displayName,
		Email: session.email, TimeZone: session.timeZone, Locale: session.locale,
		CurrencyISOCode: session.currencyISOCode, ManagerID: session.managerID,
		ManagerName: session.managerName, Guest: session.guest,
		ExpiresAt: session.expiresAt,
	}
}

func (snapshot sessionSnapshot) session() Session {
	return Session{
		tenantID: snapshot.TenantID, userID: snapshot.UserID,
		staffID: snapshot.StaffID, staffName: snapshot.StaffName,
		familyID: snapshot.FamilyID, appAPI: snapshot.AppAPI,
		profileAPI: snapshot.ProfileAPI, displayName: snapshot.DisplayName,
		email: snapshot.Email, timeZone: snapshot.TimeZone, locale: snapshot.Locale,
		currencyISOCode: snapshot.CurrencyISOCode, managerID: snapshot.ManagerID,
		managerName: snapshot.ManagerName, guest: snapshot.Guest,
		expiresAt: snapshot.ExpiresAt,
	}
}

const scheduledActionsDDL = `
CREATE TABLE IF NOT EXISTS go_publish_scheduled_actions (
  id text PRIMARY KEY,
  run_at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  claimed_at timestamptz,
  done_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS go_publish_scheduled_actions_due
  ON go_publish_scheduled_actions (run_at) WHERE claimed_at IS NULL`

// scheduleContinuation persists (Postgres) or timers (memory) one
// WAIT continuation. It runs after the action transaction commits.
func (core *engineCore) scheduleContinuation(payload continuationPayload, delay time.Duration) error {
	return core.scheduleContinuationAt(context.Background(), payload, delay)
}

func (core *engineCore) scheduleContinuationAt(ctx context.Context, payload continuationPayload, delay time.Duration) error {
	if delay < time.Second {
		delay = time.Second
	}
	if delay > 365*24*time.Hour {
		delay = 365 * 24 * time.Hour
	}
	if !core.postgres() {
		time.AfterFunc(delay, func() {
			_ = core.executeContinuation(context.Background(), payload)
		})
		return nil
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	querier := core.querierFor(ctx)
	if _, err := querier.exec(ctx, scheduledActionsDDL); err != nil {
		return err
	}
	_, err = querier.exec(ctx, `
INSERT INTO go_publish_scheduled_actions (id, run_at, payload)
VALUES ($1, now() + ($2 * interval '1 second'), $3::jsonb)
ON CONFLICT (id) DO NOTHING`,
		payload.ResumeStep, int64(delay/time.Second), string(encoded))
	return err
}

// executeContinuation runs the steps after WAIT in one transaction,
// as the session that waited. Effects have nowhere to go (no client
// is waiting) and are dropped, as in the main runtime's job; message
// sends still queue after commit.
func (core *engineCore) executeContinuation(ctx context.Context, payload continuationPayload) error {
	pkg := core.loader.current(payload.App.TenantID, payload.App.AppID)
	if pkg == nil {
		pkg = core.loader.version(payload.App)
	}
	if pkg == nil {
		return &Error{Code: CodeNotFound, Message: "App package is not loaded"}
	}
	session := payload.Session.session()
	if payload.Interview != "" {
		return core.resumeUIFlow(ctx, session, pkg, payload.Interview)
	}
	if payload.Flow != nil {
		return core.executeFlowResume(ctx, session, pkg, payload.Flow)
	}
	if len(payload.Steps) == 0 {
		// Registered generated code resumes itself at ResumeStep.
		_, err := core.services.Flows.ExecuteAction(ctx, session, payload.App,
			payload.BindingKey, payload.Event, ActionInputs{
				Values: payload.Values, Continuation: payload.ResumeStep,
			})
		return err
	}
	queue := &postCommitQueue{}
	actionContext := context.WithValue(ctx, postCommitContextKey{}, queue)
	inputs := ActionInputs{Values: payload.Values, Continuation: payload.ResumeStep}
	err := core.services.Transactions.InTransaction(actionContext, session,
		TransactionOptions{}, func(tx Services) error {
			txCore := *core
			if txTransactions, ok := tx.Transactions.(*transactionService); ok {
				txCore = *txTransactions.core
			}
			txCore.services = tx
			if payload.Page != nil {
				inputs.Live = &livePage{rowObject: payload.Page.RowObject}
			}
			state := newActionState(&txCore, session, pkg, inputs)
			state.bindingKey = payload.BindingKey
			state.event = payload.Event
			state.continuation = true
			for name, value := range payload.Variables {
				state.variables[name] = value
			}
			if payload.Page != nil {
				state.aliasObjects = payload.Page.Aliases
			}
			_, err := state.runStepsResult(actionContext, payload.Steps)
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

// startContinuationPoller claims due Postgres jobs. One row at a
// time with SKIP LOCKED, so several servers can poll safely.
func (core *engineCore) startContinuationPoller() {
	core.pollerStop = make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-core.pollerStop:
				return
			case <-ticker.C:
				if core.postgres() {
					core.runDueContinuations()
				}
				core.dispatchScheduledJobs(context.Background(), time.Now())
				core.dispatchPlatformEvents(context.Background())
			}
		}
	}()
}

func (core *engineCore) runDueContinuations() {
	ctx := context.Background()
	if _, err := core.database.exec(ctx, scheduledActionsDDL); err != nil {
		return
	}
	for {
		rows, err := core.database.query(ctx, `
UPDATE go_publish_scheduled_actions SET claimed_at = now()
WHERE id = (SELECT id FROM go_publish_scheduled_actions
  WHERE run_at <= now() AND claimed_at IS NULL
    AND id NOT LIKE 'platform-event-delivery:%'
  ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id, payload::text AS payload`)
		if err != nil || len(rows) == 0 {
			return
		}
		id := rowString(rows[0], "id")
		var payload continuationPayload
		raw, _ := rows[0]["payload"].([]byte)
		if raw == nil {
			if text, ok := rows[0]["payload"].(string); ok {
				raw = []byte(text)
			}
		}
		runErr := json.Unmarshal(raw, &payload)
		if runErr == nil {
			runErr = core.executeContinuation(ctx, payload)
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
