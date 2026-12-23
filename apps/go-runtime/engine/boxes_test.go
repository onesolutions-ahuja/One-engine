package engine

import (
	"context"
	"testing"
)

// Boxes inside IF, and a box inside an answer, as real actions have them.
func TestMessageBoxesAnywhereInAnAction(t *testing.T) {
	core, _ := stepsTestCore()
	let := func(name string) string {
		return `{"name":"LET","object":"` + name + `","values":[{"kind":"literal","value":1}]}`
	}
	info := func(text string, body string) string {
		return `{"name":"INFOSCREEN","message":{"kind":"literal","value":"` + text + `"},"body":[` + body + `]}`
	}
	pkg := stepsTestPackage(t, map[string]string{
		"TillPage/PayButton/click": actionBinding(
			`{"name":"IF","values":[{"kind":"literal","value":false}],"body":[` + info("a", let("a")) + `],
			  "elseBody":[{"name":"CONFIRMSCREEN","message":{"kind":"literal","value":"sure?"},
			    "body":[` + let("sure") + `,` + info("done", let("closed")) + `],"elseBody":[]}]}`),
	})
	session := Session{tenantID: "tenant-1", userID: "user-1"}
	run := func(event string) ActionResult {
		t.Helper()
		result, err := core.runBinding(context.Background(), session, pkg, "TillPage/PayButton/click", event, ActionInputs{})
		if err != nil {
			t.Fatal(event, err)
		}
		return result
	}
	first := run("click").Effects[0]
	if first.Message != "sure?" || first.Yes != "click__box2__yes" || first.No != "" {
		t.Fatalf("first box = %+v", first)
	}
	yes := run(first.Yes)
	if yes.Values["sure"] != 1.0 || yes.Effects[0].Yes != "click__box2__yes__box1__yes" {
		t.Fatalf("yes = %+v", yes)
	}
	if last := run(yes.Effects[0].Yes); last.Values["closed"] != 1.0 || last.Values["sure"] != nil {
		t.Fatalf("last = %+v", last)
	}
	if _, err := core.runBinding(context.Background(), session, pkg, "TillPage/PayButton/click", "click__box9__yes", ActionInputs{}); err == nil {
		t.Fatal("an unknown answer is an error")
	}
}
