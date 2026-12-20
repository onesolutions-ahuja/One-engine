package engine

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

// pairMirrorScreen pairs a CustomerDisplay screen with Till 1 and
// returns its screen key (device key) and mirror key.
func pairMirrorScreen(t *testing.T, server *Server, token string) (string, string) {
	t.Helper()
	handler := server.Handler()
	_, start := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "screen-device-key-0123456789"})
	status, screen := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": start["code"], "deviceKey": "till-device-key-0123456789",
			"appId": "TILL", "pageApiName": "CustomerDisplay", "name": "Counter"})
	if status != http.StatusOK {
		t.Fatalf("approve %d %v", status, screen)
	}
	_, paired := requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": start["poll"]})
	if paired["status"] != "paired" || paired["mirrorKey"] != "till-device-key-0123456789" {
		t.Fatalf("paired %v", paired)
	}
	return "screen-device-key-0123456789", "till-device-key-0123456789"
}

func TestScreenMirrorSessionTabValueRunFlow(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	_, mirrorKey := pairMirrorScreen(t, server, token)
	sale := "77777777-7777-4777-8777-777777777777"

	// Nothing reported yet: empty, not an error.
	status, answer := requestJSON(t, handler, "POST", "/api/go/screens/current-session", token,
		map[string]any{"mirrorKey": mirrorKey})
	if status != http.StatusOK || answer["sessionId"] != "" {
		t.Fatalf("current empty %d %v", status, answer)
	}
	// Till reports its sale, tab, value and Sub run.
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/session", token,
		map[string]any{"deviceKey": mirrorKey, "sessionId": sale})
	if status != http.StatusOK || answer["ok"] != true {
		t.Fatalf("session %d %v", status, answer)
	}
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/tab", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "Main", "tab": 2})
	if status != http.StatusOK || answer["screens"] != float64(1) {
		t.Fatalf("tab %d %v", status, answer)
	}
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/value", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay",
			"component": "Cart", "property": "Value", "value": 12.5})
	if status != http.StatusOK || answer["screens"] != float64(1) {
		t.Fatalf("value %d %v", status, answer)
	}
	for run := 1; run <= 2; run++ {
		status, answer = requestJSON(t, handler, "POST", "/api/go/screens/run", token,
			map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "sub": "PlayLoop"})
		if status != http.StatusOK || answer["screens"] != float64(1) {
			t.Fatalf("run %d: %d %v", run, status, answer)
		}
	}
	// A page no screen shows counts 0, still stored.
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/tab", token,
		map[string]any{"deviceKey": mirrorKey, "page": "Kitchen", "multiPage": "Main", "tab": 0})
	if status != http.StatusOK || answer["screens"] != float64(0) {
		t.Fatalf("tab unseen page %d %v", status, answer)
	}
	// The screen polls everything back, keys lower-cased.
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/current-session", token,
		map[string]any{"mirrorKey": mirrorKey})
	if status != http.StatusOK || answer["sessionId"] != sale {
		t.Fatalf("current %d %v", status, answer)
	}
	tabs, _ := answer["tabs"].(map[string]any)
	values, _ := answer["values"].(map[string]any)
	runs, _ := answer["runs"].(map[string]any)
	if tabs["customerdisplay|main"] != float64(2) || tabs["kitchen|main"] != float64(0) {
		t.Fatalf("tabs %v", tabs)
	}
	if values["customerdisplay|cart|value"] != 12.5 {
		t.Fatalf("values %v", values)
	}
	if runs["customerdisplay|playloop"] != float64(2) {
		t.Fatalf("runs %v", runs)
	}
	// Invalid mirror key answers empty (main), never an error.
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/current-session", token,
		map[string]any{"mirrorKey": "short"})
	if status != http.StatusOK || answer["sessionId"] != "" {
		t.Fatalf("current invalid key %d %v", status, answer)
	}
	// Null value stores "" exactly as main.
	requestJSON(t, handler, "POST", "/api/go/screens/value", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay",
			"component": "Cart", "property": "Value", "value": nil})
	_, answer = requestJSON(t, handler, "POST", "/api/go/screens/current-session", token,
		map[string]any{"mirrorKey": mirrorKey})
	values, _ = answer["values"].(map[string]any)
	if values["customerdisplay|cart|value"] != "" {
		t.Fatalf("null value %v", values)
	}
}

func TestScreenMirrorAuthAndValidationFailures(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	screenKey, mirrorKey := pairMirrorScreen(t, server, token)

	// Signed-in required on every mirror route.
	for _, route := range []string{"session", "current-session", "tab", "value", "run", "corner"} {
		status, _ := requestJSON(t, handler, "POST", "/api/go/screens/"+route, "",
			map[string]any{"deviceKey": mirrorKey, "mirrorKey": mirrorKey, "screenKey": screenKey})
		if status != http.StatusUnauthorized {
			t.Fatalf("%s without token status %d", route, status)
		}
		status, _ = requestJSON(t, handler, "POST", "/api/go/screens/"+route, "wrong-token-0123456789abcdef0123",
			map[string]any{"deviceKey": mirrorKey, "mirrorKey": mirrorKey, "screenKey": screenKey})
		if status == http.StatusOK {
			t.Fatalf("%s with wrong token ok", route)
		}
	}
	cases := []struct {
		route string
		body  map[string]any
		error string
	}{
		{"session", map[string]any{"deviceKey": "short", "sessionId": "77777777-7777-4777-8777-777777777777"},
			"This device has no valid device key"},
		{"session", map[string]any{"deviceKey": mirrorKey, "sessionId": "not-a-uuid"},
			"Invalid page session"},
		{"tab", map[string]any{"deviceKey": mirrorKey, "page": "1Bad", "multiPage": "Main", "tab": 1},
			"Choose the page"},
		{"tab", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "1Bad", "tab": 1},
			"Choose the MultiPage"},
		{"tab", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "Main", "tab": "2"},
			"Choose a tab number"},
		{"tab", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "Main", "tab": 1.5},
			"Choose a tab number"},
		{"tab", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "Main", "tab": 10000},
			"Choose a tab number"},
		{"value", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "component": "1Bad", "property": "Value", "value": "x"},
			"Choose the component"},
		{"value", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "component": "Cart", "property": "Value1", "value": "x"},
			"Choose the property"},
		{"value", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "component": "Cart", "property": "Value",
			"value": map[string]any{"nested": true}},
			"A value must be text, a number or TRUE/FALSE"},
		{"value", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "component": "Cart", "property": "Value",
			"value": strings.Repeat("x", 20001)},
			"This value is too long for another screen"},
		{"run", map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "sub": "1Bad"},
			"Choose the Sub"},
		{"corner", map[string]any{"screenKey": screenKey, "mirrorKey": "short"},
			"This screen follows no device"},
		{"corner", map[string]any{"screenKey": "short", "mirrorKey": mirrorKey},
			"This screen has no valid device key"},
	}
	for _, testCase := range cases {
		status, answer := requestJSON(t, handler, "POST", "/api/go/screens/"+testCase.route, token, testCase.body)
		if status != http.StatusBadRequest || answer["error"] != testCase.error {
			t.Fatalf("%s %v: %d %v, want %q", testCase.route, testCase.body, status, answer, testCase.error)
		}
	}
}

func TestScreenMirrorCornerCode(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	screenKey, mirrorKey := pairMirrorScreen(t, server, token)

	status, answer := requestJSON(t, handler, "POST", "/api/go/screens/corner", token,
		map[string]any{"screenKey": screenKey, "mirrorKey": mirrorKey})
	if status != http.StatusOK {
		t.Fatalf("corner %d %v", status, answer)
	}
	code, _ := answer["code"].(string)
	if len(code) != 4 || answer["device"] != "Till 1" {
		t.Fatalf("corner answer %v", answer)
	}
	if seconds, _ := answer["secondsLeft"].(float64); seconds < 1 || seconds > 60 {
		t.Fatalf("secondsLeft %v", answer)
	}
	// Stable within the minute, matches the HMAC formula.
	_, again := requestJSON(t, handler, "POST", "/api/go/screens/corner", token,
		map[string]any{"screenKey": screenKey, "mirrorKey": mirrorKey})
	if again["code"] != code {
		t.Fatalf("corner changed within minute %v vs %v", code, again)
	}
	device := server.core.memoryScreenDevices["tnt_1\x00"+mirrorKey]
	if device == nil || device.cornerSecret == "" {
		t.Fatal("corner secret not stored")
	}
	if want := cornerCodeFor(device.cornerSecret, time.Now().Unix()/60); want != code &&
		cornerCodeFor(device.cornerSecret, time.Now().Unix()/60-1) != code {
		t.Fatalf("corner code %q, formula %q", code, want)
	}
	// Another screen key may not read it: 403 exact message.
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/corner", token,
		map[string]any{"screenKey": "other-screen-key-0123456789", "mirrorKey": mirrorKey})
	if status != http.StatusForbidden || answer["error"] != "Only a paired screen shows its code" {
		t.Fatalf("corner other screen %d %v", status, answer)
	}
	// After revoke (expiry of the pairing) the code is gone too.
	_, list := requestJSON(t, handler, "POST", "/api/go/screens/list", token,
		map[string]any{"deviceKey": mirrorKey})
	screens, _ := list["screens"].([]any)
	screen, _ := screens[0].(map[string]any)
	requestJSON(t, handler, "POST", "/api/go/screens/revoke", token,
		map[string]any{"id": screen["id"], "deviceKey": mirrorKey})
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/corner", token,
		map[string]any{"screenKey": screenKey, "mirrorKey": mirrorKey})
	if status != http.StatusForbidden || answer["error"] != "Only a paired screen shows its code" {
		t.Fatalf("corner after revoke %d %v", status, answer)
	}
	// And the revoked screen no longer counts as showing the page.
	_, answer = requestJSON(t, handler, "POST", "/api/go/screens/tab", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "multiPage": "Main", "tab": 1})
	if answer["screens"] != float64(0) {
		t.Fatalf("tab after revoke %v", answer)
	}
}

func TestScreenMirrorValueCapAndRunWrap(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	_, mirrorKey := pairMirrorScreen(t, server, token)
	device := server.core.memoryDevice("tnt_1", mirrorKey)
	for index := 0; index < 200; index++ {
		device.pageValues["page|component"+strings.Repeat("x", index%5)+"|value"+string(rune('a'+index%26))+string(rune('0'+index/26))] = index
	}
	// New key past 200 starts the list again (main).
	requestJSON(t, handler, "POST", "/api/go/screens/value", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay",
			"component": "Cart", "property": "Value", "value": "fresh"})
	if len(device.pageValues) != 1 || device.pageValues["customerdisplay|cart|value"] != "fresh" {
		t.Fatalf("value cap reset %v", device.pageValues)
	}
	// Run counter wraps at 1,000,000 (main %1000000+1).
	device.pageRuns["customerdisplay|playloop"] = 1000000
	requestJSON(t, handler, "POST", "/api/go/screens/run", token,
		map[string]any{"deviceKey": mirrorKey, "page": "CustomerDisplay", "sub": "PlayLoop"})
	if device.pageRuns["customerdisplay|playloop"] != 1 {
		t.Fatalf("run wrap %v", device.pageRuns)
	}
}
