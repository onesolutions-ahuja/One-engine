package engine

import (
	"os"
	"path/filepath"
	"testing"
)

// The converter's own sample package (docs/go-publish/sample, kept in step
// with the converter by its drift test) must load. PublishGO v775 failed to
// load because data.json's fieldDefinitions is {<Field>: def}, not a list.
func TestConverterSamplePackageLoads(t *testing.T) {
	sample := filepath.Join("..", "..", "..", "docs", "go-publish", "sample")
	if _, err := os.Stat(filepath.Join(sample, "data.json")); err != nil {
		t.Skip("converter sample not present")
	}
	dir := t.TempDir()
	for _, name := range []string{"manifest.json", "ui.json", "data.json", "functions.json", "permissions.json"} {
		content, err := os.ReadFile(filepath.Join(sample, name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	pkg, err := loadPackage(dir, "tnt_1", "app_1", 1)
	if err != nil {
		t.Fatalf("converter sample package does not load: %v", err)
	}
	if pkg == nil {
		t.Fatal("no package")
	}
}

func TestFieldDefinitionsContractShapes(t *testing.T) {
	var object schemaObject
	data := []byte(`{"fields":["Status"],"fieldDefinitions":{"Status":{"dataType":"Picklist",
	 "picklistRestricted":true,"picklistValues":[{"value":"Open","sortOrder":2},{"value":"Draft","sortOrder":1}]},
	 "Total":{"dataType":"Rollup","rollup":{"childObject":"Line","relationshipField":"Bill","operation":"SUM","sourceField":"Amount"}}}}`)
	if err := object.UnmarshalJSON(data); err != nil {
		t.Fatal(err)
	}
	if len(object.FieldDefinitions) != 2 {
		t.Fatalf("definitions %d", len(object.FieldDefinitions))
	}
	status, total := object.FieldDefinitions[0], object.FieldDefinitions[1]
	if status.APIName != "Status" || len(status.PicklistValues) != 2 || status.PicklistValues[0] != "Draft" {
		t.Fatalf("picklist %+v", status)
	}
	if total.APIName != "Total" || total.RollupChildObject != "Line" || total.RollupOperation != "SUM" {
		t.Fatalf("rollup %+v", total)
	}
}
