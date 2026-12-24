package engine

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// Packaged flow definitions (Agent 1 functions.json, task 3). A flow
// is the builder document the main runtime executes: elements,
// connectors, resources and trigger subscriptions, with every
// formula-shaped config value converted to the same Expr/step shapes
// as bindings and plain scalars copied exactly. Element and resource
// config therefore stays generic here; flowrun.go reads the keys the
// main runtime reads, per element type.

// packageFlow is one flow definition from functions.json. A flow
// supplied name-only (old export shape) has no elements and cannot
// run; RunFlow says so clearly.
type packageFlow struct {
	APIName              string                `json:"apiName"`
	Label                string                `json:"label"`
	FlowType             string                `json:"flowType"`
	Version              int64                 `json:"version"`
	AppAPIName           string                `json:"appApiName"`
	Active               *bool                 `json:"active"`
	Elements             []flowElement         `json:"elements"`
	Connectors           []flowConnector       `json:"connectors"`
	Resources            []flowResource        `json:"resources"`
	StartConfig          map[string]Value      `json:"startConfig"`
	TriggerSubscriptions []triggerSubscription `json:"triggerSubscriptions"`
}

func (flow *packageFlow) isActive() bool {
	return flow.Active == nil || *flow.Active
}

// flowElement is one builder element. ID is a number in current
// packages and may be a string in older ones; both normalise to text.
type flowElement struct {
	ID     string
	Type   string
	Label  string
	Config map[string]Value
	// Raw is a form exactly as it was drawn: the live UI gets it back like that.
	Raw map[string]Value
}

func (element *flowElement) UnmarshalJSON(data []byte) error {
	var raw struct {
		ID     json.RawMessage  `json:"id"`
		Type   string           `json:"type"`
		Label  string           `json:"label"`
		Config map[string]Value `json:"config"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	element.ID = flowIDText(raw.ID)
	element.Type = raw.Type
	element.Label = raw.Label
	element.Config = raw.Config
	if element.Config == nil {
		element.Config = map[string]Value{}
	}
	if element.Type == "Screen" {
		return json.Unmarshal(data, &element.Raw)
	}
	return nil
}

func (element flowElement) MarshalJSON() ([]byte, error) {
	return json.Marshal(map[string]any{
		"id": element.ID, "type": element.Type,
		"label": element.Label, "config": element.Config,
	})
}

// flowConnector is one builder edge. Kind is "normal" or "fault";
// scheduledPath marks a Wait resume path in the main runtime.
type flowConnector struct {
	ID            string
	From          string
	To            string
	Kind          string
	Label         string
	ScheduledPath bool
}

func (connector *flowConnector) UnmarshalJSON(data []byte) error {
	var raw struct {
		ID            json.RawMessage `json:"id"`
		From          json.RawMessage `json:"from"`
		To            json.RawMessage `json:"to"`
		Kind          string          `json:"kind"`
		Label         string          `json:"label"`
		ScheduledPath bool            `json:"scheduledPath"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	connector.ID = flowIDText(raw.ID)
	connector.From = flowIDText(raw.From)
	connector.To = flowIDText(raw.To)
	connector.Kind = raw.Kind
	if connector.Kind == "" {
		connector.Kind = "normal"
	}
	connector.Label = raw.Label
	connector.ScheduledPath = raw.ScheduledPath
	return nil
}

func (connector flowConnector) MarshalJSON() ([]byte, error) {
	return json.Marshal(map[string]any{
		"id": connector.ID, "from": connector.From, "to": connector.To,
		"kind": connector.Kind, "label": connector.Label,
		"scheduledPath": connector.ScheduledPath,
	})
}

// flowIDText normalises a builder id (number or string) to text.
func flowIDText(raw json.RawMessage) string {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var text string
	if err := json.Unmarshal(raw, &text); err == nil {
		return text
	}
	var number json.Number
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&number); err == nil {
		if integer, err := number.Int64(); err == nil {
			return strconv.FormatInt(integer, 10)
		}
		return number.String()
	}
	return string(raw)
}

// flowResource is one builder resource: Variable, Constant, Choice,
// Formula, Record, Record Collection or Text Template.
type flowResource struct {
	Name               string `json:"name"`
	Label              string `json:"label"`
	Type               string `json:"type"`
	DataType           string `json:"dataType"`
	IsCollection       bool   `json:"isCollection"`
	AvailableForInput  bool   `json:"availableForInput"`
	AvailableForOutput bool   `json:"availableForOutput"`
	Value              Value  `json:"value"`
	// Object names the record object for Record resources when the
	// converter carries it (also read from config-shaped extras).
	Object string `json:"object"`
}

// triggerSubscription is one flow trigger registration as read from
// SQL: record triggers key "<Object>.<event>", schedule "schedule".
type triggerSubscription struct {
	FlowType   string `json:"flowType"`
	TriggerKey string `json:"triggerKey"`
	AppAPIName string `json:"appApiName"`
}

// scheduledJob is one Schedule-Triggered Flow from functions.json.
type scheduledJob struct {
	FlowAPIName string `json:"flowApiName"`
	Object      string `json:"object"`
	StartDate   string `json:"startDate"`
	StartTime   string `json:"startTime"`
	TimeZone    string `json:"timeZone"`
	Frequency   string `json:"frequency"` // Once | Daily | Weekly | Monthly
}

// flowByAPI finds one flow in a package by API name.
func (pkg *tenantPackage) flowByAPI(apiName string) *packageFlow {
	if pkg == nil {
		return nil
	}
	for index := range pkg.functions.Flows {
		if strings.EqualFold(pkg.functions.Flows[index].APIName, apiName) {
			return &pkg.functions.Flows[index]
		}
	}
	return nil
}

// triggeredFlow reports whether a flow is record/schedule triggered
// and so cannot be manually executed, as the main runtime refuses.
func (flow *packageFlow) triggeredFlow() bool {
	flowType := strings.ToLower(flow.FlowType)
	return strings.Contains(flowType, "record-triggered") ||
		strings.Contains(flowType, "schedule-triggered") ||
		strings.Contains(flowType, "platform event")
}

func (flow *packageFlow) elementByID(id string) *flowElement {
	for index := range flow.Elements {
		if flow.Elements[index].ID == id {
			return &flow.Elements[index]
		}
	}
	return nil
}

func (flow *packageFlow) startElement() *flowElement {
	for index := range flow.Elements {
		if strings.EqualFold(flow.Elements[index].Type, "Start") {
			return &flow.Elements[index]
		}
	}
	if len(flow.Elements) > 0 {
		return &flow.Elements[0]
	}
	return nil
}

// outgoing returns the connectors leaving one element, in package
// order (the main runtime's selection depends on that order).
func (flow *packageFlow) outgoing(elementID string) []flowConnector {
	var connectors []flowConnector
	for _, connector := range flow.Connectors {
		if connector.From == elementID {
			connectors = append(connectors, connector)
		}
	}
	return connectors
}

func flowErrorf(format string, args ...any) error {
	return &Error{Code: CodeValidation, Message: fmt.Sprintf(format, args...)}
}
