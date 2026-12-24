package engine

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func parseExprJSON(t *testing.T, text string) *exprNode {
	t.Helper()
	node := &exprNode{}
	if err := json.Unmarshal([]byte(text), node); err != nil {
		t.Fatalf("parse %s: %v", text, err)
	}
	return node
}

func evalJSON(t *testing.T, state *actionState, text string) Value {
	t.Helper()
	value, err := state.eval(context.Background(), parseExprJSON(t, text))
	if err != nil {
		t.Fatalf("eval %s: %v", text, err)
	}
	return value
}

func testState() *actionState {
	session := Session{tenantID: "tenant-1", userID: "user-1", email: "a@example.com", displayName: "A User", familyID: "family-1"}
	state := newActionState(&engineCore{}, session, nil, ActionInputs{
		Values: map[string]Value{
			"ThisPage.CartGrid.Value": "shown",
			"event.recordId":          "record-9",
			"Cart.Total":              12.5,
		},
	})
	state.variables["total"] = 5.0
	state.variables["cart"] = Record{"Total": 9.75, "Name": "Tea"}
	return state
}

func TestTruthy(t *testing.T) {
	cases := []struct {
		value Value
		want  bool
	}{
		{nil, false}, {false, false}, {true, true},
		{0.0, false}, {0.5, true}, {-1.0, true}, {math.NaN(), false},
		{"", false}, {"  ", false}, {"0", false}, {" 0 ", false},
		{"FALSE", false}, {"false", false}, {" False ", false},
		{"TRUE", true}, {"yes", true}, {"0.0", true},
		{Record{}, true}, {[]Value{}, true},
	}
	for _, test := range cases {
		if got := truthy(test.value); got != test.want {
			t.Errorf("truthy(%#v) = %v, want %v", test.value, got, test.want)
		}
	}
}

func TestValuesEqual(t *testing.T) {
	cases := []struct {
		left, right Value
		want        bool
	}{
		{nil, "", true}, {nil, 0.0, true}, {"", false, true}, {0.0, false, true},
		{"5", 5.0, true}, {"5", "5.0", true}, {"Tea", "tea", true},
		{"Tea", "coffee", false}, {true, "TRUE", true}, {true, 1.0, true},
		{nil, "x", false}, {1.0, 2.0, false}, {"abc", 0.0, false},
	}
	for _, test := range cases {
		if got := valuesEqual(test.left, test.right); got != test.want {
			t.Errorf("valuesEqual(%#v, %#v) = %v, want %v", test.left, test.right, got, test.want)
		}
	}
}

func TestArithmeticAndConcat(t *testing.T) {
	state := testState()
	cases := []struct{ expr, want string }{
		{`{"kind":"binary","operator":"+","left":{"kind":"literal","value":null},"right":{"kind":"literal","value":2}}`, "2"},
		{`{"kind":"binary","operator":"*","left":{"kind":"literal","value":"3"},"right":{"kind":"literal","value":2.5}}`, "7.5"},
		{`{"kind":"binary","operator":"^","left":{"kind":"literal","value":2},"right":{"kind":"literal","value":10}}`, "1024"},
		{`{"kind":"binary","operator":"%","left":{"kind":"literal","value":10},"right":{"kind":"literal","value":3}}`, "1"},
		{`{"kind":"binary","operator":"&","left":{"kind":"literal","value":"paid "},"right":{"kind":"literal","value":true}}`, "paid TRUE"},
		{`{"kind":"binary","operator":"=","left":{"kind":"literal","value":"Tea"},"right":{"kind":"literal","value":"TEA"}}`, "TRUE"},
		{`{"kind":"binary","operator":"<>","left":{"kind":"literal","value":1},"right":{"kind":"literal","value":2}}`, "TRUE"},
		{`{"kind":"unary","operator":"NOT","value":{"kind":"literal","value":"0"}}`, "TRUE"},
		{`{"kind":"unary","operator":"-","value":{"kind":"literal","value":5}}`, "-5"},
	}
	for _, test := range cases {
		if got := toText(evalJSON(t, state, test.expr)); got != test.want {
			t.Errorf("eval %s = %q, want %q", test.expr, got, test.want)
		}
	}
	_, err := state.eval(context.Background(), parseExprJSON(t,
		`{"kind":"binary","operator":"/","left":{"kind":"literal","value":1},"right":{"kind":"literal","value":0}}`))
	if err == nil || !strings.Contains(err.Error(), "zero") {
		t.Errorf("divide by zero error = %v", err)
	}
	// AND/OR short-circuit: the failing side never runs.
	if got := evalJSON(t, state, `{"kind":"binary","operator":"AND","left":{"kind":"literal","value":false},"right":{"kind":"binary","operator":"/","left":{"kind":"literal","value":1},"right":{"kind":"literal","value":0}}}`); got != false {
		t.Errorf("AND short-circuit = %v", got)
	}
}

func TestReferences(t *testing.T) {
	state := testState()
	cases := []struct{ expr, want string }{
		{`{"kind":"reference","scope":"variable","path":["total"],"raw":"total"}`, "5"},
		{`{"kind":"reference","scope":"object","path":["cart","Total"],"raw":"cart.Total"}`, "9.75"},
		{`{"kind":"reference","scope":"object","path":["Cart","Total"],"raw":"Cart.Total"}`, "12.5"},
		{`{"kind":"reference","scope":"ThisTenant","path":["ThisTenant","User","Email"],"raw":"ThisTenant.User.Email"}`, "a@example.com"},
		{`{"kind":"reference","scope":"ThisTenant","path":["ThisTenant","Company","Id"],"raw":"ThisTenant.Company.Id"}`, "tenant-1"},
		{`{"kind":"reference","scope":"ThisPage","path":["ThisPage","CartGrid","Value"],"raw":"ThisPage.CartGrid.Value"}`, "shown"},
		{`{"kind":"reference","scope":"ThisPage","path":["ThisPage","Session","Id"],"raw":"ThisPage.Session.Id"}`, "family-1"},
		{`{"kind":"reference","scope":"event","path":["recordId"],"raw":"recordId"}`, "record-9"},
		{`{"kind":"reference","scope":"Pages","path":["Pages","Till","Cart","Value"],"raw":"Pages.Till.Cart.Value"}`, ""},
	}
	for _, test := range cases {
		if got := toText(evalJSON(t, state, test.expr)); got != test.want {
			t.Errorf("eval %s = %q, want %q", test.expr, got, test.want)
		}
	}
	_, err := state.eval(context.Background(), parseExprJSON(t,
		`{"kind":"reference","scope":"Nope","path":["Nope","x"],"raw":"Nope.x"}`))
	if err == nil || !strings.Contains(err.Error(), "Nope") {
		t.Errorf("unknown scope error = %v", err)
	}
}

func callJSON(name string, args ...string) string {
	return `{"kind":"call","name":"` + name + `","category":"universal","args":[` + strings.Join(args, ",") + `]}`
}

func litJSON(value string) string {
	return `{"kind":"literal","value":` + value + `}`
}

func TestFunctions(t *testing.T) {
	state := testState()
	cases := []struct{ expr, want string }{
		{callJSON("IF", litJSON("true"), litJSON("1"),
			`{"kind":"binary","operator":"/","left":{"kind":"literal","value":1},"right":{"kind":"literal","value":0}}`), "1"},
		{callJSON("IFERROR",
			`{"kind":"binary","operator":"/","left":{"kind":"literal","value":1},"right":{"kind":"literal","value":0}}`,
			litJSON(`"fallback"`)), "fallback"},
		{callJSON("ISBLANK", litJSON(`""`)), "TRUE"},
		{callJSON("ISBLANK", litJSON("0")), "FALSE"},
		{callJSON("BLANKVALUE", litJSON("null"), litJSON(`"x"`)), "x"},
		{callJSON("FORMAT", litJSON("1234.5"), litJSON(`"#,##0.00"`)), "1,234.50"},
		{callJSON("FORMAT", litJSON("0.25"), litJSON(`"0%"`)), "25%"},
		{callJSON("FORMAT", litJSON("-23.8"), litJSON(`"£0.00"`)), "-£23.80"},
		{callJSON("FORMAT", litJSON("7"), litJSON(`"000"`)), "007"},
		{callJSON("FORMAT", litJSON(`""`), litJSON(`"£0.00"`)), ""},
		{callJSON("FORMAT", litJSON(`"2026-12-24T09:05:00Z"`), litJSON(`"HH:mm"`)), "09:05"},
		{callJSON("FORMAT", litJSON(`"2026-12-04T09:05:07Z"`), litJSON(`"D MMM YY H:mm:ss"`)), "4 Dec 26 9:05:07"},
		{callJSON("TEXT", litJSON("9.5"), litJSON(`"£#,##0.00"`)), "£9.50"},
		{callJSON("FORMAT", litJSON(`"2026-12-20"`), litJSON(`"DD/MM/YYYY"`)), "20/12/2026"},
		{callJSON("ROUND", litJSON("2.5")), "3"},
		{callJSON("ROUND", litJSON("-2.5")), "-3"},
		{callJSON("ROUND", litJSON("1.234"), litJSON("2")), "1.23"},
		{callJSON("ROUNDUP", litJSON("1.21"), litJSON("1")), "1.3"},
		{callJSON("ROUNDDOWN", litJSON("1.29"), litJSON("1")), "1.2"},
		{callJSON("LEFT", litJSON(`"hello"`), litJSON("2")), "he"},
		{callJSON("RIGHT", litJSON(`"hello"`), litJSON("2")), "lo"},
		{callJSON("MID", litJSON(`"hello"`), litJSON("2"), litJSON("3")), "ell"},
		{callJSON("FIND", litJSON(`"ll"`), litJSON(`"hello"`)), "3"},
		{callJSON("FIND", litJSON(`"z"`), litJSON(`"hello"`)), "0"},
		{callJSON("SUBSTITUTE", litJSON(`"a-a-a"`), litJSON(`"-"`), litJSON(`"+"`), litJSON("2")), "a-a+a"},
		{callJSON("PROPER", litJSON(`"hello world"`)), "Hello World"},
		{callJSON("TRIM", litJSON(`"  a   b "`)), "a b"},
		{callJSON("LPAD", litJSON(`"7"`), litJSON("3"), litJSON(`"0"`)), "007"},
		{callJSON("CONCAT", litJSON(`"a"`), litJSON("1"), litJSON("true")), "a1TRUE"},
		{callJSON("CONTAINS", litJSON(`"Hello"`), litJSON(`"ell"`)), "TRUE"},
		{callJSON("BEGINS", litJSON(`"Hello"`), litJSON(`"he"`)), "TRUE"},
		{callJSON("INCLUDES", litJSON(`"Milk;Eggs"`), litJSON(`"eggs"`)), "TRUE"},
		{callJSON("ISPICKVAL", litJSON(`"Open"`), litJSON(`"open"`)), "TRUE"},
		{callJSON("ISNUMBER", litJSON(`"12.5"`)), "TRUE"},
		{callJSON("ISNUMBER", litJSON(`"abc"`)), "FALSE"},
		{callJSON("SUM", litJSON("1"), litJSON("2"), litJSON("null")), "3"},
		{callJSON("MIN", litJSON("3"), litJSON("1")), "1"},
		{callJSON("MAX", litJSON("3"), litJSON("1")), "3"},
		{callJSON("MOD", litJSON("10"), litJSON("4")), "2"},
		{callJSON("VALUE", litJSON(`"42.5"`)), "42.5"},
		{callJSON("LEN", litJSON(`"hello"`)), "5"},
		{callJSON("CHAR", litJSON("65")), "A"},
		{callJSON("DATE", litJSON("2026"), litJSON("12"), litJSON("20")), "2026-12-20"},
		{callJSON("WEEKDAY", litJSON(`"2026-12-20"`)), "1"}, // Sunday
		{callJSON("DAY", litJSON(`"2026-12-20"`)), "20"},
		{callJSON("MONTH", litJSON(`"2026-12-20"`)), "12"},
		{callJSON("YEAR", litJSON(`"2026-12-20"`)), "2026"},
		{callJSON("ADDDAYS", litJSON(`"2026-12-20"`), litJSON("2")), "2026-12-22"},
		{callJSON("ADDMONTHS", litJSON(`"2026-12-20"`), litJSON("1")), "2027-01-20"},
		{callJSON("DATEVALUE", litJSON(`"2026-12-20T10:30:00Z"`)), "2026-12-20"},
		{callJSON("HOUR", litJSON(`"10:30:45"`)), "10"},
		{callJSON("MINUTE", litJSON(`"10:30:45"`)), "30"},
		{callJSON("SECOND", litJSON(`"10:30:45"`)), "45"},
		{callJSON("TIMEVALUE", litJSON(`"10:30"`)), "10:30:00"},
		{callJSON("ISNEW"), "TRUE"},
		{callJSON("ISCHANGED"), "FALSE"},
		{callJSON("PRIORVALUE", litJSON(`"x"`)), ""},
		{callJSON("TENANT", litJSON(`"key"`)), ""},
		{callJSON("COLLECTION", litJSON(`"items"`), litJSON("1"), litJSON("null"), litJSON("2")), "[1,2]"},
	}
	for _, test := range cases {
		if got := toText(evalJSON(t, state, test.expr)); got != test.want {
			t.Errorf("eval %s = %q, want %q", test.expr, got, test.want)
		}
	}
	_, err := state.eval(context.Background(), parseExprJSON(t, callJSON("NOSUCHFN", litJSON("1"))))
	if err == nil || !strings.Contains(err.Error(), "NOSUCHFN") {
		t.Errorf("unknown function error = %v", err)
	}
	_, err = state.eval(context.Background(), parseExprJSON(t, callJSON("FLOW", litJSON(`"MyFlow"`))))
	if err == nil {
		t.Error("FLOW as a value should error")
	}
}

func TestCriterionArgumentNamesLinkedFields(t *testing.T) {
	reference := func(path ...string) *exprNode {
		return &exprNode{Kind: "reference", Scope: "object", Path: path}
	}
	for _, check := range []struct {
		node  *exprNode
		field string
		path  string
	}{
		{reference("Quantity"), "Quantity", ""},
		{reference("StockLine", "Quantity"), "Quantity", ""},
		{reference("Transfer", "Status"), "Status", "Transfer"},
		{reference("StockLine", "Transfer", "Status"), "Status", "Transfer"},
		{&exprNode{Kind: "literal", Value: "Transfer.Status"}, "Status", "Transfer"},
	} {
		field, path, ok := criterionArgument(check.node, "StockLine")
		if !ok || field != check.field || strings.Join(path, ".") != check.path {
			t.Fatalf("%v: %q %v", check.node, field, path)
		}
	}
}
