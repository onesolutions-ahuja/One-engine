package engine

import (
	"context"
	"encoding/json"
	"testing"
)

func pageFormula(t *testing.T, scope, expression string) *binding {
	t.Helper()
	parsed, err := parseBinding(json.RawMessage(
		`{"kind":"expression","scope":"` + scope + `","expression":` + expression + `}`))
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

const productName = `{"kind":"reference","scope":"object","path":["Product","Name"],"raw":"Product.Name"}`
const productPrice = `{"kind":"call","name":"FORMAT","category":"universal","args":[
	{"kind":"reference","scope":"object","path":["Product","Price"],"raw":"Product.Price"},
	{"kind":"literal","value":"£0.00"}]}`

func TestPageFormulasReachTheirSettings(t *testing.T) {
	server, _ := sampleServer(t)
	session, err := server.services.Sessions.ValidateAccessToken(
		context.Background(), "cashier-access-token-0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	pkg := server.core.loader.all()[0]
	for key, parsed := range map[string]*binding{
		"home/grid/cardValue": pageFormula(t, "row", productPrice),
		"home/grid/badgeText": pageFormula(t, "row", `{"kind":"literal","value":"New"}`),
		"home/grid/label":     pageFormula(t, "", productName),
		"home/title/labelColor": pageFormula(t, "", `{"kind":"call","name":"IF","category":"universal","args":[
			{"kind":"reference","scope":"ThisPage","path":["ThisPage","dark","Value"],"raw":"ThisPage.dark.Value"},
			{"kind":"literal","value":"#fff"},{"kind":"literal","value":"#111"}]}`),
		"home/title/value": pageFormula(t, "", `{"kind":"call","name":"COUNTIFS","category":"data","args":[
			{"kind":"reference","scope":"object","path":["Product"],"raw":"Product"}]}`),
		"home/title/bad": pageFormula(t, "", `{"kind":"call","name":"NOSUCHFUNCTION","category":"universal","args":[]}`),
	} {
		pkg.functions.bindings[key] = parsed
	}
	pkg.pageBindings = indexPageBindings(pkg.functions.bindings)
	// The memory store has no field list, so the formula's field is named.
	shared := pkg.data.queriesByID["q1"]
	shared.Fields = append(shared.Fields, queryField{Field: "Price", RelationshipPath: []string{"Price"}})
	ctx := withRequestCache(context.Background())
	data, err := server.runPreload(ctx, session, pkg, pkg.data.preloadByPage["home"], nil)
	if err != nil {
		t.Fatal(err)
	}
	grid := data["home/grid"].(QueryResult)
	if len(grid.Records) != 2 {
		t.Fatalf("rows %v", grid.Records)
	}
	for _, record := range grid.Records {
		resolved := record[rowPropertiesKey].(map[string]Value)
		want := map[string]string{"Tea": "£2.50", "Cake": "£4.00"}[record["Name"].(string)]
		if resolved["cardValue"] != want || resolved["badgeText"] != "New" {
			t.Fatalf("row %v resolved %v, want %s", record["Name"], resolved, want)
		}
	}
	if data["home/grid/label"] != grid.Records[0]["Name"] {
		t.Fatalf("a normal setting reads the first row: %v", data["home/grid/label"])
	}
	if data["home/title/labelColor"] != "#111" {
		t.Fatalf("colour %v", data["home/title/labelColor"])
	}
	if data["home/title/bad"] != formulaErrorText {
		t.Fatalf("a broken formula must not fail the page: %v", data["home/title/bad"])
	}
	if _, sent := data["home/grid/filterFormula"]; sent {
		t.Fatal("a filter is not a value")
	}

	// A written Product refreshes the total and the rows, nothing else.
	noteWrittenObject(ctx, "Product")
	_, changed, err := server.changedDataFor(ctx, session, pkg, "home", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, sent := changed["home/title/value"]; !sent {
		t.Fatalf("total not refreshed: %v", changed)
	}
	if _, sent := changed["home/title/labelColor"]; sent {
		t.Fatal("an unrelated colour must not be sent again")
	}
	refreshed := changed["home/grid"].(QueryResult)
	if refreshed.Records[0][rowPropertiesKey] == nil {
		t.Fatal("refreshed rows lost their card values")
	}

	// A page value alone refreshes what reads it.
	ctx = withRequestCache(context.Background())
	_, changed, err = server.changedDataFor(ctx, session, pkg, "home",
		map[string]Value{"ThisPage.dark.Value": true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if changed["home/title/labelColor"] != "#fff" {
		t.Fatalf("page value change %v", changed)
	}
}

func TestListFormulaAndSessionParentRules(t *testing.T) {
	rows, ok := listRows([]Value{"Cash", Record{"Id": "r1", "Name": "Card"}})
	if !ok || len(rows) != 2 || rows[0]["__collectionValue"] != "Cash" || rows[1]["Id"] != "r1" {
		t.Fatalf("list rows %v", rows)
	}
	if _, ok := listRows("text"); ok {
		t.Fatal("text is not a list")
	}
	older := Record{"Id": "a", "CreatedAt": "2026-12-23T09:00:00Z"}
	newer := Record{"Id": "b", "CreatedAt": "2026-12-23T10:00:00Z"}
	if got := newestSessionParent([]Record{older, newer}); got != "b" {
		t.Fatalf("newest sale %q", got)
	}
	if got := newestSessionParent([]Record{older, {"Id": "c"}}); got != "" {
		t.Fatalf("an unclear sale must not be guessed: %q", got)
	}
	shared := &sharedQuery{Bindings: []string{"home/pay/actionFlows#event.click.1", "home/grid"}}
	if !shared.shownOn("home") || shared.shownOn("other") {
		t.Fatal("shownOn")
	}
	shared.Bindings = shared.Bindings[:1]
	if shared.shownOn("home") {
		t.Fatal("an action's own query must not run on page load")
	}
}

func TestPageTotalsRunOnceAndOnlyWhenShown(t *testing.T) {
	total := &sharedAggregate{Bindings: []string{"home/pay/actionFlows#event.click.1"}}
	if total.shownOn("home") {
		t.Fatal("an action's own total must not run on page load")
	}
	total.Bindings = append(total.Bindings, "home/sum/label#label.args0")
	if !total.shownOn("home") {
		t.Fatal("a shown total runs on page load")
	}
	session := Session{tenantID: "t", userID: "u"}
	page := AggregateQuery{ID: "a1", Object: "Cart", Function: AggregateCount,
		Criteria: []Criterion{{Field: "Status", RelationshipPath: []string{}, Operator: FilterEqual, Value: "Open"}}}
	formula := AggregateQuery{ID: "aggregate", Object: "Cart", Function: AggregateCount,
		Criteria: []Criterion{{Field: "Status", Operator: FilterEqual, Value: "Open"}}}
	if sharedAggregateCacheKey(session, page) != sharedAggregateCacheKey(session, formula) {
		t.Fatal("the page and its formulas must share one total")
	}
}

func TestInParallelRunsEachPartOnceAndSurvivesAPanic(t *testing.T) {
	done := make([]int, 50)
	inParallel(context.Background(), len(done), func(index int) {
		done[index]++
		if index == 7 {
			panic("broken part")
		}
	})
	for index, times := range done {
		if times != 1 {
			t.Fatalf("part %d ran %d times", index, times)
		}
	}
}
