# Proposal: api.go flow services (Agent 3, owner to approve)

Exact diff to `engine/api.go`. Nothing applied yet.

```diff
 type FlowService interface {
 	// ... existing RunFlow, RegisterAction, ExecuteAction ...
+
+	// BusinessContext reads or writes the actor's own business
+	// context selection, for Get/Set/Clear Context flow elements.
+	// Action is "get", "set" or "clear". Actor-only: a user can
+	// only see and change their own selection
+	// (md_user_context_selections), as in the main runtime.
+	// Get returns the selected record id, "" when none.
+	BusinessContext(ctx context.Context, session Session, action string, contextAPI string, recordID string) (string, error)
+
+	// AvailableSlots lists bookable slots, for Get Available Slots.
+	// Config and inputs carry the element config exactly as saved
+	// (duration, window, resource); availability guard semantics
+	// copy the main runtime.
+	AvailableSlots(ctx context.Context, session Session, config map[string]Value, inputs map[string]Value) ([]Record, error)
+
+	// PublishEvent publishes one platform event, for Publish
+	// Platform Event. Subscribers run as in the main runtime;
+	// forbidden in before-save and platform-event-triggered flows.
+	PublishEvent(ctx context.Context, session Session, eventAPI string, values map[string]Value) error
+
+	// OrchestrationStage pauses at an orchestration stage and
+	// returns the resume label ("Approved" or "Rejected") once
+	// the stage completes, copying main ANY/ALL semantics.
+	OrchestrationStage(ctx context.Context, session Session, stage string, values map[string]Value) (string, error)
 }

 type TransactionService interface {
 	// ... existing InTransaction ...
+
+	// Rollback rolls back to the flow-start savepoint, for Roll
+	// Back Records. Variables are not rolled back, as in main.
+	Rollback(ctx context.Context, session Session) error
 }
```

Implementation notes (copy main):
- BusinessContext: `md_user_context_selections`, actor-only.
- AvailableSlots: appointment modes list/validate, duration 5–240
  (default 30), maxSlots 12, availability guard.
- PublishEvent: platform event publish + subscribers; ≤100 field
  values.
- OrchestrationStage: pause, resume Approved/Rejected, ANY/ALL.
- Rollback: `ROLLBACK TO SAVEPOINT flow_start_<runId>` equivalent;
  engine tracks the savepoint per action/flow run.

Breaking: none, additive only. Generated code already calls these
names (stubbed in go-codegen); interpreter elements Get/Set/Clear
Context, Get Available Slots, Publish Platform Event and
Orchestration Stage currently return clear unavailable and will
wire to these.
