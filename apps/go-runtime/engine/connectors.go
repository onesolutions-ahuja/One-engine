package engine

// Connector callout registry, copying main
// action-formula-callout-service.ts runActionCallout exactly:
// CALLOUT('Connector.Operation', fields) resolves the installed
// connector provider (md_system_definitions kind
// 'connector-providers', seeded by apps/connectors install scripts:
// Dojo, PayPal, SumUp, Square, Revolut, Brevo, WhatsApp, SmsGate,
// plus Deliveroo/JustEat/UberEats/Zeller with no operations yet),
// its Named Credential by name, operation method/path/headers/body
// templates, friendly outputs, before-chain and Paid/Failed/Pending
// result mapping. 'Card' = default card reader's connector, 'QR' =
// installed QR payment connector. No URL, header, secret or JSON is
// ever written in a formula, and no secret is returned.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
)

type connectorOperationDef struct {
	Method  string              `json:"method"`
	Path    string              `json:"path"`
	Headers string              `json:"headers"`
	Body    string              `json:"body"`
	Outputs map[string]string   `json:"outputs"`
	Before  string              `json:"before"`
	Results map[string][]string `json:"results"`
	// BodyFormat "form" sends the JSON template form-encoded.
	BodyFormat string `json:"bodyFormat"`
	// FailedWhen lists output values that mean Failed; an empty
	// list means any value.
	FailedWhen map[string][]string `json:"failedWhen"`
	// SkipWhenBlank stops after Before while this output is blank.
	SkipWhenBlank string `json:"skipWhenBlank"`
	// Refused: a clear "no" is a reply (Result Failed, Error), not a
	// stop. Unsure lists codes after which it may still be running.
	Refused *struct {
		Unsure []string `json:"unsure"`
	} `json:"refused"`
}

type connectorProvider struct {
	apiName        string
	credentialName string
	providerType   string
	operations     map[string]connectorOperationDef
}

var (
	calloutNamePattern      = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,79}$`)
	calloutReferencePattern = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9_]{0,79})\.([A-Za-z][A-Za-z0-9_]{0,79})$`)
	calloutBlankPattern     = regexp.MustCompile(`\{!([A-Za-z][A-Za-z0-9_]*)\}`)
	calloutOncePattern      = regexp.MustCompile(`^[A-Za-z0-9-]{8,40}$`)
	calloutPathTokenPattern = regexp.MustCompile(`[A-Za-z_][A-Za-z0-9_]*|\d+`)
)

// readCalloutPath pulls the scalar at a friendly output path such as
// data.items[0].id, copying main readCalloutPath.
func readCalloutPath(payload any, path string) Value {
	current := payload
	for _, token := range calloutPathTokenPattern.FindAllString(path, -1) {
		switch typed := current.(type) {
		case map[string]any:
			value, ok := typed[token]
			if !ok {
				return nil
			}
			current = value
		case []any:
			var index int
			if _, err := fmt.Sscan(token, &index); err != nil || index < 0 || index >= len(typed) {
				return nil
			}
			current = typed[index]
		default:
			return nil
		}
	}
	switch value := current.(type) {
	case nil:
		return nil
	case string:
		return truncateRunes(value, 4096)
	case float64, bool:
		return value
	default:
		encoded, _ := json.Marshal(value)
		return truncateRunes(string(encoded), 4096)
	}
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) > limit {
		return string(runes[:limit])
	}
	return value
}

// calloutVariables copies main: builder values plus <Name>Minor
// (pence) and <Name>Decimal ("12.50") helpers for numbers, and
// CalloutKey (one idempotency key per call). Scalars only.
func calloutVariables(values map[string]Value, key string) (map[string]Value, error) {
	if len(values) > 40 {
		return nil, &Error{Code: CodeValidation, Message: "CALLOUT accepts up to 40 fields"}
	}
	variables := map[string]Value{}
	for field, raw := range values {
		if !calloutNamePattern.MatchString(field) || strings.HasPrefix(field, "public_") || field == "CalloutKey" {
			return nil, &Error{Code: CodeValidation, Message: "Invalid CALLOUT field " + field}
		}
		var value Value
		switch typed := raw.(type) {
		case nil:
			value = nil
		case string:
			value = truncateRunes(typed, 4096)
		case bool:
			value = typed
		case float64:
			if math.IsNaN(typed) || math.IsInf(typed, 0) {
				return nil, &Error{Code: CodeValidation,
					Message: "CALLOUT value for " + field + " must be text, a number or TRUE/FALSE"}
			}
			value = typed
		case int:
			value = float64(typed)
		case int64:
			value = float64(typed)
		default:
			return nil, &Error{Code: CodeValidation,
				Message: "CALLOUT value for " + field + " must be text, a number or TRUE/FALSE"}
		}
		variables[field] = value
		if number, ok := value.(float64); ok {
			if _, exists := values[field+"Minor"]; !exists {
				variables[field+"Minor"] = math.Round(number * 100)
			}
			if _, exists := values[field+"Decimal"]; !exists {
				variables[field+"Decimal"] = fmt.Sprintf("%.2f", number)
			}
		}
	}
	variables["CalloutKey"] = key
	return variables, nil
}

func connectorNeeds(operation connectorOperationDef) map[string]bool {
	found := map[string]bool{}
	for _, text := range []string{operation.Path, operation.Body, operation.Headers} {
		for _, hit := range calloutBlankPattern.FindAllStringSubmatch(text, -1) {
			found[hit[1]] = true
		}
	}
	return found
}

// namedDevices reads NamedDevice records through the data service,
// so object/field/record permissions apply as in main
// FlowRecordQuery.find.
func (service *credentialService) namedDevices(ctx context.Context, session Session, criteria []Criterion) ([]Record, error) {
	fields := []FieldRef{{Field: "Name"}, {Field: "DeviceId"}, {Field: "Connector"},
		{Field: "DeviceType"}, {Field: "Active"}, {Field: "IsDefault"}}
	result, err := service.core.services.Data.Query(ctx, session, Query{
		Object: "NamedDevice", Fields: fields, Limit: 20,
		Filter: criteriaFilter(criteria),
	})
	if err != nil {
		return nil, err
	}
	return result.Records, nil
}

func criteriaFilter(criteria []Criterion) *Filter {
	children := make([]*Filter, 0, len(criteria))
	for _, criterion := range criteria {
		children = append(children, &Filter{
			Operator: FilterEqual, Field: criterion.Field, Value: criterion.Value,
		})
	}
	if len(children) == 1 {
		return children[0]
	}
	return &Filter{Operator: FilterAnd, Children: children}
}

func chosenDevice(devices []Record) Record {
	for _, device := range devices {
		if device["IsDefault"] == true {
			return device
		}
	}
	if len(devices) == 1 {
		return devices[0]
	}
	return nil
}

func (service *credentialService) findConnectorProvider(ctx context.Context, session Session, connector string) (*connectorProvider, error) {
	lower := strings.ToLower(connector)
	if lower == "card" {
		devices, err := service.namedDevices(ctx, session, []Criterion{
			{Field: "DeviceType", Value: "Card Reader"},
			{Field: "Active", Value: true},
		})
		if err != nil {
			return nil, err
		}
		chosen := chosenDevice(devices)
		name, _ := chosen["Connector"].(string)
		if chosen == nil || name == "" {
			return nil, &Error{Code: CodeValidation,
				Message: "Set a default card reader in Company Settings → Payments"}
		}
		connector = name
		lower = strings.ToLower(connector)
	}
	provider, err := service.loadConnectorProvider(ctx, session, connector, lower == "qr")
	if err != nil {
		return nil, err
	}
	if provider == nil {
		if lower == "qr" {
			return nil, &Error{Code: CodeUnavailable,
				Message: "A QR payment connector is not installed. Install it from AppExchange."}
		}
		return nil, &Error{Code: CodeUnavailable,
			Message: "Connector " + connector + " is not installed. Install it from AppExchange."}
	}
	return provider, nil
}

func decodeConnectorProvider(apiName string, properties map[string]any) *connectorProvider {
	provider := &connectorProvider{apiName: apiName, operations: map[string]connectorOperationDef{}}
	provider.credentialName, _ = properties["credentialName"].(string)
	provider.providerType, _ = properties["providerType"].(string)
	if raw, ok := properties["operations"]; ok && raw != nil {
		encoded, _ := json.Marshal(raw)
		_ = json.Unmarshal(encoded, &provider.operations)
	}
	return provider
}

func (service *credentialService) loadConnectorProvider(ctx context.Context, session Session, connector string, qr bool) (*connectorProvider, error) {
	if !service.core.postgres() {
		var matches []*connectorProvider
		for key, properties := range service.core.memory.connectorProviders {
			tenant, apiName, found := strings.Cut(key, "/")
			if !found || tenant != session.tenantID {
				continue
			}
			provider := decodeConnectorProvider(apiName, map[string]any(properties))
			if qr {
				if provider.providerType == "QR Payment" {
					matches = append(matches, provider)
				}
				continue
			}
			if strings.EqualFold(apiName, connector) || strings.EqualFold(apiName, connector+"Connector") {
				matches = append(matches, provider)
			}
		}
		if len(matches) == 0 {
			return nil, nil
		}
		sort.Slice(matches, func(i, j int) bool {
			if qr {
				return matches[i].apiName < matches[j].apiName
			}
			return len(matches[i].apiName) < len(matches[j].apiName)
		})
		return matches[0], nil
	}
	var rows []map[string]any
	var err error
	if qr {
		rows, err = service.core.querierFor(ctx).query(ctx, `
SELECT api_name, properties FROM md_system_definitions
WHERE tenant_id = $1 AND kind = 'connector-providers' AND enabled = true
  AND properties->>'providerType' = 'QR Payment' ORDER BY api_name LIMIT 1`,
			session.tenantID)
	} else {
		rows, err = service.core.querierFor(ctx).query(ctx, `
SELECT api_name, properties FROM md_system_definitions
WHERE tenant_id = $1 AND kind = 'connector-providers' AND enabled = true
  AND lower(api_name) = ANY($2::text[])
ORDER BY length(api_name) LIMIT 1`,
			session.tenantID, []string{strings.ToLower(connector), strings.ToLower(connector + "Connector")})
	}
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	properties, _ := rows[0]["properties"].(map[string]any)
	return decodeConnectorProvider(rowString(rows[0], "api_name"), properties), nil
}

// calloutRefusal is what the outside service said when it refused.
type calloutRefusal struct{ reason, code string }

func (refusal *calloutRefusal) Error() string { return refusal.code }

// surelyRefused: after a timeout, a clash or a busy provider the
// payment can still be running, so that is never answered as refused.
func surelyRefused(status int, code string, unsure []string) bool {
	if status < 400 || status >= 500 || status == 408 || status == 409 || status == 425 || status == 429 {
		return false
	}
	for _, item := range unsure {
		if item == code {
			return false
		}
	}
	return true
}

var (
	refusalControlPattern = regexp.MustCompile(`[\x00-\x1f\x7f]+`)
	refusalKeyPattern     = regexp.MustCompile(`(?i)\b(?:sk|rk|pk|whsec)_[A-Za-z0-9_*]+|\bBearer\s+\S+|\b[A-Za-z0-9_-]{40,}\b`)
)

// refusalReason reads the message and code of a provider's error
// reply, as one plain line, copying main refusalReason.
func refusalReason(content []byte) (string, string) {
	var reply any
	if json.Unmarshal(content, &reply) != nil {
		return "", ""
	}
	top, _ := reply.(map[string]any)
	inner, _ := top["error"].(map[string]any)
	list, isList := reply.([]any)
	if !isList {
		list, _ = top["errors"].([]any)
	}
	var first map[string]any
	if len(list) > 0 {
		first, _ = list[0].(map[string]any)
	}
	pick := func(keys ...string) string {
		for _, place := range []map[string]any{inner, first, top} {
			for _, key := range keys {
				if text, ok := place[key].(string); ok && strings.TrimSpace(text) != "" {
					return strings.TrimSpace(text)
				}
			}
		}
		return ""
	}
	reason := pick("message", "detail", "error_description", "title")
	if reason == "" {
		text, _ := top["error"].(string)
		reason = strings.TrimSpace(text)
	}
	reason = refusalKeyPattern.ReplaceAllString(refusalControlPattern.ReplaceAllString(reason, " "), "[key]")
	return truncateRunes(reason, 300), truncateRunes(pick("code", "error_code"), 80)
}

// runConnectorCallout is main runActionCallout. The answer Body is
// the friendly output record (Status, Result, PaymentId, ...),
// never the raw provider body or any secret.
func (service *credentialService) runConnectorCallout(ctx context.Context, session Session, operationRef string, fields map[string]Value, idempotencyKey string) (CalloutResult, error) {
	match := calloutReferencePattern.FindStringSubmatch(operationRef)
	if match == nil {
		return CalloutResult{}, &Error{Code: CodeValidation,
			Message: "CALLOUT needs 'Connector.Operation', for example 'SumUp.StartPayment'"}
	}
	connector, operationName := match[1], match[2]
	if err := service.core.services.Permissions.Require(ctx, session, "HTTPCallout", PermissionExecute); err != nil {
		return CalloutResult{}, err
	}
	provider, err := service.findConnectorProvider(ctx, session, connector)
	if err != nil {
		return CalloutResult{}, err
	}
	label := strings.TrimSuffix(provider.apiName, "Connector")
	operation, ok := provider.operations[operationName]
	if !ok || operation.Path == "" {
		return CalloutResult{}, &Error{Code: CodeUnavailable,
			Message: "Connector " + label + " has no operation " + operationName}
	}
	credential, err := service.loadByName(ctx, session, provider.credentialName)
	if err != nil {
		if strings.Contains(err.Error(), "credential unavailable") ||
			strings.Contains(err.Error(), "Credential unavailable") {
			return CalloutResult{}, &Error{Code: CodeUnavailable,
				Message: "The " + label + " Named Credential is missing or switched off"}
		}
		return CalloutResult{}, err
	}
	// Every card machine, whoever makes it: a clear "no" to a payment or
	// refund is an answer, and a refund is named by its record's Id, so
	// asked again it is never paid out twice.
	cardMachine := provider.providerType == "Card Terminal"
	refusedAnswered, unsure := false, []string(nil)
	if operation.Refused != nil {
		refusedAnswered, unsure = true, operation.Refused.Unsure
	} else if cardMachine && (operationName == "StartPayment" || operationName == "Refund") {
		refusedAnswered = true
	}
	if cardMachine && operationName == "Refund" {
		same, _ := fields["Reference"].(string)
		if !calloutOncePattern.MatchString(same) {
			return CalloutResult{}, &Error{Code: CodeValidation,
				Message: "CALLOUT " + label + "." + operationName + " needs the refund record Id in Reference"}
		}
		idempotencyKey = "r-" + same
	}
	variables, err := calloutVariables(fields, idempotencyKey)
	if err != nil {
		return CalloutResult{}, err
	}
	output := Record{}
	chain := []connectorOperationDef{operation}
	if before, exists := provider.operations[operation.Before]; operation.Before != "" && exists {
		chain = []connectorOperationDef{before, operation}
	}
	status := 0
	for index, step := range chain {
		if index > 0 && step.SkipWhenBlank != "" && calloutText(variables[step.SkipWhenBlank]) == "" {
			break
		}
		required := connectorNeeds(step)
		if required["DeviceId"] {
			current, present := variables["DeviceId"]
			if !present || current == nil || current == "" {
				devices, err := service.namedDevices(ctx, session, []Criterion{
					{Field: "Connector", Value: provider.apiName},
					{Field: "Active", Value: true},
				})
				if err != nil {
					return CalloutResult{}, err
				}
				chosen := chosenDevice(devices)
				deviceID, _ := chosen["DeviceId"].(string)
				if chosen == nil || deviceID == "" {
					return CalloutResult{}, &Error{Code: CodeValidation,
						Message: "Set a default " + label + " device in Setup → Named Devices"}
				}
				variables["DeviceId"] = deviceID
			}
		}
		for blankName := range required {
			if strings.HasPrefix(blankName, "public_") {
				continue
			}
			if _, present := variables[blankName]; !present {
				return CalloutResult{}, &Error{Code: CodeValidation,
					Message: "CALLOUT " + label + "." + operationName + " needs the field " + blankName}
			}
		}
		textVariables := map[string]string{}
		for name, value := range variables {
			textVariables[name] = calloutText(value)
		}
		stepKey := idempotencyKey
		if index < len(chain)-1 {
			stepKey = fmt.Sprintf("%s-%d", idempotencyKey, index)
		}
		result, err := service.callCredentialLoadedWithHeaders(ctx, session, credential,
			step.Method, step.Path, step.Headers, connectorBody(step.Body, variables), step.BodyFormat, textVariables, stepKey, 32768)
		if err != nil {
			var failure *Error
			if !errors.As(err, &failure) {
				return CalloutResult{Status: result.Status}, err
			}
			refusal, isRefusal := failure.Cause.(*calloutRefusal)
			if !isRefusal {
				return CalloutResult{Status: result.Status}, err
			}
			reason := refusal.reason
			if reason == "" {
				reason = failure.Message
			}
			if !refusedAnswered || !surelyRefused(result.Status, refusal.code, unsure) {
				return CalloutResult{Status: result.Status}, &Error{Code: failure.Code, Message: label + ": " + reason}
			}
			for name := range operation.Outputs {
				output[name] = nil
			}
			output["HttpStatus"] = float64(result.Status)
			output["Result"] = "Failed"
			output["Error"] = reason
			if device := variables["DeviceId"]; device != nil && device != "" {
				output["DeviceId"] = device
			}
			return CalloutResult{Status: result.Status, Body: output}, nil
		}
		status = result.Status
		output["HttpStatus"] = float64(result.Status)
		for name, path := range step.Outputs {
			value := readCalloutPath(result.Body, path)
			output[name] = value
			if index < len(chain)-1 {
				if _, present := variables[name]; !present {
					variables[name] = value
				}
			}
		}
	}
	if len(operation.Results) > 0 {
		statusText, _ := output["Status"].(string)
		result := "Pending"
		names := make([]string, 0, len(operation.Results))
		for name := range operation.Results {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			for _, candidate := range operation.Results[name] {
				if strings.EqualFold(candidate, statusText) {
					result = name
				}
			}
		}
		if result == "Pending" {
			for name, list := range operation.FailedWhen {
				value := calloutText(output[name])
				failed := value != "" && len(list) == 0
				for _, candidate := range list {
					failed = failed || strings.EqualFold(candidate, value)
				}
				if failed {
					result = "Failed"
				}
			}
		}
		output["Result"] = result
	}
	if deviceID, present := variables["DeviceId"]; present && deviceID != nil {
		if _, exists := output["DeviceId"]; !exists {
			output["DeviceId"] = deviceID
		}
	}
	return CalloutResult{Status: status, Body: output}, nil
}

// connectorBody keeps numbers as JSON numbers, as main does:
// "amount":"{!AmountMinor}" is sent as "amount":1250.
func connectorBody(template string, variables map[string]Value) string {
	for name, value := range variables {
		if number, ok := value.(float64); ok {
			template = strings.ReplaceAll(template, `"{!`+name+`}"`, formatNumber(number))
		}
	}
	return template
}

// formEncodeBody turns a JSON body into form fields: {"a":{"b":1}}
// is a[b]=1. Used by providers that only read forms (Stripe).
func formEncodeBody(body string) (string, error) {
	decoder := json.NewDecoder(strings.NewReader(body))
	decoder.UseNumber()
	var parsed map[string]any
	if err := decoder.Decode(&parsed); err != nil {
		return "", &Error{Code: CodeValidation, Message: "Invalid callout body"}
	}
	form := url.Values{}
	var add func(name string, value any)
	add = func(name string, value any) {
		switch typed := value.(type) {
		case nil:
		case map[string]any:
			for part, item := range typed {
				if name != "" {
					part = name + "[" + part + "]"
				}
				add(part, item)
			}
		case []any:
			for index, item := range typed {
				add(fmt.Sprintf("%s[%d]", name, index), item)
			}
		default:
			form.Set(name, fmt.Sprint(typed))
		}
	}
	add("", parsed)
	return form.Encode(), nil
}

// calloutText renders one scalar as main String(value ?? ”).
func calloutText(value Value) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		if typed {
			return "true"
		}
		return "false"
	case float64:
		return formatNumber(typed)
	default:
		return fmt.Sprint(typed)
	}
}
