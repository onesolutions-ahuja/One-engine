package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/text/unicode/norm"
)

// What a save does besides storing the typed values, as the main server's
// record engine does it (record-engine.ts prepare / insertPrepared /
// update): automatic numbers, owner and record type, files, addresses and
// places, encrypted text, dependent picklists, required lookup filters,
// duplicate rules and a Staff Member's PIN.

// --- values ---

// roundDecimal rounds the number as it is written (1.005 -> 1.01), not as
// it is held in binary (NumberField.ts).
func roundDecimal(value float64, scale int) (string, float64, *big.Int) {
	digits := strconv.FormatFloat(math.Abs(value), 'e', -1, 64)
	mantissa, exponentText, _ := strings.Cut(digits, "e")
	exponent, _ := strconv.Atoi(exponentText)
	whole, fraction, _ := strings.Cut(mantissa, ".")
	units, _ := new(big.Int).SetString(whole+fraction, 10)
	shift := exponent - len(fraction) + scale
	if shift >= 0 {
		units.Mul(units, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(shift)), nil))
	} else {
		divisor := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(-shift)), nil)
		remainder := new(big.Int)
		units.QuoRem(units, divisor, remainder)
		if remainder.Lsh(remainder, 1).Cmp(divisor) >= 0 {
			units.Add(units, big.NewInt(1))
		}
	}
	text := units.String()
	if scale > 0 {
		if len(text) <= scale {
			text = strings.Repeat("0", scale+1-len(text)) + text
		}
		text = text[:len(text)-scale] + "." + text[len(text)-scale:]
	}
	if value < 0 && units.Sign() != 0 {
		text = "-" + text
	}
	rounded, _ := strconv.ParseFloat(text, 64)
	return text, rounded, units
}

// normalizeNumber is normalizeNumberField (NumberField.ts).
func normalizeNumber(rule *fieldRule, number float64) (float64, error) {
	if rule.precision == nil {
		return number, nil
	}
	_, rounded, units := roundDecimal(number, rule.scaleDigits())
	if units.Cmp(new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(*rule.precision)), nil)) >= 0 {
		return 0, validationError("Number exceeds field precision or scale: "+rule.api, rule.api)
	}
	return rounded, nil
}

func (rule *fieldRule) scaleDigits() int {
	if rule.scale == nil {
		return 0
	}
	return *rule.scale
}

// storedText is a saved value as the database keeps it in text, for number
// series, filters and duplicate rules.
func storedText(rule *fieldRule, value Value) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		return strconv.FormatBool(typed)
	case float64:
		if rule != nil && rule.precision != nil {
			text, _, _ := roundDecimal(typed, rule.scaleDigits())
			return text
		}
		return formatNumber(typed)
	}
	return toText(value)
}

func normalizePlace(rule *fieldRule, value Value) (Value, error) {
	invalid := validationError("Invalid geolocation field: "+rule.api, rule.api)
	place, ok := valueMap(value)
	if !ok {
		return nil, invalid
	}
	side := func(name string, limit float64) (*float64, bool) {
		given, supplied := place[name]
		if !supplied {
			return nil, false
		}
		if given == nil {
			return nil, true
		}
		number, isNumber := numericValue(given)
		if !isNumber || math.IsNaN(number) || number < -limit || number > limit {
			return nil, false
		}
		return &number, true
	}
	latitude, latitudeOK := side("latitude", 90)
	longitude, longitudeOK := side("longitude", 180)
	if !latitudeOK || !longitudeOK || rule.required && (latitude == nil || longitude == nil) {
		return nil, invalid
	}
	if latitude == nil && longitude == nil {
		return nil, nil
	}
	return []*float64{latitude, longitude}, nil
}

var addressParts = []struct {
	name  string
	limit int
}{{"street", 255}, {"city", 40}, {"state", 80}, {"postalCode", 20}, {"country", 80}}

func normalizeAddress(rule *fieldRule, value Value) (Value, error) {
	address, ok := valueMap(value)
	if !ok {
		return nil, validationError("Invalid address field: "+rule.api, rule.api)
	}
	stored, known, any := make([]*string, len(addressParts)), map[string]bool{}, false
	for index, part := range addressParts {
		known[part.name] = true
		given := address[part.name]
		if given == nil {
			continue
		}
		text, isText := given.(string)
		if !isText || utf16Length(text) > part.limit {
			return nil, validationError("Invalid address component: "+part.name, rule.api)
		}
		if text = strings.TrimSpace(text); text != "" {
			stored[index], any = &text, true
		}
	}
	for name := range address {
		if !known[name] {
			return nil, validationError("Invalid address component", rule.api)
		}
	}
	if rule.required && !any {
		return nil, validationError("Required address field is empty: "+rule.api, rule.api)
	}
	if !any {
		return nil, nil
	}
	return stored, nil
}

func valueMap(value Value) (map[string]any, bool) {
	switch typed := value.(type) {
	case map[string]any:
		return typed, typed != nil
	case Record:
		return typed, typed != nil
	}
	return nil, false
}

// compoundValue is a stored place or address as a record shows it.
func compoundValue(dataType string, value any) (Value, bool) {
	var parts []any
	switch typed := value.(type) {
	case []any:
		parts = typed
	case []string:
		for _, item := range typed {
			parts = append(parts, item)
		}
	case []float64:
		for _, item := range typed {
			parts = append(parts, item)
		}
	default:
		return value, false
	}
	at := func(index int) any {
		if index < len(parts) {
			return parts[index]
		}
		return nil
	}
	switch dataType {
	case "geolocation":
		if at(0) == nil && at(1) == nil {
			return nil, true
		}
		return map[string]any{"latitude": at(0), "longitude": at(1)}, true
	case "address":
		record, blank := map[string]any{}, true
		for index, part := range addressParts {
			record[part.name] = at(index)
			blank = blank && at(index) == nil
		}
		if blank {
			return nil, true
		}
		return record, true
	}
	return value, false
}

var assetPattern = regexp.MustCompile(`(?i)^asset:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$`)

// checkAsset: an Image or File field names a file of this company.
func (core *engineCore) checkAsset(ctx context.Context, session Session, rule *fieldRule, value string) error {
	kind, extra := "File", ", 'application/pdf'"
	if rule.dataType == "image" {
		kind, extra = "Image", ""
	}
	match := assetPattern.FindStringSubmatch(value)
	if match == nil {
		return validationError(kind+" field requires a tenant media asset: "+rule.api, rule.api)
	}
	if err := core.services.Permissions.Require(ctx, session, "Files", PermissionRead); err != nil {
		return err
	}
	rows, err := core.querierFor(ctx).query(ctx, `SELECT 1 AS found FROM md_tenant_media_assets WHERE tenant_id = $1 AND id = $2
  AND content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp'`+extra+`)`, session.tenantID, match[1])
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return validationError("Media asset is unavailable in this tenant: "+rule.api, rule.api)
	}
	return nil
}

// --- encrypted text (EncryptedTextField.ts) ---

const maskedValue = "********"

func (core *engineCore) encryptField(session Session, object, field, value string) (string, error) {
	payload, err := json.Marshal(map[string]string{"tenantId": session.tenantID, "objectApi": object, "fieldApi": field, "value": value})
	if err != nil {
		return "", err
	}
	blob, keyID, err := core.encryptCredentialValue(string(payload))
	if err != nil {
		return "", err
	}
	return "mdenc1." + keyID + "." + base64.StdEncoding.EncodeToString(blob), nil
}

func (core *engineCore) decryptField(session Session, object, field, envelope string) (string, error) {
	parts := strings.Split(envelope, ".")
	if len(parts) != 3 || parts[0] != "mdenc1" {
		return "", &Error{Code: CodeUnavailable, Message: "Encrypted field value has an invalid envelope"}
	}
	blob, err := base64.StdEncoding.DecodeString(parts[2])
	if err != nil {
		return "", &Error{Code: CodeUnavailable, Message: "Encrypted field value is malformed"}
	}
	plain, err := core.decryptCredentialValue(blob, parts[1])
	var payload struct{ TenantID, ObjectAPI, FieldAPI, Value string }
	if err != nil || json.Unmarshal([]byte(plain), &payload) != nil {
		return "", &Error{Code: CodeUnavailable, Message: "Encrypted field value cannot be decrypted"}
	}
	if payload.TenantID != session.tenantID || payload.ObjectAPI != object || payload.FieldAPI != field {
		return "", &Error{Code: CodeUnavailable, Message: "Encrypted field context does not match its metadata"}
	}
	return payload.Value, nil
}

// showEncrypted masks encrypted text, or shows it to who may see it (and
// writes down that they did).
func (core *engineCore) showEncrypted(ctx context.Context, session Session, object string, rules *objectRules, records ...Record) error {
	if rules == nil || !core.postgres() {
		return nil
	}
	reveal, asked := false, false
	for _, api := range rules.order {
		if rules.fields[api].dataType != "encryptedtext" {
			continue
		}
		for _, record := range records {
			stored, ok := record[api].(string)
			if !ok || !strings.HasPrefix(stored, "mdenc1.") {
				continue
			}
			if !asked {
				var err error
				if reveal, err = core.services.Permissions.Allowed(ctx, session, "ViewEncryptedData", PermissionRead); err != nil {
					return err
				}
				asked = true
			}
			if !reveal {
				record[api] = maskedValue
				continue
			}
			plain, err := core.decryptField(session, object, api, stored)
			if err != nil {
				return err
			}
			if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_encrypted_field_access_audit (tenant_id, record_id, object_api, field_api, accessed_by)
VALUES ($1, $2, $3, $4, $5)`, session.tenantID, record["Id"], object, api, session.userID); err != nil {
				return err
			}
			record[api] = plain
		}
	}
	return nil
}

// --- owner and record type ---

type savedOwner struct {
	id    string
	queue bool
}

func (core *engineCore) checkOwner(ctx context.Context, session Session, object string, value Value, action PermissionAction) (*savedOwner, error) {
	owner, ok := value.(string)
	if !ok || !uuidPattern.MatchString(owner) {
		return nil, validationError("Invalid record owner", "OwnerId")
	}
	if err := core.services.Permissions.Require(ctx, session, object+".OwnerId", action); err != nil {
		return nil, err
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT id, false AS queue FROM md_users WHERE tenant_id = $1 AND id = $2 AND enabled = true
UNION ALL SELECT queue_id, true FROM md_queue_objects WHERE tenant_id = $1 AND queue_id = $2 AND object_api = $3`,
		session.tenantID, owner, object)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, &Error{Code: CodeNotFound, Message: "Record owner not found"}
	}
	return &savedOwner{id: owner, queue: rowBool(rows[0], "queue")}, nil
}

func (core *engineCore) checkRecordType(ctx context.Context, session Session, object string, value Value) error {
	recordType, ok := value.(string)
	if ok && utf16Length(recordType) <= 128 {
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_object_record_types
WHERE tenant_id = $1 AND object_api = $2 AND record_type_id = $3 AND active = true`, session.tenantID, object, recordType)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			return core.services.Permissions.Require(ctx, session, "RecordType:"+object+"."+recordType, PermissionRead)
		}
	}
	return validationError("Invalid record type", "RecordTypeId")
}

// checkSystemFields: who owns the record and what type it is. System fields
// a page sent back with the record (its Id, its dates) are refused as unknown.
func (core *engineCore) checkSystemFields(ctx context.Context, session Session, object string, values map[string]Value, action PermissionAction) (*savedOwner, error) {
	var owner *savedOwner
	if value, supplied := values["OwnerId"]; supplied {
		var err error
		if owner, err = core.checkOwner(ctx, session, object, value, action); err != nil {
			return nil, err
		}
	}
	if value, supplied := values["RecordTypeId"]; supplied {
		if err := core.checkRecordType(ctx, session, object, value); err != nil {
			return nil, err
		}
	}
	return owner, nil
}

// --- automatic numbers (AutoNumberField.ts, AutoNumberScope.ts) ---

var (
	numberToken = regexp.MustCompile(`\{(0+)\}`)
	fieldToken  = regexp.MustCompile(`\{([A-Za-z][A-Za-z0-9_]{0,79})\}`)
	// {Lookup.Field}: a field of the linked record (autoNumberLinkTokens in main).
	linkToken = regexp.MustCompile(`\{([A-Za-z][A-Za-z0-9_]{0,79})\.([A-Za-z][A-Za-z0-9_]{0,79})\}`)
)

func formatAutoNumber(format string, sequence int64, year int) (string, error) {
	counted := numberToken.MatchString(format)
	if !counted && !strings.Contains(format, "{YYYY}") {
		return "", validationError("Invalid auto-number format", "")
	}
	text := numberToken.ReplaceAllStringFunc(format, func(token string) string {
		return fmt.Sprintf("%0*d", len(token)-2, sequence)
	})
	text = strings.ReplaceAll(text, "{YYYY}", strconv.Itoa(year))
	if !counted {
		text += "-" + strconv.FormatInt(sequence, 10)
	}
	return text, nil
}

// giveNumbers fills every Auto Number field of a new record. One counter per
// field, or per value of the fields it is numbered separately for; each is a
// single statement, so tills saving at once never get the same number.
func (core *engineCore) giveNumbers(ctx context.Context, session Session, object string, rules *objectRules, values map[string]Value) error {
	for _, api := range rules.order {
		rule := rules.fields[api]
		if rule.dataType != "autonumber" {
			continue
		}
		if _, supplied := values[api]; supplied {
			continue
		}
		text := func(name string) string { return storedText(rules.fields[name], values[name]) }
		format := rule.autoNumberFormat
		if format == "" {
			format = "{000000}"
		}
		var linkErr error
		format = linkToken.ReplaceAllStringFunc(format, func(token string) string {
			parts := linkToken.FindStringSubmatch(token)
			id := text(parts[1])
			if !uuidText.MatchString(id) {
				return ""
			}
			rows, err := core.querierFor(ctx).query(ctx, `SELECT md_record_field($1, $2::uuid, $3) AS value`, session.tenantID, id, parts[2])
			if err != nil {
				linkErr = err
				return ""
			}
			if len(rows) == 0 {
				return ""
			}
			return strings.NewReplacer("{", "", "}", "").Replace(rowString(rows[0], "value"))
		})
		if linkErr != nil {
			return linkErr
		}
		format = fieldToken.ReplaceAllStringFunc(format, func(token string) string {
			if token == "{YYYY}" {
				return token
			}
			return strings.NewReplacer("{", "", "}", "").Replace(text(token[1 : len(token)-1]))
		})
		var series []string
		for _, part := range strings.Split(rule.autoNumberScope, ",") {
			if part = strings.TrimSpace(part); part != "" && len(series) < 2 {
				value := text(part)
				if value == "" {
					value = "∅"
				}
				series = append(series, value)
			}
		}
		var rows []map[string]any
		var err error
		if len(series) > 0 {
			key := []rune(strings.Join(series, "|"))
			rows, err = core.querierFor(ctx).query(ctx, `
INSERT INTO md_auto_number_scoped_counters (tenant_id, object_api, field_api, scope_value, next_value) VALUES ($1, $2, $3, $4, 2)
ON CONFLICT (tenant_id, object_api, field_api, scope_value)
DO UPDATE SET next_value = md_auto_number_scoped_counters.next_value + 1
RETURNING next_value - 1 AS sequence`, session.tenantID, object, api, string(key[:min(len(key), 255)]))
		} else {
			rows, err = core.querierFor(ctx).query(ctx, `
INSERT INTO md_auto_number_counters (tenant_id, object_api, field_api, next_value) VALUES ($1, $2, $3, 2)
ON CONFLICT (tenant_id, object_api, field_api)
DO UPDATE SET next_value = md_auto_number_counters.next_value + 1
RETURNING next_value - 1 AS sequence`, session.tenantID, object, api)
		}
		if err != nil {
			return err
		}
		if len(rows) == 0 || rowInt(rows[0], "sequence") < 1 {
			return &Error{Code: CodeUnavailable, Message: "Unable to allocate auto-number value"}
		}
		if values[api], err = formatAutoNumber(format, rowInt(rows[0], "sequence"), time.Now().UTC().Year()); err != nil {
			return err
		}
	}
	return nil
}

// --- picklists that depend on another field or on the record type ---

func (core *engineCore) checkPicklistRules(ctx context.Context, session Session, object string, rules *objectRules, values map[string]Value, prior Record, creating bool) error {
	database := core.querierFor(ctx)
	current := func(name string) Value {
		if value, supplied := values[name]; supplied {
			return value
		}
		return prior[name]
	}
	for _, api := range rules.order {
		controller := rules.fields[api].controllerField
		if controller == "" {
			continue
		}
		_, own := values[api]
		_, its := values[controller]
		if !own && !its || current(api) == nil {
			continue
		}
		invalid := validationError("Invalid dependent picklist value: "+api, api)
		value, isText := current(api).(string)
		by := current(controller)
		if flag, isFlag := by.(bool); isFlag {
			by = strconv.FormatBool(flag)
		}
		controlled, controllerText := by.(string)
		if !isText || !controllerText {
			return invalid
		}
		rows, err := database.query(ctx, `
SELECT 1 AS found FROM md_field_dependency_values
WHERE tenant_id = $1 AND object_api = $2 AND field_api = $3 AND controller_value = $4 AND picklist_value = $5`,
			session.tenantID, object, api, controlled, value)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return invalid
		}
	}
	recordType, switched := toText(prior["RecordTypeId"]), false
	if chosen, supplied := values["RecordTypeId"]; supplied {
		recordType, switched = toText(chosen), !creating
	} else if creating {
		rows, err := database.query(ctx, `
SELECT record_type_id FROM md_object_record_types
WHERE tenant_id = $1 AND object_api = $2 AND active = true AND is_default = true ORDER BY sort_order LIMIT 1`, session.tenantID, object)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			recordType = rowString(rows[0], "record_type_id")
		}
	}
	if recordType == "" {
		return nil
	}
	var limits map[string]map[string]bool
	for _, api := range rules.order {
		kind := rules.fields[api].dataType
		value, supplied := values[api]
		if kind != "picklist" && kind != "multipicklist" || !supplied && !switched {
			continue
		}
		if !supplied {
			value = prior[api]
		}
		selected, _ := value.(string)
		if selected == "" {
			continue
		}
		if limits == nil {
			limits = map[string]map[string]bool{}
			rows, err := database.query(ctx, `
SELECT field_api, field_value FROM md_object_record_type_values
WHERE tenant_id = $1 AND object_api = $2 AND record_type_id = $3`, session.tenantID, object, recordType)
			if err != nil {
				return err
			}
			for _, row := range rows {
				field := rowString(row, "field_api")
				if limits[field] == nil {
					limits[field] = map[string]bool{}
				}
				limits[field][rowString(row, "field_value")] = true
			}
		}
		options := []string{selected}
		if kind == "multipicklist" {
			options = strings.Split(selected, ";")
		}
		for _, option := range options {
			if limits[api] != nil && !limits[api][option] {
				return validationError("Invalid record-type picklist value: "+api, api)
			}
		}
	}
	return nil
}

// --- required lookup filters (enforceRequiredLookupFilters) ---

func (core *engineCore) checkLookupFilters(ctx context.Context, session Session, object string, rules *objectRules, values map[string]Value, prior Record) error {
	filters, err := core.querierFor(ctx).query(ctx, `
SELECT l.field_api, f.related_object, l.related_field_api, l.operator, l.value_text, l.value_field_api, COALESCE(g.logic, 'All') AS logic
FROM md_object_lookup_filters l
JOIN md_field_definitions f ON f.tenant_id = l.tenant_id AND f.object_api = l.object_api AND f.api_name = l.field_api
LEFT JOIN md_object_lookup_filter_logic g ON g.tenant_id = l.tenant_id AND g.object_api = l.object_api AND g.field_api = l.field_api
WHERE l.tenant_id = $1 AND l.object_api = $2 AND l.required = true AND f.data_type = 'reference' AND f.deleted_at IS NULL
ORDER BY l.field_api, l.sort_order`, session.tenantID, object)
	if err != nil {
		return err
	}
	current := func(name string) string {
		value, supplied := values[name]
		if !supplied {
			value = prior[name]
		}
		return storedText(rules.fields[name], value)
	}
	targets := map[string]Record{}
	for start := 0; start < len(filters); {
		field, end := rowString(filters[start], "field_api"), start
		for end < len(filters) && rowString(filters[end], "field_api") == field {
			end++
		}
		group := filters[start:end]
		start = end
		target := current(field)
		if target == "" {
			continue
		}
		invalid := validationError("Invalid required lookup filter: "+field, field)
		matched := 0
		for _, filter := range group {
			related := rowString(filter, "related_object")
			record, read := targets[related+"/"+target]
			if !read {
				if record, err = core.rawRecord(ctx, session, related, target); err != nil {
					return err
				}
				targets[related+"/"+target] = record
			}
			if record == nil {
				return invalid
			}
			relatedRules, err := core.loadObjectRules(ctx, session, related, false)
			if err != nil {
				return err
			}
			name := rowString(filter, "related_field_api")
			var rule *fieldRule
			if relatedRules != nil {
				rule = relatedRules.fields[name]
			}
			expected := rowString(filter, "value_text")
			if from := rowString(filter, "value_field_api"); from != "" {
				expected = current(from)
			}
			if lookupFilterMatches(storedText(rule, record[name]), expected, rowString(filter, "operator")) {
				matched++
			}
		}
		if rowString(group[0], "logic") == "Any" && matched == 0 || rowString(group[0], "logic") != "Any" && matched < len(group) {
			return invalid
		}
	}
	return nil
}

func lookupFilterMatches(actual, expected, operator string) bool {
	switch operator {
	case "Is Null":
		return actual == ""
	case "Is Not Null":
		return actual != ""
	case "Equals":
		return actual == expected
	case "Not Equal To":
		return actual != expected
	case "Contains":
		return strings.Contains(strings.ToLower(actual), strings.ToLower(expected))
	case "Starts With":
		return strings.HasPrefix(strings.ToLower(actual), strings.ToLower(expected))
	}
	left, leftErr := strconv.ParseFloat(strings.TrimSpace(actual), 64)
	right, rightErr := strconv.ParseFloat(strings.TrimSpace(expected), 64)
	order := strings.Compare(actual, expected)
	if leftErr == nil && rightErr == nil {
		order = 0
		if left > right {
			order = 1
		} else if left < right {
			order = -1
		}
	}
	return operator == "Greater Than" && order > 0 || operator != "Greater Than" && order < 0
}

// --- duplicate rules (MatchingRuleEngine.ts) ---

type duplicateMatch struct{ rule, recordID, object string }

var notLetterOrDigit = regexp.MustCompile(`[^\p{L}\p{N}]`)

// findDuplicates checks the object's matching rules: a Block rule refuses the
// save, an Alert rule's matches are kept with the record. nil = no rules.
func (core *engineCore) findDuplicates(ctx context.Context, session Session, object, recordID string, values Record) ([]duplicateMatch, error) {
	database := core.querierFor(ctx)
	rules, err := database.query(ctx, `
SELECT api_name, match_mode, action, target_object_api FROM md_matching_rules
WHERE tenant_id = $1 AND object_api = $2 AND active = true ORDER BY api_name`, session.tenantID, object)
	if err != nil || len(rules) == 0 {
		return nil, err
	}
	fields, err := database.query(ctx, `
SELECT rule_api, field_api, target_field_api, case_sensitive, match_type, max_distance FROM md_matching_rule_fields
WHERE tenant_id = $1 AND object_api = $2 ORDER BY rule_api, field_api`, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	matches := []duplicateMatch{}
	permissions := core.services.Permissions
	for _, rule := range rules {
		name, all := rowString(rule, "api_name"), rowString(rule, "match_mode") == "All"
		target := rowString(rule, "target_object_api")
		if target == "" {
			target = object
		}
		other := target != object
		if other {
			if err := permissions.Require(ctx, session, target, PermissionRead); err != nil {
				return nil, err
			}
		}
		native, err := core.nativeMetadata(ctx, session.tenantID, target)
		if err != nil {
			return nil, err
		}
		builder := &sqlBuilder{}
		tenant, objectParam := builder.bind(session.tenantID), builder.bind(target)
		var clauses []string
		for _, field := range fields {
			if rowString(field, "rule_api") != name {
				continue
			}
			own, kind := rowString(field, "field_api"), rowString(field, "match_type")
			text, _ := values[own].(string)
			text = strings.TrimSpace(text)
			loose := kind == "Normalized" || kind == "Fuzzy"
			usable := text != ""
			if usable && loose {
				text = notLetterOrDigit.ReplaceAllString(strings.ToLower(norm.NFC.String(text)), "")
				length := utf16Length(text)
				usable = length >= 3 && (kind != "Fuzzy" || length >= 4 && length <= 64)
			}
			if !usable {
				if all {
					clauses = nil
					break
				}
				continue
			}
			if err := permissions.Require(ctx, session, object+"."+own, PermissionRead); err != nil {
				return nil, err
			}
			matched := own
			if other {
				matched = rowString(field, "target_field_api")
				if err := permissions.Require(ctx, session, target+"."+matched, PermissionRead); err != nil {
					return nil, err
				}
			}
			column, known := native.textExpression(matched)
			if !known {
				return nil, &Error{Code: CodeUnavailable, Message: "Native field metadata unavailable: " + matched}
			}
			value := builder.bind(text)
			comparison := "lower(" + column + ") = lower(" + value + ")"
			switch {
			case kind == "Fuzzy":
				distance := "1"
				if rowInt(field, "max_distance") == 2 {
					distance = "2"
				}
				comparison = "md_fuzzy_unicode_match(" + column + ", " + value + ", " + distance + ")"
			case loose:
				comparison = "regexp_replace(lower(normalize(" + column + ", NFC)), '[^[:alnum:]]', '', 'g') = " + value
			case rowBool(field, "case_sensitive"):
				comparison = column + " = " + value
			}
			clauses = append(clauses, "("+column+" IS NOT NULL AND "+comparison+")")
		}
		if len(clauses) == 0 {
			continue
		}
		joiner := " OR "
		if all {
			joiner = " AND "
		}
		except := "true"
		if !other && recordID != "" {
			except = "r.id <> " + builder.bind(recordID)
		}
		rows, err := database.query(ctx, fmt.Sprintf(`
SELECT r.id FROM md_records r JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.is_deleted = false AND nr.is_deleted = false AND %s
  AND (%s) AND md_record_access(%s, %s, r.id, 'read') ORDER BY r.id LIMIT 20`,
			native.tableName, tenant, objectParam, except, strings.Join(clauses, joiner), tenant, builder.bind(session.userID)), builder.args...)
		if err != nil {
			return nil, err
		}
		if len(rows) > 0 && rowString(rule, "action") == "Block" {
			return nil, &Error{Code: CodeConflict, Message: "Potential duplicate record matches rule: " + name}
		}
		for _, row := range rows {
			match := duplicateMatch{rule: name, recordID: rowString(row, "id")}
			if other {
				match.object = target
			}
			matches = append(matches, match)
		}
	}
	return matches, nil
}

func (core *engineCore) keepDuplicates(ctx context.Context, session Session, object, recordID string, matches []duplicateMatch) error {
	if matches == nil {
		return nil
	}
	database := core.querierFor(ctx)
	for _, table := range []string{"md_duplicate_record_sets", "md_cross_object_duplicate_sets"} {
		if _, err := database.exec(ctx, "DELETE FROM "+table+" WHERE tenant_id = $1 AND object_api = $2 AND record_id = $3",
			session.tenantID, object, recordID); err != nil {
			return err
		}
	}
	for _, match := range matches {
		var err error
		if match.object != "" {
			_, err = database.exec(ctx, `
INSERT INTO md_cross_object_duplicate_sets (tenant_id, object_api, rule_api, record_id, matched_object_api, matched_record_id)
VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, session.tenantID, object, match.rule, recordID, match.object, match.recordID)
		} else {
			_, err = database.exec(ctx, `
INSERT INTO md_duplicate_record_sets (tenant_id, object_api, rule_api, record_id, matched_record_id)
VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, session.tenantID, object, match.rule, recordID, match.recordID)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// --- one save at a time where it matters ---

// lockObject is the main server's own lock: an object with rules against
// duplicates saves one at a time; the others only wait for a change of their
// fields.
func (core *engineCore) lockObject(ctx context.Context, session Session, object string) error {
	if !core.postgres() {
		return nil
	}
	_, err := core.querierFor(ctx).exec(ctx, `SELECT md_lock_object_for_write($1, $2, $3)`,
		session.tenantID+":"+object, session.tenantID, object)
	return err
}

// --- a Staff Member's PIN ---

// takeStaffPIN: the PIN never stays on the record. It is kept as a hash and
// the record only says that there is one. PinSet unticked without a new PIN is
// the reset (clear): the old PIN stops working, the till asks for a new one.
func takeStaffPIN(object string, values map[string]Value) (rest map[string]Value, pin string, clear bool) {
	if object != staffMember {
		return values, "", false
	}
	rest = values
	if given, supplied := values["Pin"]; supplied {
		rest = cloneRecord(values)
		delete(rest, "Pin")
		if pin = strings.TrimSpace(toText(given)); pin != "" {
			rest["PinSet"] = true
			return rest, pin, false
		}
	}
	set, supplied := rest["PinSet"]
	return rest, "", supplied && (set == false || set == "false")
}

// clearStaffPIN: they make a new PIN at their next sign-in.
func (core *engineCore) clearStaffPIN(ctx context.Context, session Session, staffID string) error {
	rows, err := core.querierFor(ctx).query(ctx, `DELETE FROM md_staff_pins WHERE tenant_id = $1 AND staff_member_id = $2 RETURNING pin_hash`, session.tenantID, staffID)
	if err != nil || len(rows) == 0 || core.till == nil {
		return err
	}
	return core.till.tellPIN(ctx, core.querierFor(ctx), session, staffID, "", rowString(rows[0], "pin_hash"), false)
}

func (core *engineCore) setStaffPIN(ctx context.Context, session Session, staffID, pin string) error {
	return core.keepStaffPIN(ctx, session, staffID, pin, false)
}

// own: changed by the person, with the PIN they had.
func (core *engineCore) keepStaffPIN(ctx context.Context, session Session, staffID, pin string, own bool) error {
	if !pinPattern.MatchString(pin) {
		return uiInvalid("PIN must contain 4 to 8 digits")
	}
	hash, err := hashPIN(pin)
	if err != nil {
		return err
	}
	before := ""
	if core.till != nil {
		rows, err := core.querierFor(ctx).query(ctx, `SELECT pin_hash FROM md_staff_pins WHERE tenant_id = $1 AND staff_member_id = $2 FOR UPDATE`, session.tenantID, staffID)
		if err != nil {
			return err
		}
		if len(rows) > 0 {
			before = rowString(rows[0], "pin_hash")
		}
	}
	_, err = core.querierFor(ctx).exec(ctx, `
INSERT INTO md_staff_pins (tenant_id, staff_member_id, pin_hash, failures, locked_until) VALUES ($1, $2, $3, 0, NULL)
ON CONFLICT (tenant_id, staff_member_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, failures = 0, locked_until = NULL`,
		session.tenantID, staffID, hash)
	if err == nil && core.till != nil {
		err = core.till.tellPIN(ctx, core.querierFor(ctx), session, staffID, hash, before, own)
	}
	return err
}

// guardStaffPIN: a PIN is set, changed and reset by an Admin of the till or a
// platform user who may Manage Users; the shop's first Admin makes their own.
// One at a time in a company: of two people making that first PIN at once, one
// is first. One's own PIN is changed with CHANGEPIN.
func (core *engineCore) guardStaffPIN(ctx context.Context, session Session, staffID string) error {
	if !core.postgres() {
		return nil
	}
	if _, err := core.querierFor(ctx).exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, session.tenantID+":staff-pins"); err != nil {
		return err
	}
	return core.requireStaffChange(ctx, session, "pin", staffID, "")
}

// needStaffPIN: a new person at work needs a PIN by the end of the action that
// adds them (the PIN may be its next step).
func (core *engineCore) needStaffPIN(ctx context.Context, session Session, staffID string) error {
	return beforeCommit(core.querierFor(ctx), func(ctx context.Context, tx querier) error {
		rows, err := tx.query(ctx, `
SELECT 1 AS found FROM md_records r WHERE r.tenant_id = $1 AND r.id = $2 AND NOT r.is_deleted
  AND COALESCE(md_record_field($1, r.id, 'Active'), 'true') <> 'false'
  AND NOT EXISTS (SELECT 1 FROM md_staff_pins p WHERE p.tenant_id = $1 AND p.staff_member_id = r.id)`, session.tenantID, staffID)
		if err == nil && len(rows) > 0 {
			err = uiInvalid("New staff need a PIN: enter one (4 to 8 digits), or save them as not active")
		}
		return err
	})
}

// --- pictures inside rich text ---

var inlineFile = regexp.MustCompile(`(?i)/api/files/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/content`)

// dropUnusedFiles removes pictures no longer in the record's rich text.
func (core *engineCore) dropUnusedFiles(ctx context.Context, session Session, object, recordID string, rules *objectRules, values map[string]Value) error {
	for api, value := range values {
		if rule := rules.fields[api]; rule == nil || rule.dataType != "richtext" {
			continue
		}
		used := []string{}
		for _, match := range inlineFile.FindAllStringSubmatch(toText(value), -1) {
			used = append(used, match[1])
		}
		if _, err := core.querierFor(ctx).exec(ctx, `
DELETE FROM md_record_files WHERE tenant_id = $1 AND object_api = $2 AND record_id = $3 AND field_api = $4 AND NOT (id = ANY($5::uuid[]))`,
			session.tenantID, object, recordID, api, used); err != nil {
			return err
		}
	}
	return nil
}
