package formula

import "testing"

func TestSharedFormulaHelpers(t *testing.T) {
	values := Values{"cart": Record{"Total": 12.5}, "name": "Tea"}
	if got := Get(values, "cart", "Total"); got != 12.5 {
		t.Fatalf("Get %v", got)
	}
	if got := Add(2.0, 3.0); got != 5.0 {
		t.Fatalf("Add %v", got)
	}
	if got := Concat("a", "b"); got != "ab" {
		t.Fatalf("Concat %v", got)
	}
	if !Bool("TRUE") || Bool("FALSE") || Bool(nil) {
		t.Fatal("Bool truthiness")
	}
	if got := IfElse(true, func() any { return "yes" }, func() any { return "no" }); got != "yes" {
		t.Fatalf("IfElse %v", got)
	}
}
