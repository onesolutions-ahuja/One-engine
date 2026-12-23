package engine

import (
	"context"
	"testing"
)

func TestPageValuesReadInAnyCaseAndAfterASet(t *testing.T) {
	values := map[string]Value{
		"ThisPage": map[string]any{
			"CashBox": map[string]any{"Value": 5.0, "Selected": map[string]any{"Id": "a1"}},
			"Input":   map[string]any{"recordId": "r1"},
		},
		"event": map[string]any{"recordId": "r2"},
	}
	state := newActionState(nil, Session{}, nil, ActionInputs{Values: values})
	read := func(scope string, path ...string) Value {
		value, err := state.evalReference(context.Background(), &exprNode{
			Kind: "reference", Scope: scope, Path: append([]string{scope}, path...)})
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	for _, check := range []struct {
		got, want Value
	}{
		{read("ThisPage", "cashbox", "value"), 5.0},
		{read("ThisPage", "CashBox", "Selected", "Id"), "a1"},
		{read("ThisPage", "Input", "recordId"), "r1"},
		{read("event", "recordId"), "r2"},
		{read("ThisPage", "Nothing", "Value"), nil},
	} {
		if check.got != check.want {
			t.Errorf("got %v, want %v", check.got, check.want)
		}
	}
	before := clonePageValues(values)
	SetPageValue(values, "cashbox", "9")
	SetPageProperty(values, "Cart", "activeCartId", "c1")
	if got := read("ThisPage", "CashBox", "Value"); got != "9" {
		t.Errorf("after set: %v", got)
	}
	if values["activeCartId"] != "c1" {
		t.Error("a saved page value stands on its own too")
	}
	if got, _ := nestedValue(before, []string{"ThisPage", "CashBox", "Value"}); got != 5.0 {
		t.Errorf("the page's own copy changed: %v", got)
	}
	names := map[string]bool{}
	for _, name := range changedPageNames(before, values) {
		names[name] = true
	}
	if !names["CashBox"] || !names["Cart"] || names["Input"] {
		t.Errorf("changed names: %v", names)
	}
}

func TestMentionsNameIsAWholeWord(t *testing.T) {
	raw := []byte(`{"value":{"path":["ThisPage","Search1","Value"]}}`)
	if !mentionsName(raw, []string{"search1"}) || mentionsName(raw, []string{"search"}) {
		t.Error("whole words only")
	}
}
