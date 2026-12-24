package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"
)

// This file executes converted action steps (functions.json bindings)
// on the server for the Flutter shell and generated web code, copying
// the MAIN App Studio runtime's action behaviour: one transaction's
// worth of record writes, info/confirm screens and FLOW as effects
// after the save commits (branches re-run the binding with event
// "ok"/"yes"/"no"), CREATEPDF as a browser device step, WAIT as a
// durable scheduled continuation, messages queued after commit, and
// callouts by rollback-and-re-run.

// step is one converted action step.
type step struct {
	Name   string
	Object string
	// NameValue: the name comes from a value (a setting, a variable)
	// instead of being typed.
	NameValue *exprNode
	Alias     string
	Values    []*exprNode
	Fields    []stepFieldValue
	ID        *exprNode
	Source    *exprNode
	Message   *exprNode
	Style     *exprNode
	Size      *exprNode
	Screen    *screenSpec
	Body      []*step
	ElseBody  []*step
	Guards    []stepGuard
	// SharedQueryID is the data.json shared query (q<n>) this read
	// shares with a UI query, for request-scoped reuse.
	SharedQueryID string
}

// StepName is a page, template, provider... name that comes from a value.
func StepName(value Value) string { return strings.TrimSpace(toText(value)) }

// PageTarget splits "Page.Component.Property".
func PageTarget(name string) [3]string {
	var target [3]string
	copy(target[:], strings.SplitN(name, ".", 3))
	return target
}

// DeviceRef is the Id or name of the Named Device a step was given; a
// lookup may arrive as the whole record.
func DeviceRef(value Value) string { return strings.TrimSpace(recordIDText(value)) }

type stepFieldValue struct {
	Field string
	Value *exprNode
}

type stepGuard struct {
	Condition *exprNode
}

type screenSpec struct {
	Page      string
	Mode      string
	ModeGiven *bool
	Record    *exprNode
	MultiPage string
	Tab       *int
	Seconds   *int
	// The same three, coming from values.
	MultiPageValue *exprNode
	TabValue       *exprNode
	SecondsValue   *exprNode
}

func (target *step) UnmarshalJSON(data []byte) error {
	var raw struct {
		Name          string           `json:"name"`
		Object        string           `json:"object"`
		NameValue     *exprNode        `json:"nameValue"`
		Alias         string           `json:"alias"`
		Values        []*exprNode      `json:"values"`
		Fields        []stepFieldValue `json:"fields"`
		ID            *exprNode        `json:"id"`
		Source        *exprNode        `json:"source"`
		Message       *exprNode        `json:"message"`
		Style         *exprNode        `json:"style"`
		Size          *exprNode        `json:"size"`
		Screen        *screenSpec      `json:"screen"`
		Body          []*step          `json:"body"`
		ElseBody      []*step          `json:"elseBody"`
		Guards        []stepGuard      `json:"guards"`
		SharedQueryID string           `json:"sharedQueryId"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*target = step{
		Name: strings.ToUpper(raw.Name), Object: raw.Object, NameValue: raw.NameValue, Alias: raw.Alias,
		Values: raw.Values, Fields: raw.Fields, ID: raw.ID, Source: raw.Source,
		Message: raw.Message, Style: raw.Style, Size: raw.Size, Screen: raw.Screen,
		Body: raw.Body, ElseBody: raw.ElseBody, Guards: raw.Guards, SharedQueryID: raw.SharedQueryID,
	}
	return nil
}

// MarshalJSON writes the converted step shape back, so WAIT
// continuations can store the remaining steps in the scheduled job.
func (source *step) MarshalJSON() ([]byte, error) {
	type stepJSON struct {
		Name          string           `json:"name"`
		Object        string           `json:"object,omitempty"`
		NameValue     *exprNode        `json:"nameValue,omitempty"`
		Alias         string           `json:"alias,omitempty"`
		Values        []*exprNode      `json:"values,omitempty"`
		Fields        []stepFieldValue `json:"fields,omitempty"`
		ID            *exprNode        `json:"id,omitempty"`
		Source        *exprNode        `json:"source,omitempty"`
		Message       *exprNode        `json:"message,omitempty"`
		Style         *exprNode        `json:"style,omitempty"`
		Size          *exprNode        `json:"size,omitempty"`
		Screen        *screenSpec      `json:"screen,omitempty"`
		Body          []*step          `json:"body,omitempty"`
		ElseBody      []*step          `json:"elseBody,omitempty"`
		Guards        []stepGuard      `json:"guards,omitempty"`
		SharedQueryID string           `json:"sharedQueryId,omitempty"`
	}
	return json.Marshal(stepJSON{
		Name: source.Name, Object: source.Object, NameValue: source.NameValue, Alias: source.Alias,
		Values: source.Values, Fields: source.Fields, ID: source.ID,
		Source: source.Source, Message: source.Message, Style: source.Style,
		Size: source.Size, Screen: source.Screen, Body: source.Body,
		ElseBody: source.ElseBody, Guards: source.Guards,
	})
}

func (source stepFieldValue) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Field string    `json:"field"`
		Value *exprNode `json:"value"`
	}{Field: source.Field, Value: source.Value})
}

func (source stepGuard) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Condition *exprNode `json:"condition"`
	}{Condition: source.Condition})
}

func (source *screenSpec) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Page           string    `json:"page,omitempty"`
		Mode           string    `json:"mode,omitempty"`
		ModeGiven      *bool     `json:"modeGiven,omitempty"`
		Record         *exprNode `json:"record,omitempty"`
		MultiPage      string    `json:"multiPage,omitempty"`
		Tab            *int      `json:"tab,omitempty"`
		Seconds        *int      `json:"seconds,omitempty"`
		MultiPageValue *exprNode `json:"multiPageValue,omitempty"`
		TabValue       *exprNode `json:"tabValue,omitempty"`
		SecondsValue   *exprNode `json:"secondsValue,omitempty"`
	}{Page: source.Page, Mode: source.Mode, ModeGiven: source.ModeGiven, Record: source.Record,
		MultiPage: source.MultiPage, Tab: source.Tab, Seconds: source.Seconds,
		MultiPageValue: source.MultiPageValue, TabValue: source.TabValue, SecondsValue: source.SecondsValue})
}

func (target *stepFieldValue) UnmarshalJSON(data []byte) error {
	var raw struct {
		Field string    `json:"field"`
		Value *exprNode `json:"value"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	target.Field = raw.Field
	target.Value = raw.Value
	return nil
}

func (target *stepGuard) UnmarshalJSON(data []byte) error {
	var raw struct {
		Condition *exprNode `json:"condition"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	target.Condition = raw.Condition
	return nil
}

func (target *screenSpec) UnmarshalJSON(data []byte) error {
	var raw struct {
		Page           string    `json:"page"`
		Mode           string    `json:"mode"`
		ModeGiven      *bool     `json:"modeGiven"`
		Record         *exprNode `json:"record"`
		MultiPage      string    `json:"multiPage"`
		Tab            *int      `json:"tab"`
		Seconds        *int      `json:"seconds"`
		MultiPageValue *exprNode `json:"multiPageValue"`
		TabValue       *exprNode `json:"tabValue"`
		SecondsValue   *exprNode `json:"secondsValue"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*target = screenSpec(raw)
	return nil
}

// binding is one parsed functions.json binding.
type binding struct {
	Kind string
	// Scope "row": the component reads this setting once per row.
	Scope      string
	Events     map[string]*flowBinding // action-flows
	Steps      []*step                 // action
	Expression *exprNode               // expression
	Reference  *exprNode               // data-reference
	Value      Value                   // data-value and nested
	Converted  *binding                // nested, when it parses as a binding
	Subs       map[string]*subBinding  // general-code
}

type flowBinding struct {
	Steps []*step
}

type subBinding struct {
	Kind       string
	Visibility string
	Params     []string
	Steps      []*step
	Blocked    bool
}

func parseBinding(raw json.RawMessage) (*binding, error) {
	var decoded struct {
		Kind       string                     `json:"kind"`
		Scope      string                     `json:"scope"`
		Events     map[string]json.RawMessage `json:"events"`
		Steps      []*step                    `json:"steps"`
		Expression *exprNode                  `json:"expression"`
		Reference  json.RawMessage            `json:"reference"`
		Value      json.RawMessage            `json:"value"`
		Converted  json.RawMessage            `json:"converted"`
		Subs       map[string]json.RawMessage `json:"subs"`
	}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, fmt.Errorf("binding is not valid JSON: %w", err)
	}
	parsed := &binding{Kind: decoded.Kind, Scope: decoded.Scope, Steps: decoded.Steps, Expression: decoded.Expression}
	switch decoded.Kind {
	case "action-flows":
		parsed.Events = map[string]*flowBinding{}
		for event, rawFlow := range decoded.Events {
			var flow struct {
				Steps []*step `json:"steps"`
			}
			if err := json.Unmarshal(rawFlow, &flow); err != nil {
				return nil, fmt.Errorf("event %s: %w", event, err)
			}
			parsed.Events[event] = &flowBinding{Steps: flow.Steps}
		}
	case "action", "expression":
		// Steps or Expression already decoded.
	case "data-reference":
		reference, err := parseReference(decoded.Reference)
		if err != nil {
			return nil, err
		}
		parsed.Reference = reference
	case "data-value", "nested":
		if len(decoded.Value) > 0 {
			var value Value
			if err := json.Unmarshal(decoded.Value, &value); err != nil {
				return nil, err
			}
			parsed.Value = value
		}
		if decoded.Kind == "nested" && len(decoded.Converted) > 0 {
			// The converted tree may itself be a binding; when it is
			// not, the saved value stands.
			if converted, err := parseBinding(decoded.Converted); err == nil {
				parsed.Converted = converted
			}
		}
	case "general-code":
		parsed.Subs = map[string]*subBinding{}
		for name, rawSub := range decoded.Subs {
			var sub struct {
				Kind       string   `json:"kind"`
				Visibility string   `json:"visibility"`
				Params     []string `json:"params"`
				Steps      []*step  `json:"steps"`
				Blocked    bool     `json:"blocked"`
			}
			if err := json.Unmarshal(rawSub, &sub); err != nil {
				return nil, fmt.Errorf("sub %s: %w", name, err)
			}
			parsed.Subs[name] = &subBinding{
				Kind: sub.Kind, Visibility: sub.Visibility,
				Params: sub.Params, Steps: sub.Steps, Blocked: sub.Blocked,
			}
		}
	default:
		return nil, fmt.Errorf("unknown binding kind %q", decoded.Kind)
	}
	return parsed, nil
}

// parseReference accepts a data-reference payload: either a full
// reference expression node or a bare {scope, path, raw} object.
func parseReference(raw json.RawMessage) (*exprNode, error) {
	if len(raw) == 0 {
		return nil, fmt.Errorf("data-reference binding has no reference")
	}
	node := &exprNode{}
	if err := json.Unmarshal(raw, node); err != nil {
		return nil, err
	}
	if node.Kind == "" {
		node.Kind = "reference"
	}
	if node.Scope == "" && len(node.Path) > 0 {
		node.Scope = "object"
	}
	return node, nil
}

// calloutSignal stops an action so the caller can roll the
// transaction back, make the callout outside it, cache the answer in
// the context under calloutCacheContextKey, and re-run the action.
// On the re-run the executor finds the cached answer and carries on
// instead of signalling again, exactly as the runtime does.
type calloutSignal struct {
	operation      string
	fields         map[string]Value
	key            string
	idempotencyKey string
}

func (signal *calloutSignal) Error() string {
	return "callout " + signal.operation + " must run outside the transaction"
}

// calloutCacheKey identifies one callout by operation and the
// canonical JSON of its fields (encoding/json sorts map keys).
func calloutCacheKey(operation string, fields map[string]Value) string {
	encoded, err := json.Marshal(fields)
	if err != nil {
		encoded = []byte("{}")
	}
	return operation + "\x00" + string(encoded)
}

var (
	errExitLoop   = errors.New("exit loop")
	errExitSub    = errors.New("exit sub")
	errNeedsInput = errors.New("action needs client input")
)

// runBinding executes one binding: an action-flows event or action
// steps run as an action; expression and data bindings return their
// value in result.Values["value"].
func (core *engineCore) runBinding(ctx context.Context, session Session, pkg *tenantPackage, bindingKey string, event string, inputs ActionInputs) (ActionResult, error) {
	if pkg == nil {
		return ActionResult{}, &Error{Code: CodeUnavailable, Message: "App package is not loaded"}
	}
	parsed := pkg.functions.bindings[bindingKey]
	if parsed == nil {
		return ActionResult{}, &Error{Code: CodeNotFound, Message: "Binding " + bindingKey + " was not found"}
	}
	state := newActionState(core, session, pkg, inputs)
	state.bindingKey = bindingKey
	state.event = event
	// The answer of a message box runs as an action of its own:
	// "click__box1__yes" is what follows Yes or OK in the first box.
	event, answers := splitBoxEvent(event)
	switch parsed.Kind {
	case "action-flows":
		flow := parsed.Events[event]
		if flow == nil && event == "" && len(parsed.Events) == 1 {
			for _, only := range parsed.Events {
				flow = only
			}
		}
		if flow == nil {
			return ActionResult{}, &Error{Code: CodeNotFound, Message: "Binding " + bindingKey + " has no event " + event}
		}
		return state.runAnswer(ctx, bindingKey, event, answers, flow.Steps)
	case "action":
		return state.runAnswer(ctx, bindingKey, event, answers, parsed.Steps)
	case "general-code":
		// Subs are inlined at call sites by the converter; a bare
		// general-code binding has nothing to run on its own.
		return ActionResult{Values: map[string]Value{}}, nil
	default:
		value, err := state.bindingValue(ctx, parsed)
		if err != nil {
			return ActionResult{}, err
		}
		return ActionResult{Values: map[string]Value{"value": value}}, nil
	}
}

// evaluateBindingValue evaluates an expression or data binding for
// page data.
func (core *engineCore) evaluateBindingValue(ctx context.Context, session Session, pkg *tenantPackage, bindingKey string, inputs ActionInputs) (Value, error) {
	if pkg == nil {
		return nil, &Error{Code: CodeUnavailable, Message: "App package is not loaded"}
	}
	parsed := pkg.functions.bindings[bindingKey]
	if parsed == nil {
		return nil, &Error{Code: CodeNotFound, Message: "Binding " + bindingKey + " was not found"}
	}
	state := newActionState(core, session, pkg, inputs)
	return state.bindingValue(ctx, parsed)
}

func (state *actionState) bindingValue(ctx context.Context, parsed *binding) (Value, error) {
	switch parsed.Kind {
	case "expression":
		return state.eval(ctx, parsed.Expression)
	case "data-reference":
		return state.eval(ctx, parsed.Reference)
	case "data-value":
		return parsed.Value, nil
	case "nested":
		if parsed.Converted != nil {
			return state.bindingValue(ctx, parsed.Converted)
		}
		return parsed.Value, nil
	default:
		return nil, fmt.Errorf("binding kind %q has no value", parsed.Kind)
	}
}

func (state *actionState) runStepsResult(ctx context.Context, steps []*step) (ActionResult, error) {
	err := state.runSteps(ctx, steps)
	if errors.Is(err, errWait) {
		state.parkWaitPayload()
	}
	result := ActionResult{
		Values:  map[string]Value{},
		Effects: state.effects,
		Needs:   state.needs,
		Wait:    state.waitRequest,
		Created: state.created,
	}
	for name, value := range state.variables {
		result.Values[name] = value
	}
	switch {
	case err == nil, errors.Is(err, errExitSub),
		errors.Is(err, errWait):
		return result, nil
	case errors.Is(err, errNeedsInput):
		// Nothing after the question ran; the caller returns Needs
		// and saves nothing.
		return result, nil
	case errors.Is(err, errExitLoop):
		return result, fmt.Errorf("EXITLOOP outside a loop")
	default:
		return result, err
	}
}

func (state *actionState) runSteps(ctx context.Context, steps []*step) error {
	for index, current := range steps {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := state.runStep(ctx, current); err != nil {
			if errors.Is(err, errWait) {
				state.waitRemaining = append(state.waitRemaining, steps[index+1:]...)
			}
			return err
		}
	}
	return nil
}

// splitBoxEvent takes "click__box1__yes__box2__no" apart: the event and
// the answers given, first box first.
func splitBoxEvent(event string) (string, []string) {
	parts := strings.Split(event, "__box")
	return parts[0], parts[1:]
}

// boxNames numbers the message boxes of one action from top to bottom,
// also those inside IF; the boxes inside an answer belong to that
// answer. The generated code numbers them the same way.
func boxNames(steps []*step, prefix string) map[*step]string {
	names := map[*step]string{}
	var walk func(steps []*step)
	walk = func(steps []*step) {
		for _, current := range steps {
			if current == nil {
				continue
			}
			if current.Name == "INFOSCREEN" || current.Name == "CONFIRMSCREEN" {
				names[current] = fmt.Sprintf("%s__box%d", prefix, len(names)+1)
				continue
			}
			walk(current.Body)
			walk(current.ElseBody)
		}
	}
	walk(steps)
	return names
}

func (state *actionState) answerEvent(box *step, answer string, steps []*step) string {
	name := state.boxes[box]
	if name == "" || len(steps) == 0 {
		return ""
	}
	return name + "__" + answer
}

// runAnswer runs an action, or only what follows one answer in it.
func (state *actionState) runAnswer(ctx context.Context, bindingKey string, event string,
	answers []string, steps []*step) (ActionResult, error) {
	state.event = event
	state.boxes = boxNames(steps, event)
	for _, answer := range answers {
		number, choice, _ := strings.Cut(answer, "__")
		name := state.event + "__box" + number
		var box *step
		for candidate, known := range state.boxes {
			if known == name {
				box = candidate
			}
		}
		if box == nil || choice != "yes" && choice != "no" {
			return ActionResult{}, &Error{Code: CodeNotFound,
				Message: "Binding " + bindingKey + " has no answer " + name + "__" + choice}
		}
		steps = box.Body
		if choice == "no" {
			steps = box.ElseBody
		}
		state.event = name + "__" + choice
		state.boxes = boxNames(steps, state.event)
	}
	return state.runStepsResult(ctx, steps)
}

// guardsPass evaluates a step's guards: every guard must be true for
// the step to run.
func (state *actionState) guardsPass(ctx context.Context, current *step) (bool, error) {
	for _, guard := range current.Guards {
		value, err := state.eval(ctx, guard.Condition)
		if err != nil {
			return false, err
		}
		if !truthy(value) {
			return false, nil
		}
	}
	return true, nil
}

func (state *actionState) addEffect(effect Effect) {
	// The runtime caps client effects at 50 per action.
	if len(state.effects) < 50 {
		state.effects = append(state.effects, effect)
	}
}

func (state *actionState) evalValues(ctx context.Context, nodes []*exprNode) ([]Value, error) {
	values := make([]Value, 0, len(nodes))
	for _, node := range nodes {
		value, err := state.eval(ctx, node)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, nil
}

func (state *actionState) evalFields(ctx context.Context, fields []stepFieldValue) (map[string]Value, error) {
	values := map[string]Value{}
	for _, field := range fields {
		value, err := state.eval(ctx, field.Value)
		if err != nil {
			return nil, err
		}
		values[field.Field] = value
	}
	return values, nil
}

func (state *actionState) evalCriteria(ctx context.Context, fields []stepFieldValue) ([]Criterion, error) {
	criteria := make([]Criterion, 0, len(fields))
	for _, field := range fields {
		value, err := state.eval(ctx, field.Value)
		if err != nil {
			return nil, err
		}
		name, relationship := field.Field, []string(nil)
		if dot := strings.Index(field.Field, "."); dot > 0 {
			relationship = []string{field.Field[:dot]}
			name = field.Field[dot+1:]
		}
		criteria = append(criteria, Criterion{
			Field: name, RelationshipPath: relationship,
			Operator: FilterEqual, Value: value,
		})
	}
	return criteria, nil
}

func recordIDText(value Value) string {
	if record, ok := value.(Record); ok {
		return toText(record["Id"])
	}
	if fields, ok := value.(map[string]Value); ok {
		return toText(fields["Id"])
	}
	return toText(value)
}

func (state *actionState) setAlias(alias string, value Value) {
	if alias != "" {
		state.variables[alias] = value
	}
}

func (state *actionState) runStep(ctx context.Context, current *step) error {
	if current == nil {
		return nil
	}
	pass, err := state.guardsPass(ctx, current)
	if err != nil {
		return err
	}
	if !pass {
		return nil
	}
	if current.NameValue != nil {
		value, err := state.eval(ctx, current.NameValue)
		if err != nil {
			return err
		}
		resolved := *current
		resolved.NameValue, resolved.Object = nil, StepName(value)
		if resolved.Object == "" {
			return &Error{Code: CodeValidation, Message: current.Name +
				" has no name: the setting or value it comes from is blank"}
		}
		current = &resolved
	}
	switch current.Name {
	case "ACTIONS":
		return state.runSteps(ctx, current.Body)
	case "IF":
		condition := true
		if len(current.Values) > 0 {
			value, err := state.eval(ctx, current.Values[0])
			if err != nil {
				return err
			}
			condition = truthy(value)
		}
		if condition {
			return state.runSteps(ctx, current.Body)
		}
		return state.runSteps(ctx, current.ElseBody)
	case "LET":
		if len(current.Values) == 0 {
			return fmt.Errorf("LET %s has no value", current.Object)
		}
		value, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return err
		}
		state.variables[current.Object] = value
		return nil
	case "STATE":
		if len(current.Values) == 0 {
			return fmt.Errorf("STATE %s has no value", current.Object)
		}
		value, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return err
		}
		state.variables[current.Object] = value
		SetPageValue(state.inputs.Values, current.Object, value)
		state.addEffect(Effect{Kind: EffectSetValue, Component: current.Object, Value: value, pageState: true})
		return nil
	case "EXITLOOP":
		return errExitLoop
	case "EXITSUB":
		return errExitSub
	case "SCREEN":
		return state.screenEffect(ctx, current)
	case "CLOSESCREEN":
		state.addEffect(Effect{Kind: EffectCloseScreen, Mode: current.Object})
		return nil
	case "LOCKSCREEN":
		state.addEffect(Effect{Kind: EffectLockScreen})
		return nil
	case "INFOSCREEN":
		message, style, size, err := state.messageStyleSize(ctx, current)
		if err != nil {
			return err
		}
		// Shown after the save. What follows OK runs when it is tapped;
		// the other steps of this action go on.
		state.addEffect(Effect{Kind: EffectInfoScreen, Message: message, Style: style, Size: size,
			Yes: state.answerEvent(current, "yes", current.Body)})
		return nil
	case "CONFIRMSCREEN":
		return state.confirmScreen(ctx, current)
	case "LOCATION":
		answer, ok := state.inputs.Answers["location"]
		if !ok {
			state.needs = &NeedsInput{Kind: NeedsLocation, Key: "location"}
			return errNeedsInput
		}
		state.setAlias(current.Alias, answer)
		return nil
	case "WAIT":
		return state.waitStep(ctx, current)
	case "DEVICE":
		values, err := state.evalValues(ctx, current.Values)
		if err != nil {
			return err
		}
		effect := Effect{Kind: EffectDevice}
		if len(values) > 0 {
			effect.Device = DeviceRef(values[0])
		}
		if len(values) > 1 {
			effect.DeviceCommand = toText(values[1])
		}
		if len(values) > 2 {
			effect.Text = toText(values[2])
		}
		state.addEffect(effect)
		return nil
	case "PRINT":
		recordID, err := state.stepRecordID(ctx, current)
		if err != nil {
			return err
		}
		printer, err := state.evalValues(ctx, current.Values)
		if err != nil {
			return err
		}
		effect := Effect{Kind: EffectPrint, Template: current.Object, RecordID: recordID}
		if len(printer) > 0 {
			effect.Device = DeviceRef(printer[0])
		}
		state.addEffect(effect)
		return nil
	case "PAIRDISPLAY":
		state.addEffect(Effect{Kind: EffectPairDisplay, Page: current.Object})
		return nil
	case "PAIRGUEST":
		values, err := state.evalValues(ctx, current.Values)
		if err != nil {
			return err
		}
		effect := Effect{Kind: EffectPairGuest, Page: current.Object}
		if len(values) > 0 {
			effect.RecordID = recordIDText(values[0])
		}
		state.addEffect(effect)
		return nil
	case "VALUE", "PROPERTY", "PAGEVALUE", "RUNONPAGE", "NAVIGATE", "FILTER":
		return state.setEffect(ctx, current)
	case "GETRECORD":
		return state.getRecord(ctx, current)
	case "CREATERECORD", "UPDATERECORD", "DELETERECORD":
		return state.writeRecord(ctx, current)
	case "FOREACH":
		return state.forEach(ctx, current)
	case "WHILE":
		return state.whileLoop(ctx, current)
	case "LOOP":
		return state.countedLoop(ctx, current)
	case "REPEAT":
		return state.repeatLoop(ctx, current)
	case "FLOW":
		return state.runFlowStep(ctx, current)
	case "CALLOUT":
		return state.calloutStep(ctx, current)
	case "EMAIL", "WHATSAPP", "SMS":
		return state.messageStep(ctx, current)
	case "CREATEPDF":
		return state.createPDFStep(ctx, current)
	case "GUESTLINK":
		return state.guestLinkStep(ctx, current)
	case "SIGNIN":
		return state.signInStep(ctx, current)
	default:
		return fmt.Errorf("unknown action command %s", current.Name)
	}
}

func (state *actionState) screenEffect(ctx context.Context, current *step) error {
	effect := Effect{Kind: EffectScreen, Page: current.Object, Mode: "current"}
	if current.Screen != nil {
		screen := current.Screen
		if screen.Page != "" {
			effect.Page = screen.Page
		}
		if screen.Mode != "" {
			effect.Mode = screen.Mode
		}
		if screen.Record != nil {
			record, err := state.eval(ctx, screen.Record)
			if err != nil {
				return err
			}
			effect.RecordID, effect.recordGiven = recordIDText(record), true
		}
		if screen.MultiPageValue != nil {
			value, err := state.eval(ctx, screen.MultiPageValue)
			if err != nil {
				return err
			}
			effect.Component = StepName(value)
		}
		if screen.MultiPage != "" {
			effect.Component = screen.MultiPage
		}
		if effect.Component != "" {
			// SCREEN(Page, Pages, 3) only switches the tab where Page is
			// open; a blank mode says so.
			if screen.ModeGiven != nil && !*screen.ModeGiven {
				effect.Mode = ""
			}
		}
		if screen.Tab != nil {
			effect.Tab = fmt.Sprintf("%d", *screen.Tab)
		}
		if screen.TabValue != nil {
			value, err := state.eval(ctx, screen.TabValue)
			if err != nil {
				return err
			}
			effect.Tab = toText(value)
		}
		if screen.SecondsValue != nil {
			value, err := state.eval(ctx, screen.SecondsValue)
			if err != nil {
				return err
			}
			seconds, err := toNumber(value)
			if err != nil {
				return err
			}
			effect.Seconds, effect.timeGiven = int(seconds), true
		}
		if screen.Seconds != nil {
			effect.Seconds, effect.timeGiven = *screen.Seconds, true
		}
	}
	state.addEffect(effect)
	return nil
}

func (state *actionState) messageStyleSize(ctx context.Context, current *step) (string, string, string, error) {
	message := ""
	if current.Message != nil {
		value, err := state.eval(ctx, current.Message)
		if err != nil {
			return "", "", "", err
		}
		message = toText(value)
	} else if len(current.Values) > 0 {
		value, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return "", "", "", err
		}
		message = toText(value)
	}
	style, size := "", ""
	if current.Style != nil {
		value, err := state.eval(ctx, current.Style)
		if err != nil {
			return "", "", "", err
		}
		style = toText(value)
	}
	if current.Size != nil {
		value, err := state.eval(ctx, current.Size)
		if err != nil {
			return "", "", "", err
		}
		size = toText(value)
	}
	return message, style, size, nil
}

func (state *actionState) confirmScreen(ctx context.Context, current *step) error {
	message, style, size, err := state.messageStyleSize(ctx, current)
	if err != nil {
		return err
	}
	// Shown after the save; Yes and No run as actions of their own.
	state.addEffect(Effect{Kind: EffectConfirmScreen, Message: message, Style: style, Size: size,
		Yes: state.answerEvent(current, "yes", current.Body),
		No:  state.answerEvent(current, "no", current.ElseBody)})
	return nil
}

// waitStep stops the action and asks the engine to schedule the
// remaining steps as a durable job. ResumeStep is "wait:<uuid>",
// unique per WAIT; the remaining steps travel in the job payload.
func (state *actionState) waitStep(ctx context.Context, current *step) error {
	values, err := state.evalValues(ctx, current.Values)
	if err != nil {
		return err
	}
	seconds := 0.0
	if len(values) > 0 {
		minutes, err := toNumber(values[0])
		if err != nil {
			return err
		}
		seconds += minutes * 60
	}
	if len(values) > 1 {
		extra, err := toNumber(values[1])
		if err != nil {
			return err
		}
		seconds += extra
	}
	// Main clamp: 1 second to 365 days.
	if seconds < 1 {
		seconds = 1
	}
	if seconds > 365*24*3600 {
		seconds = 365 * 24 * 3600
	}
	state.waitDelay = time.Duration(seconds) * time.Second
	resumeStep := "wait:" + freshIdempotencyKey()
	state.waitRequest = &WaitRequest{Seconds: int(seconds), ResumeStep: resumeStep}
	return errWait
}

// parkWaitPayload stores the interpreter continuation for the
// engine scheduler, keyed by ResumeStep. ExecuteAction consumes it
// after commit; a direct runBinding caller sees result.Wait only.
func (state *actionState) parkWaitPayload() {
	if state.waitRequest == nil || state.core == nil {
		return
	}
	core := state.core
	if core.waitMu == nil {
		core.waitMu = &sync.Mutex{}
	}
	core.waitMu.Lock()
	defer core.waitMu.Unlock()
	if core.waitPayloads == nil {
		core.waitPayloads = map[string]continuationPayload{}
	}
	variables := map[string]Value{}
	for name, value := range state.variables {
		variables[name] = value
	}
	app := App{}
	if state.pkg != nil {
		app = state.pkg.app
	}
	core.waitPayloads[state.waitRequest.ResumeStep] = continuationPayload{
		ResumeStep: state.waitRequest.ResumeStep,
		Session:    snapshotSession(state.session),
		App:        app,
		BindingKey: state.bindingKey,
		Event:      state.event,
		Values:     state.inputs.Values,
		Variables:  variables,
		Steps:      state.waitRemaining,
	}
}

func (state *actionState) setEffect(ctx context.Context, current *step) error {
	var value Value
	if len(current.Values) > 0 {
		evaluated, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return err
		}
		value = evaluated
	}
	switch current.Name {
	case "VALUE":
		SetPageValue(state.inputs.Values, current.Object, value)
		state.addEffect(Effect{Kind: EffectSetValue, Component: current.Object, Value: value})
	case "PROPERTY":
		component, property := current.Object, ""
		if dot := strings.LastIndex(current.Object, "."); dot > 0 {
			component, property = current.Object[:dot], current.Object[dot+1:]
		}
		SetPageProperty(state.inputs.Values, component, property, value)
		state.addEffect(Effect{Kind: EffectSetProperty, Component: component, Property: property, Value: value})
	case "PAGEVALUE":
		parts := strings.SplitN(current.Object, ".", 3)
		effect := Effect{Kind: EffectPageValue, Value: value}
		if len(parts) == 3 {
			effect.Page, effect.Component, effect.Property = parts[0], parts[1], parts[2]
		} else {
			effect.Component = current.Object
		}
		state.addEffect(effect)
	case "RUNONPAGE":
		page, sub := current.Object, ""
		if dot := strings.Index(current.Object, "."); dot > 0 {
			page, sub = current.Object[:dot], current.Object[dot+1:]
		}
		state.addEffect(Effect{Kind: EffectRunOnPage, Page: page, Component: sub, Value: value})
	case "NAVIGATE":
		state.addEffect(Effect{Kind: EffectNavigate, Component: current.Object, Value: value})
	case "FILTER":
		state.addEffect(Effect{Kind: EffectFilter, Component: current.Object, Value: value})
	}
	return nil
}

func (state *actionState) stepRecordID(ctx context.Context, current *step) (string, error) {
	if current.ID != nil {
		value, err := state.eval(ctx, current.ID)
		if err != nil {
			return "", err
		}
		return recordIDText(value), nil
	}
	if len(current.Values) > 0 {
		value, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return "", err
		}
		return recordIDText(value), nil
	}
	return "", nil
}

func (state *actionState) getRecord(ctx context.Context, current *step) error {
	if state.core == nil || state.core.services.Data == nil {
		return &Error{Code: CodeUnavailable, Message: "Record data is not available"}
	}
	criteria, err := state.evalCriteria(ctx, current.Fields)
	if err != nil {
		return err
	}
	var record Record
	var found bool
	if current.SharedQueryID != "" {
		// Shared read: reuse the preload result for this q<n> in
		// the same request instead of querying again.
		filter := &Filter{Operator: FilterAnd}
		for _, criterion := range criteria {
			operator := criterion.Operator
			if operator == "" {
				operator = FilterEqual
			}
			filter.Children = append(filter.Children, &Filter{
				Operator: operator, Field: criterion.Field,
				RelationshipPath: criterion.RelationshipPath, Value: criterion.Value,
			})
		}
		result, queryErr := state.core.services.Data.Query(ctx, state.session, Query{
			ID: current.SharedQueryID, Object: current.Object,
			AllFields: true, Filter: filter, Limit: 1,
		})
		err = queryErr
		if err == nil && len(result.Records) > 0 {
			record, found = result.Records[0], true
		}
	} else {
		record, found, err = state.core.services.Data.First(ctx, state.session, current.Object, criteria)
	}
	if err != nil {
		return err
	}
	if !found || record == nil {
		record = Record{}
	}
	if current.Alias != "" {
		state.variables[current.Alias] = record
	} else {
		state.variables[current.Object] = record
	}
	return nil
}

func (state *actionState) writeRecord(ctx context.Context, current *step) error {
	if state.core == nil || state.core.services.Records == nil {
		return &Error{Code: CodeUnavailable, Message: "Record writes are not available"}
	}
	records := state.core.services.Records
	switch current.Name {
	case "CREATERECORD":
		values, err := state.evalFields(ctx, current.Fields)
		if err != nil {
			return err
		}
		saved, err := records.Create(ctx, state.session, current.Object, values)
		if err != nil {
			return err
		}
		state.created = append(state.created, CreatedRecord{Object: current.Object, ID: recordIDText(saved)})
		state.setAlias(current.Alias, saved)
		return nil
	case "UPDATERECORD":
		recordID, err := state.stepRecordID(ctx, current)
		if err != nil {
			return err
		}
		values, err := state.evalFields(ctx, current.Fields)
		if err != nil {
			return err
		}
		saved, err := records.Update(ctx, state.session, current.Object, recordID, values, UpdateOptions{})
		if err != nil {
			return err
		}
		state.setAlias(current.Alias, saved)
		return nil
	default: // DELETERECORD
		recordID, err := state.stepRecordID(ctx, current)
		if err != nil {
			return err
		}
		return records.Delete(ctx, state.session, current.Object, recordID)
	}
}

// runLoopBody runs one loop body; EXITLOOP ends the loop normally.
func (state *actionState) runLoopBody(ctx context.Context, body []*step) (bool, error) {
	err := state.runSteps(ctx, body)
	if errors.Is(err, errExitLoop) {
		return true, nil
	}
	return false, err
}

func (state *actionState) forEach(ctx context.Context, current *step) error {
	var items []Value
	if current.Source != nil {
		source, err := state.eval(ctx, current.Source)
		if err != nil {
			return err
		}
		switch typed := source.(type) {
		case []Value:
			items = typed
		case nil:
			items = nil
		default:
			return fmt.Errorf("FOREACH source is not a collection")
		}
	} else {
		if state.core == nil || state.core.services.Data == nil {
			return &Error{Code: CodeUnavailable, Message: "Record data is not available"}
		}
		criteria, err := state.evalCriteria(ctx, current.Fields)
		if err != nil {
			return err
		}
		query := Query{ID: current.SharedQueryID, Object: current.Object, AllFields: true, Limit: 501}
		if len(criteria) > 0 {
			children := make([]*Filter, 0, len(criteria))
			for _, criterion := range criteria {
				children = append(children, &Filter{
					Operator: FilterEqual, Field: criterion.Field,
					RelationshipPath: criterion.RelationshipPath, Value: criterion.Value,
				})
			}
			query.Filter = &Filter{Operator: FilterAnd, Children: children}
		}
		result, err := state.core.services.Data.Query(ctx, state.session, query)
		if err != nil {
			return err
		}
		if result.Total > 500 || len(result.Records) > 500 {
			return fmt.Errorf("FOREACH over %s matched more than 500 records", current.Object)
		}
		for _, record := range result.Records {
			items = append(items, record)
		}
	}
	for _, item := range items {
		// The alias keeps the last item after the loop, as today.
		state.setAlias(current.Alias, item)
		stop, err := state.runLoopBody(ctx, current.Body)
		if err != nil {
			return err
		}
		if stop {
			break
		}
	}
	return nil
}

func (state *actionState) whileLoop(ctx context.Context, current *step) error {
	if len(current.Values) == 0 {
		return fmt.Errorf("WHILE has no condition")
	}
	for bodies := 0; ; bodies++ {
		condition, err := state.eval(ctx, current.Values[0])
		if err != nil {
			return err
		}
		if !truthy(condition) {
			return nil
		}
		if bodies >= 1000 {
			return fmt.Errorf("WHILE ran 1000 times without finishing")
		}
		stop, err := state.runLoopBody(ctx, current.Body)
		if err != nil {
			return err
		}
		if stop {
			return nil
		}
	}
}

func (state *actionState) countedLoop(ctx context.Context, current *step) error {
	timesNode := current.Source
	if timesNode == nil && len(current.Values) > 0 {
		timesNode = current.Values[0]
	}
	if timesNode == nil {
		return fmt.Errorf("LOOP has no times value")
	}
	value, err := state.eval(ctx, timesNode)
	if err != nil {
		return err
	}
	number, err := toNumber(value)
	if err != nil {
		return err
	}
	times := int(math.Trunc(number))
	if times < 0 || times > 500 {
		return fmt.Errorf("LOOP times must be between 0 and 500, got %d", times)
	}
	alias := current.Alias
	if alias == "" {
		alias = "Loop"
	}
	for index := 1; index <= times; index++ {
		state.variables[alias] = Record{"Index": float64(index)}
		stop, err := state.runLoopBody(ctx, current.Body)
		if err != nil {
			return err
		}
		if stop {
			break
		}
	}
	return nil
}

func (state *actionState) repeatLoop(ctx context.Context, current *step) error {
	// Values: until condition, every seconds, max times.
	everySeconds, maxTimes := 2.0, 10.0
	if len(current.Values) > 1 {
		value, err := state.eval(ctx, current.Values[1])
		if err != nil {
			return err
		}
		if !isBlank(value) {
			everySeconds, err = toNumber(value)
			if err != nil {
				return err
			}
		}
	}
	if len(current.Values) > 2 {
		value, err := state.eval(ctx, current.Values[2])
		if err != nil {
			return err
		}
		if !isBlank(value) {
			maxTimes, err = toNumber(value)
			if err != nil {
				return err
			}
		}
	}
	everySeconds = math.Max(0, math.Min(30, everySeconds))
	times := int(math.Max(1, math.Min(200, math.Trunc(maxTimes))))
	slept := time.Duration(0)
	for run := 1; run <= times; run++ {
		stop, err := state.runLoopBody(ctx, current.Body)
		if err != nil {
			return err
		}
		if stop {
			return nil
		}
		if len(current.Values) > 0 {
			until, err := state.eval(ctx, current.Values[0])
			if err != nil {
				return err
			}
			if truthy(until) {
				return nil
			}
		}
		if run == times {
			break
		}
		wait := time.Duration(everySeconds * float64(time.Second))
		if slept+wait > 55*time.Second {
			wait = 55*time.Second - slept
		}
		if wait <= 0 {
			continue
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
		slept += wait
	}
	return nil
}

func (state *actionState) runFlowStep(ctx context.Context, current *step) error {
	if state.continuation {
		// After WAIT there is no client: the flow runs server-side
		// (autolaunched), as in the main runtime.
		if state.core == nil || state.core.services.Flows == nil {
			return &Error{Code: CodeUnavailable, Message: "Flows are not available"}
		}
		_, err := state.core.services.Flows.RunFlow(ctx, state.session, current.Object, nil)
		return err
	}
	// FLOW is a screen effect after the save commits; the action
	// carries on.
	state.addEffect(Effect{Kind: EffectFlow, FlowAPI: current.Object})
	return nil
}

func (state *actionState) calloutStep(ctx context.Context, current *step) error {
	fields, err := state.evalFields(ctx, current.Fields)
	if err != nil {
		return err
	}
	key := calloutCacheKey(current.Object, fields)
	if cache, ok := ctx.Value(calloutCacheContextKey{}).(map[string]CalloutResult); ok {
		if cached, found := cache[key]; found {
			state.setAlias(current.Alias, cached.Body)
			return nil
		}
	}
	return &calloutSignal{operation: current.Object, fields: fields, key: key, idempotencyKey: freshIdempotencyKey()}
}

func freshIdempotencyKey() string {
	bytes := make([]byte, 16)
	if _, err := rand.Read(bytes); err != nil {
		return fmt.Sprintf("send-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(bytes)
}

func (state *actionState) messageStep(ctx context.Context, current *step) error {
	if state.core == nil || state.core.services.Credentials == nil {
		return &Error{Code: CodeUnavailable, Message: "Messages are not available"}
	}
	values, err := state.evalValues(ctx, current.Values)
	if err != nil {
		return err
	}
	arguments := make([]string, 0, len(values))
	for _, value := range values {
		arguments = append(arguments, toText(value))
	}
	status, err := state.core.services.Credentials.SendMessage(
		ctx, state.session, Channel(current.Name), current.Object, arguments, freshIdempotencyKey())
	if err != nil {
		return err
	}
	state.setAlias(current.Alias, float64(status))
	return nil
}

func (state *actionState) createPDFStep(ctx context.Context, current *step) error {
	recordID, err := state.stepRecordID(ctx, current)
	if err != nil {
		return err
	}
	if state.continuation {
		// After WAIT the server renders, as in the main runtime.
		if state.core == nil || state.core.services.Documents == nil {
			return &Error{Code: CodeUnavailable, Message: "PDF creation is not available"}
		}
		fileID, err := state.core.services.Documents.CreatePDF(ctx, state.session, current.Object, recordID)
		if err != nil {
			return err
		}
		state.setAlias(current.Alias, Record{"FileId": fileID})
		return nil
	}
	// Immediate CREATEPDF is a browser device step: pause, the
	// client renders and uploads, and the action re-runs with the
	// answer under "createPdf" (a file id string or {FileId}).
	// Nothing is saved until then; an uploaded PDF is not rolled
	// back by a later failure, matching the main runtime.
	// Several PDFs in one action each have their own answer.
	state.pdfs++
	key := "createPdf"
	if state.pdfs > 1 {
		key = fmt.Sprintf("createPdf%d", state.pdfs)
	}
	if answer, ok := state.inputs.Answers[key]; ok {
		fileID := ""
		switch value := answer.(type) {
		case map[string]any:
			fileID = toText(value["FileId"])
		case string:
			fileID = value
		case Record:
			fileID = toText(value["FileId"])
		}
		state.setAlias(current.Alias, Record{"FileId": fileID})
		return nil
	}
	state.needs = &NeedsInput{
		Kind: NeedsCreatePDF, Key: key,
		Template: current.Object, RecordID: recordID,
	}
	return errNeedsInput
}

func (state *actionState) guestLinkStep(ctx context.Context, current *step) error {
	if state.core == nil || state.core.services.Guests == nil {
		return &Error{Code: CodeUnavailable, Message: "Guest links are not available"}
	}
	values, err := state.evalValues(ctx, current.Values)
	if err != nil {
		return err
	}
	appAPIName := current.Object
	recordID := ""
	if len(values) > 0 && appAPIName == "" {
		appAPIName = toText(values[0])
		if len(values) > 1 {
			recordID = recordIDText(values[1])
		}
	} else if len(values) > 0 {
		recordID = recordIDText(values[0])
	}
	linkURL, err := state.core.services.Guests.GuestLink(ctx, state.session, appAPIName, recordID)
	if err != nil {
		return err
	}
	// Alias {Url, Path, Id}: Path and Id come from the link itself.
	path := linkURL
	if index := strings.Index(linkURL, "/guest/"); index >= 0 {
		path = linkURL[index:]
	}
	id := strings.TrimPrefix(path, "/guest/")
	if dot := strings.Index(id, "."); dot >= 0 {
		id = id[:dot]
	}
	state.setAlias(current.Alias, Record{"Url": linkURL, "Path": path, "Id": id})
	return nil
}

func (state *actionState) signInStep(ctx context.Context, current *step) error {
	if state.core == nil || state.core.services.Sessions == nil {
		return &Error{Code: CodeUnavailable, Message: "Sign-in is not available"}
	}
	values, err := state.evalValues(ctx, current.Values)
	if err != nil {
		return err
	}
	userID, secret, page := "", "", current.Object
	if len(values) > 0 {
		userID = recordIDText(values[0])
	}
	if len(values) > 1 {
		secret = toText(values[1])
	}
	if len(values) > 2 {
		page = toText(values[2])
	}
	if state.inputs.Live != nil {
		// The live UI signs in from the browser, after the save.
		state.addEffect(Effect{Kind: EffectSignIn, Page: page, signInUser: userID, signInSecret: secret})
		return nil
	}
	// Tokens are parked on the core by SignInPerson and surfaced by
	// the HTTP actions handler; they never enter action values.
	session, _, err := state.core.services.Sessions.SignInPerson(ctx, state.session, userID, secret)
	if err != nil {
		return err
	}
	state.setAlias(current.Alias, Record{
		"UserId": session.userID, "StaffId": session.staffID, "StaffName": session.staffName,
	})
	if page != "" {
		state.addEffect(Effect{Kind: EffectScreen, Page: page, Mode: "current"})
	}
	return nil
}
