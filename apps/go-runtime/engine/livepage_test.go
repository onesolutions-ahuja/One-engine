package engine

import (
	"reflect"
	"testing"
)

func TestLiveObjectsOfNamedComponents(t *testing.T) {
	pkg := &tenantPackage{}
	pkg.data.queriesByID = map[string]*sharedQuery{
		"q1": {Object: "Order", Bindings: []string{"home/orders/objectApiName", "home/count"}},
		"q2": {Object: "Product", Bindings: []string{"home/grid"}},
		"q3": {Object: "Table", Bindings: []string{"other/orders"}},
	}
	if got := pkg.liveObjects("home", []string{"orders"}); !reflect.DeepEqual(got, []string{"Order"}) {
		t.Fatalf("live objects = %v", got)
	}
	if got := pkg.liveObjects("home", nil); len(got) != 0 {
		t.Fatalf("nothing live = %v", got)
	}
}
