package engine

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// allowPermissions grants everything except named resources, so
// field-rule tests do not depend on package roles.
type allowPermissions struct {
	deny map[string]bool
}

func (stub allowPermissions) Allowed(ctx context.Context, session Session, resource string, action PermissionAction) (bool, error) {
	return !(action == PermissionRead && stub.deny[resource]), nil
}

func (stub allowPermissions) AllowedMany(ctx context.Context, session Session, checks []PermissionCheck) (map[PermissionCheck]bool, error) {
	answers := map[PermissionCheck]bool{}
	for _, check := range checks {
		answers[check] = !(check.Action == PermissionRead && stub.deny[check.Resource])
	}
	return answers, nil
}

func (stub allowPermissions) Require(ctx context.Context, session Session, resource string, action PermissionAction) error {
	if stub.deny[resource] {
		return ErrPermissionDenied
	}
	return nil
}

func (stub allowPermissions) RequireRecord(ctx context.Context, session Session, object string, recordID string, action PermissionAction) error {
	return nil
}

func (stub allowPermissions) VerifyPIN(ctx context.Context, session Session, userID string, pin string) (bool, error) {
	return false, nil
}

func (stub allowPermissions) VerifyPersonPIN(ctx context.Context, session Session, pin string, roleOrPermission string) (bool, error) {
	return false, nil
}

func textPointer(text string) *string { return &text }

// fieldRulesCore builds a memory-mode core whose package schema
// carries Product field definitions and validation rules.
func fieldRulesCore(t *testing.T, deny map[string]bool) (*engineCore, Session) {
	t.Helper()
	loader := newPackageLoader(t.TempDir())
	pkg := &tenantPackage{
		app: App{TenantID: "tnt_1", AppID: "app_1", AppAPI: "TILL", Version: 1},
		data: dataPackage{Schema: packageSchema{Objects: map[string]schemaObject{
			"Product": {
				Fields: []string{"Name", "Price", "Tax", "Total", "Status", "Code", "DoublePrice", "Label"},
				FieldDefinitions: []schemaFieldDefinition{
					{APIName: "Name", Label: "Product Name", DataType: "text", Required: true, DefaultValue: textPointer("Item")},
					{APIName: "Price", Label: "Price", DataType: "currency", Required: true, DefaultValue: textPointer("9.99")},
					{APIName: "Tax", DataType: "currency", DefaultValue: textPointer("1"),
						DefaultFormula: "$Record.Price * 0.2"},
					{APIName: "Total", DataType: "currency", DefaultFormula: "Price + Tax"},
					{APIName: "Status", DataType: "picklist", PicklistValues: []string{"Active", "Draft"}},
					{APIName: "Tags", DataType: "multipicklist", PicklistValues: []string{"Hot", "New"}},
					{APIName: "Code", DataType: "text"},
					{APIName: "DoublePrice", DataType: "formula", FormulaExpression: "$Record.Price * 2", FormulaReturnType: "currency"},
					{APIName: "QuadPrice", DataType: "formula", FormulaExpression: "DoublePrice * 2", FormulaReturnType: "number"},
					{APIName: "Label", DataType: "formula", FormulaExpression: "Name & ' @ ' & TEXT(Price)", FormulaReturnType: "text"},
					{APIName: "OnSale", DataType: "formula", FormulaExpression: "Price < 5", FormulaReturnType: "checkbox"},
				},
				ValidationRules: []schemaValidationRule{
					{APIName: "PriceTooHigh", Expression: "$Record.Price > 1000",
						ErrorMessage: "Price is too high", ErrorField: "Price", SortOrder: 2},
					{APIName: "CodeRequiredForDraft", Expression: "Status = 'Draft' AND ISBLANK(Code)",
						ErrorMessage: "Draft products need a code", ErrorField: "Code", SortOrder: 1},
				},
			},
		}}},
	}
	pkg.permissions = permissionsPackage{Roles: []role{{
		Name: "Admin",
		Objects: map[string]objectRights{"Product": {
			Create: true, Read: true, Edit: true, Delete: true, ViewAll: true, ModifyAll: true,
		}},
	}}}
	loader.snapshot.Store(&packageSnapshot{
		byTenantApp: map[string]*tenantPackage{"tnt_1/app_1": pkg},
		byTenantAPI: map[string]*tenantPackage{"tnt_1/TILL": pkg},
		versions:    map[string]*tenantPackage{},
	})
	core := &engineCore{
		loader: loader,
		memory: newMemoryState(&MemoryConfig{RolesByUser: map[string][]string{"tnt_1/user-1": {"Admin"}}}),
	}
	core.services = core.buildServices()
	core.services.Permissions = allowPermissions{deny: deny}
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL", displayName: "Cashier"}
	return core, session
}

func TestLiteralAndFormulaDefaults(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	record, err := core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Price": 10.0})
	if err != nil {
		t.Fatal(err)
	}
	// Literal default fills Name; formula default beats the literal
	// Tax default; Total resolves after Tax (dependency order).
	if record["Name"] != "Item" || record["Tax"] != 2.0 || record["Total"] != 12.0 {
		t.Fatalf("defaults wrong: %v", record)
	}
	// Supplied value beats both defaults.
	record, err = core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Tea", "Price": 10.0, "Tax": 0.5})
	if err != nil {
		t.Fatal(err)
	}
	if record["Tax"] != 0.5 || record["Total"] != 10.5 {
		t.Fatalf("supplied Tax not kept: %v", record)
	}
	// Explicit null and "" block defaults (Name "" passes required
	// text, the runtime quirk).
	record, err = core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "", "Price": 1.0})
	if err != nil {
		t.Fatal(err)
	}
	if _, present := record["Name"]; present {
		t.Fatalf("explicit empty Name was defaulted: %v", record)
	}
	// Literal numeric default decodes to a number.
	record, err = core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Cake"})
	if err != nil {
		t.Fatal(err)
	}
	if record["Price"] != 9.99 {
		t.Fatalf("literal Price default wrong: %v", record)
	}
}

func TestFormulaDefaultCycleAndBadResult(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	rules, err := core.loadObjectRules(context.Background(), session, "Product", true)
	if err != nil {
		t.Fatal(err)
	}
	rules.fields["Tax"].defaultFormula = "Total + 1"
	rules.fields["Total"].defaultFormula = "Tax + 1"
	err = core.applyDefaults(context.Background(), session, "Product", rules,
		map[string]Value{"Price": 10.0})
	if err == nil || !strings.Contains(err.Error(), "Cyclic formula default:") {
		t.Fatalf("want cyclic default error, got %v", err)
	}
	rules.fields["Tax"].defaultFormula = "COLLECTION('x', 'y')"
	rules.fields["Total"].defaultFormula = ""
	err = core.applyDefaults(context.Background(), session, "Product", rules,
		map[string]Value{"Price": 10.0})
	if err == nil || !strings.Contains(err.Error(), "Invalid formula default result: Tax") {
		t.Fatalf("want invalid result error, got %v", err)
	}
}

func TestRequiredQuirks(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	// Price has a default, so remove it to see the missing error.
	rules, _ := core.loadObjectRules(context.Background(), session, "Product", true)
	rules.fields["Price"].defaultValue = nil
	rules.fields["Name"].defaultValue = nil
	err := core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Name": "Tea"}, nil, true)
	if err == nil || err.Error() != "Price is required (Required field missing: Price)" {
		t.Fatalf("missing required: %v", err)
	}
	err = core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Name": "Tea", "Price": nil}, nil, true)
	if err == nil || err.Error() != "Price is required (Required field cannot be null: Price)" {
		t.Fatalf("null required: %v", err)
	}
	// "" currency becomes null before the required check.
	err = core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Name": "Tea", "Price": ""}, nil, true)
	if err == nil || !strings.Contains(err.Error(), "cannot be null") {
		t.Fatalf("empty currency required: %v", err)
	}
	// "" required text passes.
	if err := core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Name": "", "Price": 1.0}, nil, true); err != nil {
		t.Fatalf("empty required text should pass: %v", err)
	}
	// Update: explicit null on a required field fails, absent passes.
	err = core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Price": nil}, Record{"Price": 1.0}, false)
	if err == nil || !strings.Contains(err.Error(), "cannot be null") {
		t.Fatalf("update null required: %v", err)
	}
	if err := core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Code": "X"}, Record{"Price": 1.0}, false); err != nil {
		t.Fatalf("update without required field should pass: %v", err)
	}
}

func TestValidationRulesOrderAndTrueMeansInvalid(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	// Both rules fail; sort order 1 (draft code) wins over order 2.
	_, err := core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Tea", "Price": 2000.0, "Status": "Draft"})
	if err == nil || err.Error() != "Draft products need a code" {
		t.Fatalf("validation order: %v", err)
	}
	_, err = core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Tea", "Price": 2000.0, "Status": "Active"})
	if err == nil || err.Error() != "Price is too high" {
		t.Fatalf("validation true=invalid: %v", err)
	}
	if fieldErr, ok := err.(*Error); !ok || fieldErr.Field != "Price" {
		t.Fatalf("validation error field: %v", err)
	}
	// Non-boolean rule result is its own error.
	rules, _ := core.loadObjectRules(context.Background(), session, "Product", true)
	rules.validation = []validationRule{{api: "Bad", expression: "Price + 1", errorMessage: "x"}}
	err = core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Name": "Tea", "Price": 1.0}, nil, true)
	if err == nil || err.Error() != "Validation rule must return Checkbox: Bad" {
		t.Fatalf("non-bool rule: %v", err)
	}
	// ISCHANGED / PRIORVALUE on update.
	rules.validation = []validationRule{{
		api: "NoPriceCut", expression: "ISCHANGED(Price) AND Price < PRIORVALUE(Price)",
		errorMessage: "Price cannot go down", errorField: "Price",
	}}
	err = core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Price": 5.0}, Record{"Price": 10.0}, false)
	if err == nil || err.Error() != "Price cannot go down" {
		t.Fatalf("ISCHANGED/PRIORVALUE: %v", err)
	}
	if err := core.validateRecordWrite(context.Background(), session, "Product", rules,
		map[string]Value{"Price": 15.0}, Record{"Price": 10.0}, false); err != nil {
		t.Fatalf("price rise should pass: %v", err)
	}
}

func TestPicklistAndTypeValidation(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	create := func(values map[string]Value) error {
		_, err := core.services.Records.Create(context.Background(), session, "Product", values)
		return err
	}
	base := map[string]Value{"Name": "Tea", "Price": 1.0}
	for name, values := range map[string]map[string]Value{
		"bad picklist":    {"Status": "Nope"},
		"empty picklist":  {"Status": ""},
		"dup multi":       {"Tags": "Hot;Hot"},
		"empty segment":   {"Tags": "Hot;;New"},
		"unknown field":   {"Nope": 1.0},
		"formula write":   {"DoublePrice": 2.0},
		"number as text":  {"Price": "1"},
		"bad status type": {"Status": 3.0},
	} {
		merged := map[string]Value{}
		for key, value := range base {
			merged[key] = value
		}
		for key, value := range values {
			merged[key] = value
		}
		if err := create(merged); err == nil {
			t.Fatalf("%s should fail", name)
		}
	}
	if err := create(map[string]Value{"Name": "Tea", "Price": 1.0, "Status": "Active", "Tags": "Hot;New"}); err != nil {
		t.Fatalf("valid picklists: %v", err)
	}
	err := create(map[string]Value{"Name": "Tea", "Price": 1.0, "Nope": 1.0})
	if err == nil || err.Error() != "Unknown field: Nope" {
		t.Fatalf("unknown field message: %v", err)
	}
	err = create(map[string]Value{"Name": "Tea", "Price": 1.0, "DoublePrice": 2.0})
	if err == nil || err.Error() != "Field is read-only: DoublePrice" {
		t.Fatalf("read-only message: %v", err)
	}
}

func TestFormulaFieldsComputeAndCoerce(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	record, err := core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Tea", "Price": 2.5})
	if err != nil {
		t.Fatal(err)
	}
	if record["DoublePrice"] != 5.0 || record["QuadPrice"] != 10.0 {
		t.Fatalf("formula-on-formula wrong: %v", record)
	}
	if record["OnSale"] != true {
		t.Fatalf("checkbox coercion wrong: %v", record)
	}
	if label, _ := record["Label"].(string); !strings.HasPrefix(label, "Tea @ ") {
		t.Fatalf("text coercion wrong: %v", record)
	}
	// Query computes requested formula fields only.
	result, err := core.services.Data.Query(context.Background(), session, Query{
		Object: "Product", Fields: []FieldRef{{Field: "Name"}, {Field: "DoublePrice"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Records) != 1 || result.Records[0]["DoublePrice"] != 5.0 {
		t.Fatalf("query formula wrong: %v", result.Records)
	}
	if _, present := result.Records[0]["QuadPrice"]; present {
		t.Fatalf("unrequested formula field added: %v", result.Records[0])
	}
	// Get computes every formula field.
	got, err := core.services.Records.Get(context.Background(), session, "Product",
		record["Id"].(string))
	if err != nil {
		t.Fatal(err)
	}
	if got["QuadPrice"] != 10.0 {
		t.Fatalf("get formula wrong: %v", got)
	}
}

func TestFormulaFieldCycleAndUnreadable(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	rules, _ := core.loadObjectRules(context.Background(), session, "Product", false)
	rules.fields["DoublePrice"].formulaExpression = "QuadPrice + 1"
	err := core.computeFormulaFields(context.Background(), session, "Product", rules,
		Record{"Price": 1.0}, nil, nil)
	if err == nil || !strings.Contains(err.Error(), "Cyclic formula dependency:") {
		t.Fatalf("want cyclic dependency, got %v", err)
	}
	// Unreadable dependency reads null; unreadable formula is omitted.
	core, session = fieldRulesCore(t, map[string]bool{"Product.Price": true, "Product.Label": true})
	// Tax/Total supplied so their formula defaults (which rightly
	// demand read permission on Price) do not run.
	record, err := core.services.Records.Create(context.Background(), session, "Product",
		map[string]Value{"Name": "Tea", "Price": 2.5, "Tax": 0.5, "Total": 3.0})
	if err != nil {
		t.Fatal(err)
	}
	// Unreadable Price reads null into the formula; arithmetic on
	// blank is 0, as the runtime evaluates it.
	if record["DoublePrice"] != 0.0 {
		t.Fatalf("unreadable dependency should read null: %v", record)
	}
	rules, _ = core.loadObjectRules(context.Background(), session, "Product", false)
	rules.fields["PriceEcho"] = &fieldRule{api: "PriceEcho", dataType: "formula",
		formulaExpression: "$Record.Price", formulaReturnType: "currency"}
	rules.order = append(rules.order, "PriceEcho")
	echo := Record{"Price": 2.5}
	if err := core.computeFormulaFields(context.Background(), session, "Product", rules,
		echo, map[string]bool{"PriceEcho": true}, map[string]bool{"Price": false, "PriceEcho": true}); err != nil {
		t.Fatal(err)
	}
	if value, present := echo["PriceEcho"]; !present || value != nil {
		t.Fatalf("bare unreadable dependency should be null: %v", echo)
	}
	if _, present := record["Label"]; present {
		t.Fatalf("unreadable formula field should be omitted: %v", record)
	}
}

func TestFormulaParser(t *testing.T) {
	core, session := fieldRulesCore(t, nil)
	rules, _ := core.loadObjectRules(context.Background(), session, "Product", false)
	formula := &recordFormula{
		core: core, session: session, object: "Product", rules: rules,
		values: Record{"Price": 3.0, "Name": "Tea"}, isNew: true,
	}
	cases := map[string]Value{
		"1 + 2 * 3":                     7.0,
		"(1 + 2) * 3":                   9.0,
		"2 ^ 3 ^ 2":                     64.0,
		"$Record.Price + Price":         6.0,
		"IF(Price > 2, 'big', 'small')": "big",
		"Name & '!'":                    "Tea!",
		"NOT FALSE AND TRUE":            true,
		"$User.DisplayName":             "Cashier",
		"ISNEW()":                       true,
		"LEN(TODAY())":                  10.0,
		"'it''s'":                       "it's",
		"-Price":                        -3.0,
		"Price <> 4":                    true,
	}
	for expression, want := range cases {
		got, err := formula.evaluate(context.Background(), expression)
		if err != nil {
			t.Fatalf("%s: %v", expression, err)
		}
		if got != want {
			t.Fatalf("%s = %v, want %v", expression, got, want)
		}
	}
	if _, err := parseFormula("Price +"); err == nil {
		t.Fatal("trailing operator should fail")
	}
	if _, err := parseFormula("$Nope.Field"); err == nil {
		t.Fatal("unknown scope should fail")
	}
}

func TestSchemaObjectDefinitionsJSON(t *testing.T) {
	var object schemaObject
	err := json.Unmarshal([]byte(`{
		"fields": ["Name", {"apiName": "Price", "dataType": "currency", "default": 1.5}],
		"fieldDefinitions": [{"apiName": "Tax", "type": "currency", "defaultFormula": "Price * 0.2"}],
		"validationRules": [{"apiName": "R1", "expression": "Price > 9", "errorMessage": "too much", "active": true, "sortOrder": 1}]
	}`), &object)
	if err != nil {
		t.Fatal(err)
	}
	if len(object.Fields) != 2 || len(object.FieldDefinitions) != 2 || len(object.ValidationRules) != 1 {
		t.Fatalf("schema parse wrong: %+v", object)
	}
	if object.FieldDefinitions[1].DefaultValue == nil || *object.FieldDefinitions[1].DefaultValue != "1.5" {
		t.Fatalf("numeric literal default wrong: %+v", object.FieldDefinitions[1])
	}
}
