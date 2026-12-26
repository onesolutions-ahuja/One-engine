package engine

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The key a till gets works once, for ten minutes, and only as a till.
func TestTailscaleKey(t *testing.T) {
	var asked map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/api/v2/oauth/token" {
			if request.FormValue("client_id") != "id" || request.FormValue("client_secret") != "secret" {
				writer.WriteHeader(401)
				return
			}
			_, _ = writer.Write([]byte(`{"access_token":"token"}`))
			return
		}
		if request.URL.Path != "/api/v2/tailnet/-/keys" || request.Header.Get("Authorization") != "Bearer token" {
			writer.WriteHeader(403)
			return
		}
		_ = json.NewDecoder(request.Body).Decode(&asked)
		_, _ = writer.Write([]byte(`{"key":"tskey-auth-once"}`))
	}))
	defer server.Close()
	before := tailscaleAPI
	tailscaleAPI = server.URL
	defer func() { tailscaleAPI = before }()
	key, err := tailscaleKey(context.Background(), "id", "secret")
	if err != nil || key != "tskey-auth-once" {
		t.Fatal(key, err)
	}
	create := asked["capabilities"].(map[string]any)["devices"].(map[string]any)["create"].(map[string]any)
	if create["reusable"] != false || create["tags"].([]any)[0] != "tag:till" || asked["expirySeconds"] != 600.0 {
		t.Fatal(asked)
	}
	if _, err := tailscaleKey(context.Background(), "id", "wrong"); err == nil {
		t.Fatal("a wrong secret")
	}
	// With none set up the till is told so, and uses the help line.
	t.Setenv("TILL_TAILSCALE_ID", "")
	answer, err := (&engineCore{}).tillNetKey(context.Background(), tillLink{tenantID: "a", tillID: "1234-5678-9abc-def0"}, nil)
	if err != nil || answer.(tillNetAnswer).Key != "" || answer.(tillNetAnswer).Name != "till-123456789abc" {
		t.Fatal(answer, err)
	}
}
