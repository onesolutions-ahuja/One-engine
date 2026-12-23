package engine

import (
	"context"
	"encoding/json"
	"os"
	"testing"
)

// The app works formulas out by itself so a tap shows at once; both sides
// must give the same answer. The Flutter tests read the same file.
func TestFormulaCasesSharedWithTheApp(t *testing.T) {
	raw, err := os.ReadFile("../../flutter/smart_widgets/test/fixtures/formula_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Values map[string]Value `json:"values"`
		Cases  []struct {
			Name string    `json:"name"`
			Node *exprNode `json:"node"`
			Want Value     `json:"want"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	state := newActionState(nil, Session{}, nil, ActionInputs{Values: file.Values})
	for _, item := range file.Cases {
		got, err := state.eval(context.Background(), item.Node)
		if err != nil || got != item.Want {
			t.Errorf("%s = %#v (%v), want %#v", item.Name, got, err, item.Want)
		}
	}
}
