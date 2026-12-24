package engine

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// Flow and action execution (step 8). One action is one transaction;
// messages queue until after commit; a callout rolls the transaction
// back, runs outside it, and re-runs the action with the cached
// answer, as the main runtime does. Info/confirm screens and FLOW
// are effects after the save commits. Location/CREATEPDF pause with
// nothing saved. WAIT returns a WaitRequest: after commit the
// engine creates the durable scheduled job and later resumes the
// action with ActionInputs.Continuation = ResumeStep. Request ids
// make a double tap run once.

type flowService struct {
	core *engineCore
}

func (service *flowService) RegisterAction(app App, bindingKey string, event string, action ActionFunc) error {
	if app.TenantID == "" || app.AppID == "" || bindingKey == "" || action == nil {
		return &Error{Code: CodeValidation, Message: "RegisterAction needs app, binding key and action"}
	}
	key := fmt.Sprintf("%s/%s/%d/%s/%s", app.TenantID, app.AppID, app.Version, bindingKey, event)
	service.core.actionsMu.Lock()
	defer service.core.actionsMu.Unlock()
	service.core.actions[key] = action
	return nil
}

func (service *flowService) registeredAction(app App, bindingKey, event string) ActionFunc {
	service.core.actionsMu.RLock()
	defer service.core.actionsMu.RUnlock()
	key := fmt.Sprintf("%s/%s/%d/%s/%s", app.TenantID, app.AppID, app.Version, bindingKey, event)
	if action := service.core.actions[key]; action != nil {
		return action
	}
	// A republish switches version atomically; an action registered
	// for the current version serves when the caller named an older
	// one only if it is still the current package version.
	if pkg := service.core.loader.current(app.TenantID, app.AppID); pkg != nil {
		key = fmt.Sprintf("%s/%s/%d/%s/%s", app.TenantID, app.AppID, pkg.app.Version, bindingKey, event)
		return service.core.actions[key]
	}
	return nil
}

func (service *flowService) ExecuteAction(ctx context.Context, session Session, app App, bindingKey string, event string, inputs ActionInputs) (ActionResult, error) {
	ctx = withRequestCache(ctx)
	if session.tenantID == "" || app.TenantID != session.tenantID {
		return ActionResult{}, ErrPermissionDenied
	}
	if app.AppAPI != "" {
		if err := service.core.services.Permissions.Require(ctx, session, "App:"+app.AppAPI, PermissionRead); err != nil {
			return ActionResult{}, err
		}
	}
	if len(inputs.Values) > 500 {
		return ActionResult{}, &Error{Code: CodeValidation, Message: "Too many action values"}
	}
	if inputs.RequestID != "" {
		return service.executeIdempotent(ctx, session, app, bindingKey, event, inputs)
	}
	return service.executeOnce(ctx, session, app, bindingKey, event, inputs)
}

// executeIdempotent: the same request id from the same session runs
// once; a repeat returns the first answer.
func (service *flowService) executeIdempotent(ctx context.Context, session Session, app App, bindingKey string, event string, inputs ActionInputs) (ActionResult, error) {
	key := session.tenantID + "/" + session.userID + "/" + inputs.RequestID
	service.core.idemMu.Lock()
	if existing, ok := service.core.idempotent[key]; ok {
		service.core.idemMu.Unlock()
		select {
		case <-existing.done:
			return existing.result, existing.err
		case <-ctx.Done():
			return ActionResult{}, ctx.Err()
		case <-time.After(10 * time.Second):
			return ActionResult{}, &Error{Code: CodeConflict,
				Message: "That action is already running; nothing was done twice"}
		}
	}
	entry := &idempotentResult{done: make(chan struct{})}
	service.core.idempotent[key] = entry
	service.core.idemMu.Unlock()

	result, err := service.executeOnce(ctx, session, app, bindingKey, event, inputs)
	entry.result, entry.err = result, err
	close(entry.done)
	if err != nil || result.Needs != nil {
		// Failures and questions may be retried with the same id
		// (the confirm/location rerun uses it).
		service.core.idemMu.Lock()
		delete(service.core.idempotent, key)
		service.core.idemMu.Unlock()
	} else {
		// Keep successful answers for 10 minutes, as the runtime.
		go func() {
			time.Sleep(10 * time.Minute)
			service.core.idemMu.Lock()
			delete(service.core.idempotent, key)
			service.core.idemMu.Unlock()
		}()
	}
	return result, err
}

func (service *flowService) executeOnce(ctx context.Context, session Session, app App, bindingKey string, event string, inputs ActionInputs) (ActionResult, error) {
	pkg := service.core.loader.version(app)
	registered := service.registeredAction(app, bindingKey, event)
	if pkg == nil && registered == nil {
		return ActionResult{}, &Error{Code: CodeNotFound, Message: "App package is not loaded"}
	}
	outside, held := ctx.Value(calloutCacheContextKey{}).(*outsideAnswers)
	if !held {
		outside = &outsideAnswers{callouts: map[string]CalloutResult{}}
	}
	// A card payment asks its machine again and again for up to a minute.
	deadline := time.Now().Add(3 * time.Minute)
	for attempt := 0; attempt < 250; attempt++ {
		if time.Now().After(deadline) {
			return ActionResult{}, &Error{Code: CodeUnavailable,
				Message: "The action took too long and was stopped"}
		}
		queue := &postCommitQueue{}
		forgetWritten(ctx)
		actionContext := context.WithValue(ctx, postCommitContextKey{}, queue)
		actionContext = context.WithValue(actionContext, calloutCacheContextKey{}, outside)
		var result ActionResult
		// Each try starts from what the page sent.
		inputs := inputs
		inputs.Values = clonePageValues(inputs.Values)
		err := service.core.services.Transactions.InTransaction(actionContext, session,
			TransactionOptions{RequestID: inputs.RequestID},
			func(tx Services) error {
				var runErr error
				if registered != nil {
					result, runErr = registered(actionContext, tx, session, inputs)
				} else {
					// The interpreter runs on the transaction-bound
					// core so its record writes join this transaction.
					txCore := *service.core
					if txTransactions, ok := tx.Transactions.(*transactionService); ok {
						txCore = *txTransactions.core
					}
					txCore.services = tx
					if runErr = inputs.Live.begin(actionContext, &txCore, session, inputs.Values); runErr != nil {
						return runErr
					}
					result, runErr = txCore.runBinding(actionContext, session, pkg, bindingKey, event, inputs)
					if runErr == nil && result.Needs == nil {
						runErr = inputs.Live.keep(actionContext, &txCore, session, result.Effects)
					}
				}
				if runErr == nil && result.Needs != nil {
					// Asking a question rolls the whole action back:
					// nothing is saved until the client answers and
					// the action re-runs, as the runtime does.
					return &needsSignal{result: result}
				}
				return runErr
			})
		if err != nil {
			var needs *needsSignal
			if errors.As(err, &needs) {
				return needs.result, nil
			}
			var signal *calloutSignal
			if errors.As(err, &signal) {
				// Rollback already happened. Make the call outside
				// the transaction, cache it, re-run from the start.
				if signal.sleep > 0 {
					select {
					case <-ctx.Done():
						return ActionResult{}, ctx.Err()
					case <-time.After(signal.sleep):
					}
					outside.slept += signal.sleep
					outside.callouts[signal.key] = CalloutResult{}
					continue
				}
				answer, callErr := service.core.services.Credentials.Callout(ctx, session,
					signal.operation, signal.fields, signal.idempotencyKey)
				if callErr != nil {
					return ActionResult{}, callErr
				}
				outside.callouts[signal.key] = answer
				continue
			}
			return ActionResult{}, err
		}
		notePageValues(ctx, inputs.Values)
		result.Written = writtenRecords(ctx)
		// Needs returns through needsSignal above, after rollback.
		result.Warnings = append(result.Warnings, queue.run()...)
		if result.Wait != nil {
			// Durable WAIT job, created only after the save
			// commits, for interpreter and generated actions alike.
			if err := service.scheduleWait(session, app, bindingKey, event, inputs, result.Wait); err != nil {
				result.Warnings = append(result.Warnings,
					"Saved, but the wait could not be scheduled - "+err.Error())
			}
		}
		if len(result.Effects) > 50 {
			result.Effects = result.Effects[:50]
		}
		return result, nil
	}
	return ActionResult{}, &Error{Code: CodeUnavailable, Message: "The action made too many callouts"}
}

type needsSignal struct {
	result ActionResult
}

func (signal *needsSignal) Error() string { return "action needs input" }

// scheduleWait creates the durable job for one WaitRequest. The
// interpreter parks its remaining steps keyed by ResumeStep;
// generated code resumes itself, so its payload carries no steps.
func (service *flowService) scheduleWait(session Session, app App, bindingKey, event string, inputs ActionInputs, wait *WaitRequest) error {
	core := service.core
	payload := continuationPayload{
		ResumeStep: wait.ResumeStep,
		Session:    snapshotSession(session),
		App:        app,
		BindingKey: bindingKey,
		Event:      event,
		Values:     inputs.Values,
	}
	if core.waitMu != nil {
		core.waitMu.Lock()
		if parked, ok := core.waitPayloads[wait.ResumeStep]; ok {
			payload = parked
			delete(core.waitPayloads, wait.ResumeStep)
		}
		core.waitMu.Unlock()
	}
	return core.scheduleContinuation(payload, time.Duration(wait.Seconds)*time.Second)
}
