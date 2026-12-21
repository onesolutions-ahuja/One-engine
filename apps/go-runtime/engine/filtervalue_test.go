package engine

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

// Filter and aggregate criteria values are converted formula
// expressions, so calls in them (the login page's
// BLANKVALUE(@ThisTenant.User.StaffId, "00000000-...") COUNTIFS
// criteria) must evaluate with the same formula semantics as
// action steps, not fail as unsupported.

const blankStaffID = "00000000-0000-4000-8000-000000000000"

func refJSON(scope string, path ...string) string {
	quoted := make([]string, len(path))
	for index, segment := range path {
		quoted[index] = `"` + segment + `"`
	}
	return `{"kind":"reference","scope":"` + scope + `","path":[` +
		strings.Join(quoted, ",") + `],"raw":"` + strings.Join(path, ".") + `"}`
}

var staffIDRef = refJSON("ThisTenant", "ThisTenant", "User", "StaffId")

var blankValueStaffID = callJSON("BLANKVALUE", staffIDRef, litJSON(`"`+blankStaffID+`"`))

func filterSession(staffID string) Session {
	return Session{
		tenantID: "tenant-1", userID: "user-1", familyID: "family-1",
		staffID: staffID,
	}
}

func TestEvaluateFilterValueCalls(t *testing.T) {
	server := &Server{}
	values := map[string]Value{"ThisPage.Name.Value": " tea "}
	cases := []struct {
		expr string
		want Value
	}{
		// The e2e login blocker: no staff signed in yet.
		{blankValueStaffID, blankStaffID},
		{callJSON("ISBLANK", staffIDRef), true},
		{callJSON("ISBLANK", litJSON(`"x"`)), false},
		// IF is lazy: the untaken branch never divides by zero.
		{callJSON("IF", callJSON("ISBLANK", staffIDRef), litJSON(`"login"`),
			`{"kind":"binary","operator":"/","left":`+litJSON("1")+`,"right":`+litJSON("0")+`}`), "login"},
		{callJSON("TEXT", litJSON("12.5")), "12.5"},
		{callJSON("TEXT", litJSON("12.5"), litJSON(`"#,##0.00"`)), "12.50"},
		{callJSON("TRIM", callJSON("UPPER",
			callJSON("BLANKVALUE", refJSON("ThisPage", "ThisPage", "Name", "Value"), litJSON(`"none"`)))), "TEA"},
		{callJSON("AND", callJSON("ISBLANK", staffIDRef),
			callJSON("NOT", callJSON("ISBLANK", litJSON("1")))), true},
		{callJSON("OR", litJSON("false"), callJSON("ISBLANK", staffIDRef)), true},
		// Concat reads blank as "", never "<nil>".
		{`{"kind":"binary","operator":"&","left":` + litJSON(`"staff:"`) +
			`,"right":` + callJSON("BLANKVALUE", staffIDRef, litJSON(`"none"`)) + `}`, "staff:none"},
		{`{"kind":"unary","operator":"NOT","value":` + callJSON("ISBLANK", litJSON(`"x"`)) + `}`, true},
		{`{"kind":"binary","operator":"^","left":` + litJSON("2") + `,"right":` + litJSON("10") + `}`, 1024.0},
		{`{"kind":"binary","operator":"%","left":` + litJSON("10") + `,"right":` + litJSON("3") + `}`, 1.0},
		// Tenant and session references with the converter's
		// scope-prefixed paths.
		{refJSON("ThisTenant", "ThisTenant", "User", "Id"), "user-1"},
		{refJSON("ThisTenant", "ThisTenant", "Company", "Id"), "tenant-1"},
		{refJSON("ThisPage", "ThisPage", "Session", "Id"), "family-1"},
		{refJSON("session", "session", "Id"), "family-1"},
		// Plain scalar and list filter values are not expression nodes.
		{`"Open"`, "Open"},
		{`5`, 5.0},
		{`true`, true},
		{`null`, nil},
		{``, nil},
	}
	for _, test := range cases {
		got, err := server.evaluateFilterValue(context.Background(),
			json.RawMessage(test.expr), filterSession(""), values)
		if err != nil {
			t.Errorf("evaluateFilterValue(%s) error = %v", test.expr, err)
			continue
		}
		if got != test.want {
			t.Errorf("evaluateFilterValue(%s) = %#v, want %#v", test.expr, got, test.want)
		}
	}
	list, err := server.evaluateFilterValue(context.Background(),
		json.RawMessage(`["a","b"]`), filterSession(""), values)
	if err != nil || len(list.([]any)) != 2 {
		t.Errorf("list filter value = %#v, %v", list, err)
	}
	// A signed-in staff member wins over the BLANKVALUE fallback.
	got, err := server.evaluateFilterValue(context.Background(),
		json.RawMessage(blankValueStaffID), filterSession("staff-9"), values)
	if err != nil || got != "staff-9" {
		t.Errorf("BLANKVALUE with staff = %#v, %v, want staff-9", got, err)
	}
}

func TestEvaluateFilterValueUnsupported(t *testing.T) {
	server := &Server{} // no core: data calls have nowhere to run
	cases := []struct{ expr, want string }{
		{callJSON("NOSUCHFN", litJSON("1")), "NOSUCHFN"},
		{callJSON("FLOW", litJSON(`"MyFlow"`)), "FLOW"},
		{callJSON("COUNTIFS", refJSON("object", "StaffMember"),
			refJSON("variable", "Id"), blankValueStaffID), "COUNTIFS"},
		{refJSON("Nope", "Nope", "x"), "Nope"},
		{`{"kind":"binary","operator":"/","left":` + litJSON("1") +
			`,"right":` + litJSON("0") + `}`, "zero"},
		{`{"kind":"mystery"}`, "mystery"},
	}
	for _, test := range cases {
		_, err := server.evaluateFilterValue(context.Background(),
			json.RawMessage(test.expr), filterSession(""), nil)
		var engineError *Error
		if !errors.As(err, &engineError) || engineError.Code != CodeUnavailable {
			t.Errorf("evaluateFilterValue(%s) error = %v, want unavailable", test.expr, err)
			continue
		}
		if !strings.Contains(engineError.Message, test.want) {
			t.Errorf("evaluateFilterValue(%s) message = %q, want it to name %q",
				test.expr, engineError.Message, test.want)
		}
	}
}

type filterCaptureData struct {
	stubData
	queries []AggregateQuery
	result  float64
}

func (data *filterCaptureData) Aggregate(_ context.Context, _ Session, query AggregateQuery) (float64, error) {
	data.queries = append(data.queries, query)
	return data.result, nil
}

func TestRunAggregateBlankValueCriteria(t *testing.T) {
	data := &filterCaptureData{result: 3}
	server := &Server{
		core:     &engineCore{services: Services{Data: data}},
		services: Services{Data: data},
	}
	shared := &sharedAggregate{
		ID: "agg-1", Aggregate: "count", Object: "StaffMember",
		Criteria: []stepCriterion{
			{Field: "Id", Value: json.RawMessage(blankValueStaffID)},
		},
	}
	// No staff signed in: the criteria value is the fallback id,
	// so the login page-data aggregate runs instead of 503ing.
	if _, err := server.runAggregate(context.Background(), filterSession(""), shared, nil); err != nil {
		t.Fatalf("runAggregate blank staff error = %v", err)
	}
	if got := data.queries[0].Criteria[0].Value; got != blankStaffID {
		t.Errorf("criteria value = %#v, want %q", got, blankStaffID)
	}
	if _, err := server.runAggregate(context.Background(), filterSession("staff-9"), shared, nil); err != nil {
		t.Fatalf("runAggregate staff error = %v", err)
	}
	if got := data.queries[1].Criteria[0].Value; got != "staff-9" {
		t.Errorf("criteria value = %#v, want staff-9", got)
	}
	// A data call nested in a criteria value runs through the core:
	// COUNTIFS(StaffMember, Id, BLANKVALUE(...)) as the value.
	data.queries = nil
	nested := &sharedAggregate{
		ID: "agg-2", Aggregate: "count", Object: "Cart",
		Criteria: []stepCriterion{{Field: "StaffCount", Value: json.RawMessage(
			callJSON("COUNTIFS", refJSON("object", "StaffMember"),
				refJSON("variable", "Id"), blankValueStaffID))}},
	}
	if _, err := server.runAggregate(context.Background(), filterSession(""), nested, nil); err != nil {
		t.Fatalf("runAggregate nested COUNTIFS error = %v", err)
	}
	if len(data.queries) != 2 {
		t.Fatalf("aggregate queries = %d, want inner COUNTIFS then outer", len(data.queries))
	}
	if got := data.queries[0].Criteria[0].Value; got != blankStaffID {
		t.Errorf("inner COUNTIFS criteria = %#v, want %q", got, blankStaffID)
	}
	if got := data.queries[1].Criteria[0].Value; got != 3.0 {
		t.Errorf("outer criteria = %#v, want 3", got)
	}
}

func TestConvertFilterCallValue(t *testing.T) {
	server := &Server{}
	filter, err := server.convertFilter(context.Background(), "StaffMember", json.RawMessage(
		`{"op":"eq","field":"Id","value":`+blankValueStaffID+`}`),
		filterSession(""), nil)
	if err != nil {
		t.Fatalf("convertFilter error = %v", err)
	}
	if filter.Value != blankStaffID {
		t.Errorf("filter value = %#v, want %q", filter.Value, blankStaffID)
	}
	// Call conditions pick the if branch, and const calls fold.
	branch, err := server.convertFilter(context.Background(), "StaffMember", json.RawMessage(
		`{"op":"if","condition":`+callJSON("ISBLANK", staffIDRef)+
			`,"then":{"op":"eq","field":"Id","value":`+litJSON(`"login"`)+
			`},"else":{"op":"eq","field":"Id","value":`+litJSON(`"till"`)+`}}`),
		filterSession(""), nil)
	if err != nil || branch.Value != "login" {
		t.Errorf("if filter = %#v, %v, want login branch", branch, err)
	}
}

// System fields (Id above all) are valid filter/criteria fields
// even though they are not native fields: the login aggregate
// counts StaffMember by Id.
func TestFilterSQLSystemFields(t *testing.T) {
	native := &nativeObject{fields: map[string]nativeField{
		"Name": {sqlType: "text"},
	}}
	cases := []struct {
		filter *Filter
		want   string
	}{
		{&Filter{Operator: FilterEqual, Field: "Id", Value: blankStaffID},
			"r.id = $1::uuid"},
		{&Filter{Operator: FilterIsBlank, Field: "Id"},
			"NOT (r.id IS NOT NULL)"},
		{&Filter{Operator: FilterEqual, Field: "Id", Value: ""},
			"NOT (r.id IS NOT NULL)"},
		{&Filter{Operator: FilterNotEqual, Field: "OwnerId", Value: ""},
			"COALESCE(r.owner_id, r.owner_queue_id) IS NOT NULL"},
		{&Filter{Operator: FilterGreater, Field: "CreatedDate", Value: "2026-01-01T00:00:00Z"},
			"r.created_at > $1::timestamptz"},
	}
	for _, test := range cases {
		builder := &sqlBuilder{}
		sql, err := native.filterSQL(test.filter, builder, "tenant-1")
		if err != nil {
			t.Errorf("filterSQL(%s %s) error = %v", test.filter.Field, test.filter.Operator, err)
			continue
		}
		if sql != test.want {
			t.Errorf("filterSQL(%s %s) = %q, want %q", test.filter.Field, test.filter.Operator, sql, test.want)
		}
	}
	builder := &sqlBuilder{}
	if _, err := native.filterSQL(
		&Filter{Operator: FilterEqual, Field: "Nope", Value: "x"}, builder, "tenant-1"); err == nil {
		t.Error("filterSQL unknown field: want error")
	}
}
