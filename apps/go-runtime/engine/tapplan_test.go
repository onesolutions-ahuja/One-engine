package engine

import (
	"encoding/json"
	"strings"
	"testing"
)

func tapTestPackage(t *testing.T) *tenantPackage {
	pkg := stepsTestPackage(t, map[string]string{
		"till/grid/actionFlows": actionBinding(`
			{"name":"GETRECORD","object":"Cart","alias":"cart","fields":[
			  {"field":"SessionKey","value":{"kind":"reference","scope":"ThisPage","path":["ThisPage","Session","Id"]}},
			  {"field":"Status","value":{"kind":"literal","value":"Open"}}]},
			{"name":"GETRECORD","object":"CartLine","alias":"line","fields":[
			  {"field":"Cart","value":{"kind":"reference","scope":"object","path":["cart","Id"]}},
			  {"field":"Product","value":{"kind":"reference","scope":"event","path":["event","recordId"]}}]},
			{"name":"GETRECORD","object":"Vat","alias":"vat","fields":[
			  {"field":"Active","value":{"kind":"literal","value":true}}]},
			{"name":"LET","object":"product","values":[{"kind":"reference","scope":"event","path":["event","recordId"]}]},
			{"name":"FOREACH","object":"Option","alias":"option","fields":[
			  {"field":"Product","value":{"kind":"reference","scope":"variable","path":["product"]}}],"body":[]}`),
		"till/total/textSource": `{"kind":"expression","scope":"text","expression":{"kind":"call","name":"SUMIFS","args":[
			{"kind":"reference","scope":"variable","path":["CartLine"]},{"kind":"reference","scope":"variable","path":["Total"]},
			{"kind":"reference","scope":"variable","path":["SessionKey"]},{"kind":"reference","scope":"ThisPage","path":["ThisPage","Session","Id"]}]}}`,
	})
	pkg.data.Queries = []sharedQuery{{ID: "q1", Object: "Product", Bindings: []string{"till/grid"},
		Fields: []queryField{{Field: "Name", RelationshipPath: []string{"Name"}}}}}
	pkg.pageBindings = indexPageBindings(pkg.functions.bindings)
	return pkg
}

func TestTapPlanHoldsWhatActionsRead(t *testing.T) {
	plan := tapTestPackage(t).tapPlan("till")
	sets := map[string]tapSet{}
	for _, set := range plan.Sets {
		sets[set.Object+"/"+set.ParentField] = set
	}
	cart, ok := sets["Cart/"]
	if !ok || len(cart.Criteria) != 2 {
		t.Fatalf("the open cart: %+v", plan.Sets)
	}
	if line := sets["CartLine/Cart"]; line.Parent != cart.Key {
		t.Fatalf("lines of that cart: %+v", plan.Sets)
	}
	if option := sets["Option/Product"]; option.Parent != shownRows+"Product" {
		t.Fatalf("options of the products shown: %+v", plan.Sets)
	}
	if total := sets["CartLine/"]; len(total.Criteria) != 1 {
		t.Fatalf("rows of the total: %+v", plan.Sets)
	}
	for _, set := range plan.Sets {
		if set.Object == "Vat" {
			t.Fatal("constants only would read every row there is")
		}
	}
	if len(plan.Formulas) != 1 || plan.Queries["till/grid"].Object != "Product" {
		t.Fatalf("plan %+v", plan)
	}
	encoded, err := json.Marshal(plan)
	if err != nil || !strings.Contains(string(encoded), `"actions":{"till/grid/actionFlows":{"click":[`) {
		t.Fatalf("%v %s", err, encoded)
	}
}
