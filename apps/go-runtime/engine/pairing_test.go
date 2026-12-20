package engine

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// pairingServer is a memory-mode server with a Cashier, a
// NamedDevice record and a guest user, for pairing/guest tests.
func pairingServer(t *testing.T) (*Server, string) {
	t.Helper()
	root := t.TempDir()
	versionDir := filepath.Join(root, "tenants", "tnt_1", "apps", "app_1", "versions", "1")
	if err := os.MkdirAll(versionDir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"manifest.json", "ui.json", "functions.json", "data.json", "permissions.json"} {
		content, err := os.ReadFile(filepath.Join("testdata", "sample", name))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(versionDir, name), content, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	server, err := NewServer(context.Background(), Config{
		TenantRoot: root,
		Memory: &MemoryConfig{
			Users: []MemoryUser{
				{
					AccessToken: "cashier-access-token-0123456789abcdef", RefreshToken: "cashier-refresh-token-0123456789abcdef",
					TenantID: "tnt_1", UserID: "22222222-2222-4222-8222-222222222222",
					DisplayName: "Cashier", Email: "cashier@example.test",
				},
				{
					TenantID: "tnt_1", UserID: "33333333-3333-4333-8333-333333333333",
					DisplayName: "Guest · Table 1", Guest: true,
					Email: "guest-44444444-4444-4444-8444-444444444444@till.guest.invalid",
				},
			},
			RolesByUser: map[string][]string{"tnt_1/22222222-2222-4222-8222-222222222222": {"Cashier"}},
			Records: map[string][]Record{
				"tnt_1/NamedDevice": {
					{"Id": "55555555-5555-4555-8555-555555555555", "Name": "Till 1", "DeviceId": "till-device-key-0123456789"},
				},
			},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if server.LoadError() != nil {
		t.Fatalf("sample package did not load: %v", server.LoadError())
	}
	return server, "cashier-access-token-0123456789abcdef"
}

func TestPairingCreateApprovePollResumeRevoke(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()

	status, start := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "screen-device-key-0123456789"})
	if status != http.StatusOK {
		t.Fatalf("start status %d body %v", status, start)
	}
	code, _ := start["code"].(string)
	poll, _ := start["poll"].(string)
	if len(code) != 4 || len(poll) != 43 {
		t.Fatalf("start code/poll %q %q", code, poll)
	}
	// Waiting before approval.
	status, answer := requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": poll})
	if status != http.StatusOK || answer["status"] != "waiting" {
		t.Fatalf("poll waiting %d %v", status, answer)
	}
	// Wrong code.
	wrong := "0000"
	if code == wrong {
		wrong = "0001"
	}
	status, answer = requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": wrong, "deviceKey": "till-device-key-0123456789",
			"appId": "TILL", "pageApiName": "CustomerDisplay"})
	if status != http.StatusBadRequest || answer["error"] != "That code is wrong or has expired. Check the code on the screen" {
		t.Fatalf("approve wrong %d %v", status, answer)
	}
	// Approve.
	status, screen := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": code, "deviceKey": "till-device-key-0123456789",
			"appId": "TILL", "pageApiName": "CustomerDisplay", "name": "Counter"})
	if status != http.StatusOK || screen["name"] != "Counter" || screen["appId"] != "TILL" {
		t.Fatalf("approve %d %v", status, screen)
	}
	screenID, _ := screen["id"].(string)
	// Poll collects key + session once.
	status, paired := requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": poll})
	if status != http.StatusOK || paired["status"] != "paired" || paired["pageApiName"] != "CustomerDisplay" {
		t.Fatalf("poll paired %d %v", status, paired)
	}
	key, _ := paired["key"].(string)
	if len(key) != 43 || paired["access_token"] == "" || paired["refresh_token"] == "" {
		t.Fatalf("paired key/tokens %v", paired)
	}
	status, answer = requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": poll})
	if answer["status"] != "expired" {
		t.Fatalf("second poll %d %v", status, answer)
	}
	// Resume with the key.
	status, resumed := requestJSON(t, handler, "POST", "/api/go/auth/screen/resume", "",
		map[string]any{"key": key})
	if status != http.StatusOK || resumed["appId"] != "TILL" || resumed["access_token"] == "" {
		t.Fatalf("resume %d %v", status, resumed)
	}
	// List + rename + revoke (Security manage via Cashier? no:
	// device owner path).
	status, list := requestJSON(t, handler, "POST", "/api/go/screens/list", token,
		map[string]any{"deviceKey": "till-device-key-0123456789"})
	if status != http.StatusOK {
		t.Fatalf("list %d %v", status, list)
	}
	screens, _ := list["screens"].([]any)
	if len(screens) != 1 {
		t.Fatalf("list screens %v", list)
	}
	status, renamed := requestJSON(t, handler, "POST", "/api/go/screens/rename", token,
		map[string]any{"id": screenID, "name": "Kitchen", "deviceKey": "till-device-key-0123456789"})
	if status != http.StatusOK || renamed["renamed"] != true {
		t.Fatalf("rename %d %v", status, renamed)
	}
	status, revoked := requestJSON(t, handler, "POST", "/api/go/screens/revoke", token,
		map[string]any{"id": screenID, "deviceKey": "till-device-key-0123456789"})
	if status != http.StatusOK || revoked["revoked"] != true {
		t.Fatalf("revoke %d %v", status, revoked)
	}
	// Key dead after revoke.
	status, answer = requestJSON(t, handler, "POST", "/api/go/auth/screen/resume", "",
		map[string]any{"key": key})
	if status != http.StatusGone || answer["error"] != screenGoneMessage {
		t.Fatalf("resume after revoke %d %v", status, answer)
	}
}

func TestPairingCodeExpiry(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	_, start := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "screen-device-key-0123456789"})
	code, _ := start["code"].(string)
	poll, _ := start["poll"].(string)
	server.core.pairingMu.Lock()
	for _, pairing := range server.core.memoryPairings {
		pairing.codeExpiresAt = time.Now().Add(-time.Minute)
	}
	server.core.pairingMu.Unlock()
	_, answer := requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": poll})
	if answer["status"] != "expired" {
		t.Fatalf("expired poll %v", answer)
	}
	status, answer := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": code, "deviceKey": "till-device-key-0123456789",
			"appId": "TILL", "pageApiName": "CustomerDisplay"})
	if status != http.StatusBadRequest ||
		answer["error"] != "That code is wrong or has expired. Check the code on the screen" {
		t.Fatalf("expired approve %d %v", status, answer)
	}
	// Invalid screen key.
	status, answer = requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "short"})
	if status != http.StatusBadRequest || answer["error"] != "This screen has no valid device key" {
		t.Fatalf("bad screen key %d %v", status, answer)
	}
}

func TestGuestOpenMemoryAndInvalidToken(t *testing.T) {
	server, _ := pairingServer(t)
	handler := server.Handler()
	secret := strings.Repeat("a", 43)
	id := "66666666-6666-4666-8666-666666666666"
	server.core.memoryGuestLinks[id] = &memoryGuestLink{
		id: id, tenantID: "tnt_1", appID: "TILL", objectAPI: "Table",
		recordID:   "44444444-4444-4444-8444-444444444444",
		userID:     "33333333-3333-4333-8333-333333333333",
		secretHash: tokenFingerprint(secret), enabled: true, page: "GuestMenu",
	}
	token := strings.ReplaceAll(id, "-", "") + "." + secret
	status, answer := requestJSON(t, handler, "POST", "/api/go/auth/guest/open", "",
		map[string]any{"token": token})
	if status != http.StatusOK || answer["appId"] != "TILL" || answer["pageApiName"] != "GuestMenu" ||
		answer["recordId"] != "44444444-4444-4444-8444-444444444444" ||
		answer["objectApiName"] != "Table" || answer["access_token"] == "" {
		t.Fatalf("guest open %d %v", status, answer)
	}
	// Guest access off: 423 exact message.
	server.core.memoryGuestLinks[id].enabled = false
	status, answer = requestJSON(t, handler, "POST", "/api/go/auth/guest/open", "",
		map[string]any{"token": token})
	if status != 423 || answer["error"] != guestAccessOffMessage {
		t.Fatalf("guest off %d %v", status, answer)
	}
	server.core.memoryGuestLinks[id].enabled = true
	// Wrong secret and malformed token: 410 exact message.
	for _, bad := range []string{
		strings.ReplaceAll(id, "-", "") + "." + strings.Repeat("b", 43),
		"not-a-token", "",
	} {
		status, answer = requestJSON(t, handler, "POST", "/api/go/auth/guest/open", "",
			map[string]any{"token": bad})
		if status != http.StatusGone || answer["error"] != guestLinkGoneMessage {
			t.Fatalf("guest bad token %q: %d %v", bad, status, answer)
		}
	}
}

func TestGuestPairingApproveMemory(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	secret := strings.Repeat("a", 43)
	id := "66666666-6666-4666-8666-666666666666"
	server.core.memoryGuestLinks[id] = &memoryGuestLink{
		id: id, tenantID: "tnt_1", appID: "TILL", objectAPI: "Table",
		recordID:   "44444444-4444-4444-8444-444444444444",
		userID:     "33333333-3333-4333-8333-333333333333",
		secretHash: tokenFingerprint(secret), enabled: true, page: "GuestMenu",
	}
	_, start := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "tablet-device-key-0123456789"})
	code, _ := start["code"].(string)
	poll, _ := start["poll"].(string)
	status, screen := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": code, "appId": "TILL",
			"guestRecordId": "44444444-4444-4444-8444-444444444444"})
	if status != http.StatusOK || screen["pageApiName"] != "GuestMenu" {
		t.Fatalf("guest approve %d %v", status, screen)
	}
	status, paired := requestJSON(t, handler, "POST", "/api/go/auth/screen/poll", "",
		map[string]any{"poll": poll})
	if status != http.StatusOK || paired["status"] != "paired" || paired["access_token"] == "" {
		t.Fatalf("guest poll %d %v", status, paired)
	}
	key, _ := paired["key"].(string)
	status, resumed := requestJSON(t, handler, "POST", "/api/go/auth/screen/resume", "",
		map[string]any{"key": key})
	if status != http.StatusOK || resumed["pageApiName"] != "GuestMenu" {
		t.Fatalf("guest resume %d %v", status, resumed)
	}
	// Guest access off stops resume with 423.
	server.core.memoryGuestLinks[id].enabled = false
	status, answer := requestJSON(t, handler, "POST", "/api/go/auth/screen/resume", "",
		map[string]any{"key": key})
	if status != 423 || answer["error"] != guestAccessOffMessage {
		t.Fatalf("guest resume off %d %v", status, answer)
	}
}

func TestGuestOpenRateLimit(t *testing.T) {
	server, _ := pairingServer(t)
	handler := server.Handler()
	for attempt := 1; attempt <= guestOpenLimit; attempt++ {
		status, _ := requestJSON(t, handler, "POST", "/api/go/auth/guest/open", "",
			map[string]any{"token": "bad"})
		if status != http.StatusGone {
			t.Fatalf("attempt %d status %d, want 410", attempt, status)
		}
	}
	status, answer := requestJSON(t, handler, "POST", "/api/go/auth/guest/open", "",
		map[string]any{"token": "bad"})
	if status != http.StatusTooManyRequests || answer["error"] != rateLimitMessage {
		t.Fatalf("31st guest open %d %v", status, answer)
	}
}

func TestScreenStartRateLimit(t *testing.T) {
	server, _ := pairingServer(t)
	handler := server.Handler()
	for attempt := 1; attempt <= screenStartLimit; attempt++ {
		status, _ := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
			map[string]any{"screenKey": "screen-device-key-0123456789"})
		if status != http.StatusOK {
			t.Fatalf("attempt %d status %d, want 200", attempt, status)
		}
	}
	status, answer := requestJSON(t, handler, "POST", "/api/go/auth/screen/start", "",
		map[string]any{"screenKey": "screen-device-key-0123456789"})
	if status != http.StatusTooManyRequests || answer["error"] != screenStartError {
		t.Fatalf("31st screen start %d %v", status, answer)
	}
}

func TestPairingApproveRateLimit(t *testing.T) {
	server, token := pairingServer(t)
	handler := server.Handler()
	for attempt := 1; attempt <= pairingLimit; attempt++ {
		status, answer := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
			map[string]any{"code": "9999", "deviceKey": "till-device-key-0123456789",
				"appId": "TILL", "pageApiName": "CustomerDisplay"})
		if status != http.StatusBadRequest ||
			answer["error"] != "That code is wrong or has expired. Check the code on the screen" {
			t.Fatalf("attempt %d: %d %v", attempt, status, answer)
		}
	}
	status, answer := requestJSON(t, handler, "POST", "/api/go/screens/approve", token,
		map[string]any{"code": "9999", "deviceKey": "till-device-key-0123456789",
			"appId": "TILL", "pageApiName": "CustomerDisplay"})
	if status != http.StatusBadRequest || answer["error"] != pairingLimitError {
		t.Fatalf("11th pairing try %d %v", status, answer)
	}
}
