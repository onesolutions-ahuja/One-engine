package engine

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// Expression-test filters: the Quidtill shapes that 503'd page data
// (smart_reports low stock, vendor_management correlated COUNTIFS /
// SUMIFS, smart_till_billing_mp page test) plus the const-false
// filter that bound a NUL sentinel into Postgres (smart_customers).

func expressionTestCore(t *testing.T, records map[string][]Record,
	deny map[string]bool) (*engineCore, Session) {
	t.Helper()
	loader := newPackageLoader(t.TempDir())
	rights := map[string]objectRights{}
	for _, object := range []string{
		"Product", "ProductVendor", "Purchase", "PurchaseLine",
		"CartLine", "Customer", "Category", "InventoryLocation",
		"StockAdjustment",
	} {
		rights[object] = objectRights{
			Create: true, Read: true, Edit: true, Delete: true,
			ViewAll: true, ModifyAll: true,
		}
	}
	pkg := &tenantPackage{
		app: App{TenantID: "tnt_1", AppID: "app_1", AppAPI: "TILL", Version: 1},
		data: dataPackage{Schema: packageSchema{Objects: map[string]schemaObject{
			"Product": {
				Fields: []string{"Name", "Active", "StockLevel", "ReorderLevel", "Category"},
				FieldDefinitions: []schemaFieldDefinition{
					{APIName: "Name", DataType: "text"},
					{APIName: "Active", DataType: "checkbox"},
					{APIName: "StockLevel", DataType: "number"},
					{APIName: "ReorderLevel", DataType: "number"},
					{APIName: "Category", DataType: "lookup", RelatedObject: "Category"},
					{APIName: "DoubleStock", DataType: "formula",
						FormulaExpression: "StockLevel * 2", FormulaReturnType: "number"},
				},
			},
			"Category": {
				Fields:           []string{"Name"},
				FieldDefinitions: []schemaFieldDefinition{{APIName: "Name", DataType: "text"}},
			},
		}}},
	}
	pkg.permissions = permissionsPackage{Roles: []role{{
		Name: "Admin", Objects: rights,
	}}}
	loader.snapshot.Store(&packageSnapshot{
		byTenantApp: map[string]*tenantPackage{"tnt_1/app_1": pkg},
		byTenantAPI: map[string]*tenantPackage{"tnt_1/TILL": pkg},
		versions:    map[string]*tenantPackage{},
	})
	core := &engineCore{
		loader: loader,
		memory: newMemoryState(&MemoryConfig{
			RolesByUser: map[string][]string{"tnt_1/user-1": {"Admin"}},
			Records:     records,
		}),
	}
	core.services = core.buildServices()
	core.services.Permissions = allowPermissions{deny: deny}
	session := Session{tenantID: "tnt_1", userID: "user-1", appAPI: "TILL"}
	return core, session
}

func convertTestFilter(t *testing.T, core *engineCore, session Session,
	object, raw string, values map[string]Value) *Filter {
	t.Helper()
	server := &Server{core: core, services: core.services}
	filter, err := server.convertFilter(context.Background(), object,
		json.RawMessage(raw), session, values)
	if err != nil {
		t.Fatalf("convertFilter(%s): %v", raw, err)
	}
	return filter
}

func queryIDs(t *testing.T, core *engineCore, session Session, query Query) ([]string, int64) {
	t.Helper()
	result, err := core.services.Data.Query(context.Background(), session, query)
	if err != nil {
		t.Fatalf("Query(%s): %v", query.Object, err)
	}
	ids := make([]string, 0, len(result.Records))
	for _, record := range result.Records {
		id, _ := record["Id"].(string)
		ids = append(ids, id)
	}
	return ids, result.Total
}

func lowStockFilter() string {
	blank := func(field string) string {
		return callJSON("BLANKVALUE",
			refJSON("object", "Product", field), litJSON("0"))
	}
	return `{"op":"and","children":[` +
		`{"op":"eq","field":"Active","relationshipPath":["Active"],"value":` + litJSON("true") + `},` +
		`{"op":"expression-test","expression":{"kind":"binary","operator":"<=","left":` +
		blank("StockLevel") + `,"right":` + blank("ReorderLevel") + `}}]}`
}

func TestExpressionTestFieldToField(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Product": {
			{"Id": "p-low", "Name": "Low", "Active": true, "StockLevel": 2.0, "ReorderLevel": 5.0},
			{"Id": "p-ok", "Name": "Ok", "Active": true, "StockLevel": 9.0, "ReorderLevel": 5.0},
			{"Id": "p-blank", "Name": "Blank", "Active": true},
			{"Id": "p-off", "Name": "Off", "Active": false, "StockLevel": 0.0, "ReorderLevel": 5.0},
		},
	}, nil)
	filter := convertTestFilter(t, core, session, "Product", lowStockFilter(), nil)
	ids, total := queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	// Blank stock and reorder both read as 0, so p-blank is low too.
	if strings.Join(ids, ",") != "p-blank,p-low" || total != 2 {
		t.Fatalf("low stock = %v total %d, want [p-blank p-low] total 2", ids, total)
	}
	// Pagination and total come from the matched set, not the page.
	page, total := queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter, Limit: 1, Offset: 1,
	})
	if strings.Join(page, ",") != "p-low" || total != 2 {
		t.Fatalf("low stock page 2 = %v total %d, want [p-low] total 2", page, total)
	}
}

func TestExpressionTestCorrelatedAggregates(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Product": {
			{"Id": "p-linked", "Name": "Linked", "Active": true},
			{"Id": "p-free", "Name": "Free", "Active": true},
		},
		"tnt_1/ProductVendor": {
			{"Id": "pv-1", "Product": "p-linked", "Vendor": "v-1"},
		},
		"tnt_1/Purchase": {
			{"Id": "po-open", "Status": "Sent"},
			{"Id": "po-done", "Status": "Sent"},
		},
		"tnt_1/PurchaseLine": {
			{"Id": "pl-1", "Purchase": "po-open", "Quantity": 10.0, "ReceivedQty": 4.0},
			{"Id": "pl-2", "Purchase": "po-done", "Quantity": 3.0, "ReceivedQty": 3.0},
		},
	}, nil)
	countIfs := callJSON("COUNTIFS",
		refJSON("variable", "ProductVendor"),
		refJSON("variable", "Product"), refJSON("object", "Product", "Id"),
		refJSON("variable", "Vendor"),
		refJSON("ThisPage", "ThisPage", "selVendor", "Value"))
	for _, test := range []struct {
		operator, want string
	}{
		{"=", "p-free"},   // vendor add-products: not linked yet
		{">", "p-linked"}, // vendor PO products: already linked
	} {
		raw := `{"op":"expression-test","expression":{"kind":"binary","operator":"` +
			test.operator + `","left":` + countIfs + `,"right":` + litJSON("0") + `}}`
		filter := convertTestFilter(t, core, session, "Product", raw,
			map[string]Value{"ThisPage.selVendor.Value": "v-1"})
		ids, _ := queryIDs(t, core, session, Query{
			Object: "Product", AllFields: true, Filter: filter,
		})
		if strings.Join(ids, ",") != test.want {
			t.Errorf("COUNTIFS %s 0 = %v, want [%s]", test.operator, ids, test.want)
		}
	}
	sumIfs := func(field string) string {
		return callJSON("SUMIFS",
			refJSON("variable", "PurchaseLine"),
			refJSON("variable", field),
			refJSON("variable", "Purchase"), refJSON("object", "Purchase", "Id"))
	}
	raw := `{"op":"expression-test","expression":{"kind":"binary","operator":">",` +
		`"left":{"kind":"binary","operator":"-","left":` + sumIfs("Quantity") +
		`,"right":` + sumIfs("ReceivedQty") + `},"right":` + litJSON("0") + `}}`
	filter := convertTestFilter(t, core, session, "Purchase", raw, nil)
	ids, _ := queryIDs(t, core, session, Query{
		Object: "Purchase", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "po-open" {
		t.Fatalf("outstanding purchase = %v, want [po-open]", ids)
	}
}

func TestExpressionTestPageOnlyFolds(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/CartLine": {
			{"Id": "cl-1", "Cart": "cart-1", "Status": "Open"},
			{"Id": "cl-2", "Cart": "cart-2", "Status": "Open"},
		},
	}, nil)
	raw := `{"op":"and","children":[` +
		`{"op":"eq","field":"Cart","relationshipPath":["Cart"],"value":` +
		refJSON("ThisPage", "ThisPage", "cart", "Value") + `},` +
		`{"op":"expression-test","expression":{"kind":"binary","operator":"<>","left":` +
		refJSON("ThisPage", "ThisPage", "cart", "Value") + `,"right":` + litJSON(`""`) + `}}]}`
	// No cart picked yet: the page test is false, no rows, no error.
	filter := convertTestFilter(t, core, session, "CartLine", raw, nil)
	if filterHasExpressionTest(filter) {
		t.Fatalf("page-only test was not folded: %+v", filter.Children[1])
	}
	ids, total := queryIDs(t, core, session, Query{
		Object: "CartLine", AllFields: true, Filter: filter,
	})
	if len(ids) != 0 || total != 0 {
		t.Fatalf("no cart = %v total %d, want none", ids, total)
	}
	filter = convertTestFilter(t, core, session, "CartLine", raw,
		map[string]Value{"ThisPage.cart.Value": "cart-1"})
	ids, _ = queryIDs(t, core, session, Query{
		Object: "CartLine", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "cl-1" {
		t.Fatalf("cart-1 lines = %v, want [cl-1]", ids)
	}
}

func TestConstFalseFilterHasNoSentinel(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Customer": {{"Id": "c-1", "Name": "Ada"}},
	}, nil)
	// smart_customers: ISBLANK(@ThisPage.ChId.Value) -> const false.
	raw := `{"op":"if","condition":` +
		callJSON("ISBLANK", refJSON("ThisPage", "ThisPage", "ChId", "Value")) +
		`,"then":{"op":"const","value":false},"else":{"op":"eq","field":"Id",` +
		`"relationshipPath":["Id"],"value":` +
		refJSON("ThisPage", "ThisPage", "ChId", "Value") + `}}`
	filter := convertTestFilter(t, core, session, "Customer", raw, nil)
	if filter.Operator != FilterConstFalse {
		t.Fatalf("const false filter = %+v, want FilterConstFalse", filter)
	}
	ids, total := queryIDs(t, core, session, Query{
		Object: "Customer", AllFields: true, Filter: filter,
	})
	if len(ids) != 0 || total != 0 {
		t.Fatalf("const false = %v total %d, want none", ids, total)
	}
	// The SQL form binds no parameter at all (the old "\x00never"
	// sentinel is what Postgres rejected as invalid UTF-8).
	native := &nativeObject{fields: map[string]nativeField{}}
	builder := &sqlBuilder{}
	sql, err := native.filterSQL(filter, builder, "tnt_1")
	if err != nil || sql != "false" || len(builder.args) != 0 {
		t.Fatalf("const false SQL = %q args %v err %v, want false with no args",
			sql, builder.args, err)
	}
	sql, err = native.filterSQL(&Filter{Operator: FilterConstTrue}, builder, "tnt_1")
	if err != nil || sql != "true" || len(builder.args) != 0 {
		t.Fatalf("const true SQL = %q args %v err %v", sql, builder.args, err)
	}
	if !matchesFilter(Record{"Id": "c-1"}, &Filter{Operator: FilterConstTrue}) ||
		matchesFilter(Record{"Id": "c-1"}, &Filter{Operator: FilterConstFalse}) {
		t.Fatal("matchesFilter const operators wrong")
	}
}

func TestExpressionTestNotAndOrPolarity(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Product": {
			{"Id": "p-low", "Name": "Low", "Active": true, "StockLevel": 1.0, "ReorderLevel": 5.0},
			{"Id": "p-ok", "Name": "Ok", "Active": true, "StockLevel": 9.0, "ReorderLevel": 5.0},
			{"Id": "p-off", "Name": "Off", "Active": false, "StockLevel": 9.0, "ReorderLevel": 5.0},
		},
	}, nil)
	expr := `{"kind":"binary","operator":"<=","left":` +
		refJSON("object", "Product", "StockLevel") + `,"right":` +
		refJSON("object", "Product", "ReorderLevel") + `}`
	// NOT(low stock): the relaxed candidate filter must admit rows
	// the test rejects, or p-ok/p-off would never be candidates.
	raw := `{"op":"not","child":{"op":"expression-test","expression":` + expr + `}}`
	filter := convertTestFilter(t, core, session, "Product", raw, nil)
	ids, _ := queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "p-off,p-ok" {
		t.Fatalf("NOT low stock = %v, want [p-off p-ok]", ids)
	}
	// Inactive OR low stock.
	raw = `{"op":"or","children":[` +
		`{"op":"eq","field":"Active","relationshipPath":["Active"],"value":` + litJSON("false") + `},` +
		`{"op":"expression-test","expression":` + expr + `}]}`
	filter = convertTestFilter(t, core, session, "Product", raw, nil)
	ids, _ = queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "p-low,p-off" {
		t.Fatalf("inactive or low = %v, want [p-low p-off]", ids)
	}
}

func TestExpressionTestBareFieldFormulaAndLookup(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Category": {{"Id": "cat-1", "Name": "Drinks"}},
		"tnt_1/Product": {
			{"Id": "p-1", "Name": "Tea", "Active": true, "StockLevel": 3.0, "Category": "cat-1"},
			{"Id": "p-2", "Name": "Cake", "Active": true, "StockLevel": 1.0, "Category": "cat-1"},
		},
	}, nil)
	// Bare @DoubleStock (a formula field) > 4: only p-1 (3*2).
	raw := `{"op":"expression-test","expression":{"kind":"binary","operator":">","left":` +
		refJSON("variable", "DoubleStock") + `,"right":` + litJSON("4") + `}}`
	filter := convertTestFilter(t, core, session, "Product", raw, nil)
	ids, _ := queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "p-1" {
		t.Fatalf("DoubleStock > 4 = %v, want [p-1]", ids)
	}
	// @Product.Category.Name = "Drinks" reads through the lookup.
	raw = `{"op":"expression-test","expression":{"kind":"binary","operator":"=","left":` +
		refJSON("object", "Product", "Category", "Name") + `,"right":` + litJSON(`"Drinks"`) + `}}`
	filter = convertTestFilter(t, core, session, "Product", raw, nil)
	ids, _ = queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	if strings.Join(ids, ",") != "p-1,p-2" {
		t.Fatalf("category name test = %v, want [p-1 p-2]", ids)
	}
}

func TestExpressionTestUnreadableFieldReadsBlank(t *testing.T) {
	core, session := expressionTestCore(t, map[string][]Record{
		"tnt_1/Product": {
			{"Id": "p-low", "Name": "Low", "Active": true, "StockLevel": 2.0, "ReorderLevel": 5.0},
			{"Id": "p-ok", "Name": "Ok", "Active": true, "StockLevel": 9.0, "ReorderLevel": 5.0},
		},
	}, map[string]bool{"Product.StockLevel": true})
	filter := convertTestFilter(t, core, session, "Product", lowStockFilter(), nil)
	ids, _ := queryIDs(t, core, session, Query{
		Object: "Product", AllFields: true, Filter: filter,
	})
	// StockLevel unreadable reads as blank -> 0 <= 5 for both rows;
	// the real values must not decide (or leak through) the test.
	if strings.Join(ids, ",") != "p-low,p-ok" {
		t.Fatalf("unreadable stock = %v, want both rows", ids)
	}
}

func TestRelationshipFilterConverterShape(t *testing.T) {
	core, session := expressionTestCore(t, nil, nil)
	// data.json: field is the lookup, path ends with the related
	// field (ProductLocation.Location.Code = "STORE1", the query
	// behind smart_till_billing_mp's 500 once expression-tests
	// stopped aborting its conversion).
	filter := convertTestFilter(t, core, session, "ProductLocation",
		`{"op":"eq","field":"Location","relationshipPath":["Location","Code"],`+
			`"value":`+litJSON(`"STORE1"`)+`}`, nil)
	if filter.Field != "Code" || len(filter.RelationshipPath) != 1 ||
		filter.RelationshipPath[0] != "Location" || filter.Value != "STORE1" {
		t.Fatalf("relationship filter = %+v, want Code via [Location]", filter)
	}
	// Direct fields keep their shape.
	filter = convertTestFilter(t, core, session, "Product",
		`{"op":"eq","field":"Active","relationshipPath":["Active"],"value":`+
			litJSON("true")+`}`, nil)
	if filter.Field != "Active" || len(filter.RelationshipPath) != 0 {
		t.Fatalf("direct filter = %+v, want Active with no path", filter)
	}
	// The SQL lookup cast is uuid-guarded: a lookup holding a code
	// reads blank instead of failing the cast.
	native := &nativeObject{fields: map[string]nativeField{}}
	builder := &sqlBuilder{}
	sql, err := native.filterSQL(&Filter{
		Operator: FilterEqual, Field: "Code",
		RelationshipPath: []string{"Location"}, Value: "STORE1",
	}, builder, "tnt_1")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "CASE WHEN md_record_field") ||
		!strings.Contains(sql, "~ '^[0-9a-fA-F-]{36}$'") {
		t.Fatalf("relationship SQL not uuid-guarded: %s", sql)
	}
}

func TestSanitizePostgresArgsStripsNUL(t *testing.T) {
	args := []any{
		"a\x00b", "clean", 42, []string{"x\x00", "y"},
		[]any{"p\x00q"}, map[string]any{"Name": "r\x00s"},
		[]byte("bin\x00ary"),
	}
	cleaned := sanitizePostgresArgs(args)
	if cleaned[0] != "ab" || cleaned[1] != "clean" || cleaned[2] != 42 {
		t.Fatalf("scalar args = %v", cleaned[:3])
	}
	if got := cleaned[3].([]string); got[0] != "x" || got[1] != "y" {
		t.Fatalf("[]string arg = %v", got)
	}
	if got := cleaned[4].([]any); got[0] != "pq" {
		t.Fatalf("[]any arg = %v", got)
	}
	if got := cleaned[5].(map[string]any); got["Name"] != "rs" {
		t.Fatalf("map arg = %v", got)
	}
	// bytea keeps its NUL; the caller's slices are not mutated.
	if string(cleaned[6].([]byte)) != "bin\x00ary" {
		t.Fatalf("[]byte arg = %q", cleaned[6])
	}
	if args[0] != "a\x00b" || args[3].([]string)[0] != "x\x00" {
		t.Fatal("sanitize mutated the caller's args")
	}
}
