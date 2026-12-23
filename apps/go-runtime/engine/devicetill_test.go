package engine

import (
	"net/http/httptest"
	"testing"
)

// What the client says about till, session and address is never believed.
func TestServerKnownPageValues(t *testing.T) {
	core, _ := stepsTestCore()
	server := &Server{core: core}
	session := Session{tenantID: "tenant-1", userID: "user-1", familyID: "family-1"}
	request := httptest.NewRequest("POST", "/", nil)
	request.RemoteAddr = "10.0.0.9:1234"
	request.Header.Set("User-Agent", "till-app")
	values := server.fillPageValues(request.Context(), request, session, map[string]Value{
		"ThisPage.Till.Id": "forged",
		"ThisPage": map[string]any{
			"Till":    map[string]any{"Id": "forged"},
			"Session": map[string]any{"Id": "forged"},
			"Device":  map[string]any{"Key": "short", "Ip": "1.1.1.1"},
			"CashBox": map[string]any{"Value": "5"},
		},
	})
	read := func(path ...string) Value {
		value, _ := nestedValue(values, append([]string{"ThisPage"}, path...))
		return value
	}
	for _, check := range []struct {
		path []string
		want Value
	}{
		{[]string{"Till", "Id"}, ""}, {[]string{"Session", "Id"}, "family-1"},
		{[]string{"Device", "Key"}, ""}, {[]string{"Device", "Ip"}, "10.0.0.9"},
		{[]string{"Device", "Agent"}, "till-app"}, {[]string{"CashBox", "Value"}, "5"},
	} {
		if got := read(check.path...); got != check.want {
			t.Errorf("%v = %v, want %v", check.path, got, check.want)
		}
	}
	if _, kept := values["ThisPage.Till.Id"]; kept {
		t.Error("the flat spelling of a till is dropped too")
	}
}
