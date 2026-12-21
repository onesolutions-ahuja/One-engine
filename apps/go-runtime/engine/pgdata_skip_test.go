package engine

import (
	"bytes"
	"context"
	"errors"
	"log"
	"strings"
	"sync"
	"testing"
)

// captureLog redirects the standard logger for one test (tests in
// this package do not run in parallel).
func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buffer bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&buffer)
	t.Cleanup(func() { log.SetOutput(previous) })
	return &buffer
}

// fakeQuerier answers every query with the same rows.
type fakeQuerier struct {
	rows []map[string]any
	err  error
}

func (fake *fakeQuerier) query(ctx context.Context, sql string, args ...any) ([]map[string]any, error) {
	return fake.rows, fake.err
}

func (fake *fakeQuerier) exec(ctx context.Context, sql string, args ...any) (int64, error) {
	return 0, fake.err
}

func (fake *fakeQuerier) transaction(ctx context.Context, run func(tx querier) error) error {
	return run(fake)
}

// One field with unexpected metadata (new sql_type, unexpected
// column, bad field name) is skipped and logged; the object still
// loads and queries that do not need the field still work. Only a
// query/write that actually needs a skipped field fails, with the
// reason, as unavailable — not a whole-object 503 at load.
func TestNativeMetadataSkipsBadField(t *testing.T) {
	logged := captureLog(t)
	table := "md_object_" + strings.Repeat("a", 32)
	column := "f_" + strings.Repeat("b", 32)
	core := &engineCore{
		nativeMeta: &sync.Map{},
		database: &fakeQuerier{rows: []map[string]any{
			{"table_name": table, "field_api": "Name", "column_name": column, "sql_type": "text", "data_type": "text"},
			{"table_name": table, "field_api": "Price", "column_name": "", "sql_type": "numeric", "data_type": "currency"},
			{"table_name": table, "field_api": "Weird", "column_name": "", "sql_type": "jsonb", "data_type": "json"},
			{"table_name": table, "field_api": "BadCol", "column_name": "legacy_col", "sql_type": "text", "data_type": "text"},
			{"table_name": table, "field_api": "9Bad", "column_name": "", "sql_type": "text", "data_type": "text"},
		}},
	}
	native, err := core.nativeMetadata(context.Background(), "tnt_1", "Product")
	if err != nil {
		t.Fatalf("nativeMetadata with one bad field: %v", err)
	}
	if len(native.fields) != 2 || native.fields["Name"].columnName != column {
		t.Fatalf("usable fields = %+v, want Name and Price", native.fields)
	}
	if len(native.skipped) != 3 {
		t.Fatalf("skipped = %+v, want Weird, BadCol, 9Bad", native.skipped)
	}
	for _, want := range []string{"skipping native field", "field=Weird", `sql_type="jsonb"`, "field=BadCol"} {
		if !strings.Contains(logged.String(), want) {
			t.Fatalf("log %q missing %q", logged.String(), want)
		}
	}

	// A filter on a usable field still builds.
	builder := &sqlBuilder{}
	if _, err := native.filterSQL(
		&Filter{Operator: FilterGreater, Field: "Price", Value: 1.0}, builder, "tnt_1"); err != nil {
		t.Fatalf("filter on usable field: %v", err)
	}
	// A filter on a skipped field fails with the reason.
	_, err = native.filterSQL(
		&Filter{Operator: FilterEqual, Field: "Weird", Value: "x"}, &sqlBuilder{}, "tnt_1")
	var engineError *Error
	if !errors.As(err, &engineError) || engineError.Code != CodeUnavailable ||
		!strings.Contains(engineError.Message, "jsonb") {
		t.Fatalf("filter on skipped field err = %v, want unavailable naming the reason", err)
	}
	// A truly unknown field keeps the validation error.
	_, err = native.filterSQL(
		&Filter{Operator: FilterEqual, Field: "Nope", Value: "x"}, &sqlBuilder{}, "tnt_1")
	if !errors.As(err, &engineError) || engineError.Code != CodeValidation {
		t.Fatalf("filter on unknown field err = %v, want validation", err)
	}

	service := &dataService{core: core}
	session := Session{tenantID: "tnt_1", userID: "user-1"}
	// Explicitly requesting a skipped field fails; requesting a
	// formula-style field absent from native metadata does not
	// (it would fail later only if the database query fails).
	if _, err := service.queryPostgres(context.Background(), session,
		Query{Object: "Product"}, []string{"Name", "BadCol"}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("query requesting skipped field err = %v, want unavailable", err)
	}
	// Sorting / aggregating on a skipped field fails the same way.
	if _, err := service.queryPostgres(context.Background(), session,
		Query{Object: "Product", Sort: []SortField{{Field: "Weird"}}}, nil); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("sort on skipped field err = %v, want unavailable", err)
	}
	if _, err := service.aggregatePostgres(context.Background(), session,
		AggregateQuery{Object: "Product", Function: AggregateSum,
			ValueField: FieldRef{Field: "Weird"}}, nil); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("aggregate on skipped field err = %v, want unavailable", err)
	}
	// Writing a skipped field fails instead of silently dropping it.
	records := &recordService{core: core}
	err = records.writeNativeFields(context.Background(), core.database, native,
		"tnt_1", "rec-1", map[string]Value{"Weird": "x"})
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("write of skipped field err = %v, want unavailable", err)
	}
}
