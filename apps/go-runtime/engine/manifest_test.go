package engine

import "testing"

const sampleToken = "cashier-access-token-0123456789abcdef"

func TestManifestEndpoint(t *testing.T) {
	server, _ := sampleServer(t)
	status, body := requestJSON(t, server.Handler(), "GET", "/api/go/apps/TILL/manifest", sampleToken, nil)
	if status != 200 {
		t.Fatalf("manifest status %d body %v", status, body)
	}
	if body["app"] != "TILL" || body["name"] != "Till App" || body["homePage"] != "home" {
		t.Fatalf("manifest identity %v", body)
	}
	if body["version"] != float64(1) || body["permissionsFingerprint"] == "" ||
		body["permissionsFingerprint"] == nil {
		t.Fatalf("manifest version/fingerprint %v", body)
	}
	pages, _ := body["pages"].([]any)
	if len(pages) != 1 {
		t.Fatalf("manifest pages %v", body["pages"])
	}
	if _, leaked := body["tenantId"]; leaked {
		t.Fatal("manifest must not expose tenant id")
	}
	status, _ = requestJSON(t, server.Handler(), "GET", "/api/go/apps/TILL/manifest", "", nil)
	if status != 401 {
		t.Fatalf("manifest without session status %d", status)
	}
}

func TestDataQueryServerSort(t *testing.T) {
	server, _ := sampleServer(t)
	names := func(sort []any) (int, []string, map[string]any) {
		status, body := requestJSON(t, server.Handler(), "POST", "/api/go/apps/TILL/data/query",
			sampleToken, map[string]any{"queryId": "q1", "sort": sort})
		var out []string
		records, _ := body["Records"].([]any)
		if records == nil {
			records, _ = body["records"].([]any)
		}
		for _, entry := range records {
			record, _ := entry.(map[string]any)
			name, _ := record["Name"].(string)
			out = append(out, name)
		}
		return status, out, body
	}
	status, asc, _ := names([]any{map[string]any{"field": "Name"}})
	if status != 200 || len(asc) != 2 || asc[0] != "Cake" || asc[1] != "Tea" {
		t.Fatalf("sort asc %d %v", status, asc)
	}
	status, desc, _ := names([]any{map[string]any{"field": "Price", "descending": true}})
	if status != 200 || len(desc) != 2 || desc[0] != "Cake" || desc[1] != "Tea" {
		t.Fatalf("sort price desc %d %v", status, desc)
	}
	status, _, body := names([]any{map[string]any{"field": "NoSuchField"}})
	if status != 400 {
		t.Fatalf("invalid sort field status %d body %v", status, body)
	}
	status, _, _ = names([]any{map[string]any{"field": "Name", "direction": "sideways"}})
	if status != 400 {
		t.Fatalf("invalid sort direction status %d", status)
	}
}
