package engine

import (
	"context"
	"sort"
	"strings"
)

// Record-Triggered Flows, copying the main runtime: flows come from
// the loaded packages (session app first, then any app of the
// tenant, because triggers are tenant-wide), matched on the Start
// config, ordered topologically by runAfterFlows with triggerOrder
// and apiName tie-breaks, entry conditions on the current record
// (prior for delete), transition behaviour skipping records that
// already matched, and a recursion guard so writes inside a
// record-triggered flow fire no further triggers. Everything runs
// synchronously in the caller's transaction; a failure rolls the
// save back. When no package is loaded for the tenant, no triggers
// run (documented: direct RecordService calls outside a published
// app have no flow definitions to run).

type triggerContextKey struct{}

// withTriggersSuppressed marks writes made inside a
// record-triggered flow: they fire no triggers (depth 1).
func withTriggersSuppressed(ctx context.Context) context.Context {
	return context.WithValue(ctx, triggerContextKey{}, true)
}

func triggersSuppressed(ctx context.Context) bool {
	suppressed, _ := ctx.Value(triggerContextKey{}).(bool)
	return suppressed
}

type triggerFlow struct {
	pkg              *tenantPackage
	flow             *packageFlow
	order            int
	runAfter         []string
	executionContext string
}

// flowStartConfig merges the packaged startConfig with the Start
// element config (element wins, it is what the builder saved).
func flowStartConfig(flow *packageFlow) map[string]Value {
	config := map[string]Value{}
	for key, value := range flow.StartConfig {
		config[key] = value
	}
	if start := flow.startElement(); start != nil {
		for key, value := range start.Config {
			config[key] = value
		}
	}
	return config
}

// matchingTriggers returns the ordered flows for one record event
// and save phase, after entry-condition and transition filtering.
func (core *engineCore) matchingTriggers(ctx context.Context, session Session, object, event, runWhen string, record, prior Record) ([]triggerFlow, error) {
	if triggersSuppressed(ctx) {
		return nil, nil
	}
	var matched []triggerFlow
	seen := map[string]bool{}
	for _, pkg := range core.tenantPackages(session) {
		for index := range pkg.functions.Flows {
			flow := &pkg.functions.Flows[index]
			if !flow.isActive() || seen[flow.APIName] {
				continue
			}
			if !strings.Contains(strings.ToLower(flow.FlowType), "record-triggered") {
				continue
			}
			config := flowStartConfig(flow)
			if cfgText(config, "object") != object {
				continue
			}
			trigger := cfgText(config, "trigger")
			if trigger == "" {
				trigger = "created-or-updated"
			}
			switch event {
			case "created":
				if trigger != "created" && trigger != "created-or-updated" {
					continue
				}
			case "updated":
				if trigger != "updated" && trigger != "created-or-updated" {
					continue
				}
			case "deleted":
				if trigger != "deleted" {
					continue
				}
			}
			phase := cfgText(config, "runWhen")
			if phase == "" {
				phase = "after-save"
			}
			if phase != runWhen {
				continue
			}
			seen[flow.APIName] = true
			order := 1000
			if value, ok := numberValue(config["triggerOrder"]); ok && value >= 1 && value <= 2000 {
				order = int(value)
			}
			var runAfter []string
			for _, entry := range cfgList(config, "runAfterFlows") {
				if name, ok := entry.(string); ok && name != "" {
					runAfter = append(runAfter, name)
				}
			}
			// Entry conditions: current record, prior for delete.
			conditions := parseFlowConditions(cfgList(config, "entryConditions"))
			logic := cfgText(config, "conditionLogic")
			probe, err := core.newFlowRun(session, pkg, flow, nil, record, prior, flowPhaseAfterSave, nil)
			if err != nil {
				return nil, err
			}
			subject := record
			if event == "deleted" {
				subject = prior
			}
			ok, err := probe.entryConditionsMatch(ctx, conditions, logic, subject, prior)
			if err != nil {
				return nil, err
			}
			if !ok {
				continue
			}
			if event == "updated" && cfgText(config, "updatedRecordBehavior") == "transition" && prior != nil {
				wasMatching, err := probe.entryConditionsMatch(ctx, conditions, logic, prior, prior)
				if err != nil {
					return nil, err
				}
				if wasMatching {
					continue
				}
			}
			matched = append(matched, triggerFlow{
				pkg: pkg, flow: flow, order: order, runAfter: runAfter,
				executionContext: cfgText(config, "executionContext"),
			})
		}
	}
	if len(matched) > 50 {
		return nil, flowErrorf("Record-triggered Flow execution limit exceeded")
	}
	return orderTriggerFlows(matched)
}

// orderTriggerFlows topologically orders by runAfterFlows (only
// among matching flows), tie triggerOrder then apiName, copying
// record-trigger-dependencies.ts.
func orderTriggerFlows(items []triggerFlow) ([]triggerFlow, error) {
	byName := map[string]*triggerFlow{}
	for index := range items {
		byName[items[index].flow.APIName] = &items[index]
	}
	indegree := map[string]int{}
	followers := map[string][]string{}
	for _, item := range items {
		count := 0
		for _, dependency := range item.runAfter {
			if _, ok := byName[dependency]; ok {
				count++
				followers[dependency] = append(followers[dependency], item.flow.APIName)
			}
		}
		indegree[item.flow.APIName] = count
	}
	compare := func(a, b triggerFlow) bool {
		if a.order != b.order {
			return a.order < b.order
		}
		return a.flow.APIName < b.flow.APIName
	}
	var queue []triggerFlow
	for _, item := range items {
		if indegree[item.flow.APIName] == 0 {
			queue = append(queue, item)
		}
	}
	sort.Slice(queue, func(i, j int) bool { return compare(queue[i], queue[j]) })
	var ordered []triggerFlow
	for len(queue) > 0 {
		item := queue[0]
		queue = queue[1:]
		ordered = append(ordered, item)
		for _, follower := range followers[item.flow.APIName] {
			indegree[follower]--
			if indegree[follower] == 0 {
				queue = append(queue, *byName[follower])
				sort.Slice(queue, func(i, j int) bool { return compare(queue[i], queue[j]) })
			}
		}
	}
	if len(ordered) != len(items) {
		return nil, flowErrorf("Record-Triggered Flow run-after dependency cycle detected")
	}
	return ordered, nil
}

// triggerSession resolves who a trigger flow runs as. User context
// is the initiating user, who must hold Flow:<api> execute (main
// requires it; failure errors the save). System context uses the
// tenant automation user and is forbidden before-save.
func (core *engineCore) triggerSession(ctx context.Context, session Session, trigger triggerFlow, runWhen string) (Session, error) {
	if strings.EqualFold(trigger.executionContext, "System") {
		if runWhen == "before-save" {
			return Session{}, flowErrorf("System execution context is not supported for Screen or before-save Record-Triggered Flows")
		}
		automation, err := core.automationSession(ctx, trigger.pkg)
		if err != nil {
			return Session{}, err
		}
		if err := core.services.Permissions.Require(ctx, automation, "Flow:"+trigger.flow.APIName, PermissionExecute); err != nil {
			return Session{}, err
		}
		return automation, nil
	}
	if err := core.services.Permissions.Require(ctx, session, "Flow:"+trigger.flow.APIName, PermissionExecute); err != nil {
		return Session{}, err
	}
	return session, nil
}

// runBeforeSaveTriggers runs before-save flows over the pending
// record and returns the mutated record. Mutations merge back into
// the save and are re-validated by the caller.
func (core *engineCore) runBeforeSaveTriggers(ctx context.Context, session Session, object, event string, record, prior Record) (Record, error) {
	flows, err := core.matchingTriggers(ctx, session, object, event, "before-save", record, prior)
	if err != nil {
		return nil, err
	}
	current := record
	for _, trigger := range flows {
		runSession, err := core.triggerSession(ctx, session, trigger, "before-save")
		if err != nil {
			return nil, err
		}
		_, mutated, waiting, err := core.runFlowInternal(withTriggersSuppressed(ctx),
			runSession, trigger.pkg, trigger.flow, nil, cloneRecord(current), prior, flowPhaseBeforeSave)
		if err != nil {
			return nil, err
		}
		if waiting {
			return nil, flowErrorf("Wait elements are not supported in before-save Record-Triggered Flows")
		}
		// mutated carries only the fields the flow assigned;
		// merge them onto the pending record.
		for field, value := range mutated {
			current[field] = value
		}
	}
	return current, nil
}

// runAfterSaveTriggers runs after-save flows; a Wait schedules its
// durable resume and the save still commits, as in main.
func (core *engineCore) runAfterSaveTriggers(ctx context.Context, session Session, object, event string, record, prior Record) error {
	flows, err := core.matchingTriggers(ctx, session, object, event, "after-save", record, prior)
	if err != nil {
		return err
	}
	for _, trigger := range flows {
		runSession, err := core.triggerSession(ctx, session, trigger, "after-save")
		if err != nil {
			return err
		}
		if _, _, _, err := core.runFlowInternal(withTriggersSuppressed(ctx),
			runSession, trigger.pkg, trigger.flow, nil, cloneRecord(record), prior, flowPhaseAfterSave); err != nil {
			return err
		}
	}
	return nil
}
