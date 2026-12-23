package engine

import (
	"context"
	"errors"
	"net/http"
	"testing"
)

// Queued taps run in order, a refused one is reported and the rest
// still run, and the same batch sent twice runs nothing twice.
func TestOfflineSyncReplaysQueuedActions(t *testing.T) {
	server, _ := sampleServer(t)
	handler := server.Handler()
	_, body := requestJSON(t, handler, "POST", "/api/go/auth/app/session", "", map[string]any{
		"app": "TILL", "platformRefreshToken": "cashier-refresh-token-0123456789abcdef"})
	token, _ := body["access_token"].(string)
	tap := func(id, key string) map[string]any {
		return map[string]any{"bindingKey": key, "values": map[string]any{}, "requestId": id}
	}
	batch := map[string]any{"actions": []any{
		tap("t1", "home/pay/actionFlows"), tap("t2", "home/missing/actionFlows"), tap("t3", "home/pay/actionFlows")}}
	for range 2 {
		status, body := requestJSON(t, handler, "POST", "/api/go/apps/TILL/sync", token, batch)
		if status != http.StatusOK || body["stoppedBy"] != "" || body["remaining"] != float64(0) {
			t.Fatalf("sync status %d body %v", status, body)
		}
		got := ""
		for _, item := range body["results"].([]any) {
			got += item.(map[string]any)["status"].(string) + " "
		}
		if got != "done failed done " {
			t.Fatalf("results %q: %v", got, body)
		}
	}
	if status, _ := requestJSON(t, handler, "POST", "/api/go/apps/TILL/sync", token,
		map[string]any{"actions": []any{tap("a", "x"), tap("a", "x")}}); status != http.StatusBadRequest {
		t.Fatalf("repeated requestId status %d", status)
	}
	if status, _ := requestJSON(t, handler, "POST", "/api/go/apps/TILL/sync", "", batch); status != http.StatusUnauthorized {
		t.Fatalf("no sign-in status %d", status)
	}
}

func TestOfflineSyncStopsOnTemporaryErrors(t *testing.T) {
	for err, temporary := range map[error]bool{
		&Error{Code: CodeUnavailable}: true, &Error{Code: CodeSessionExpired}: true, context.DeadlineExceeded: true,
		errors.New("connection lost"): true, &Error{Code: CodeValidation}: false, &Error{Code: CodeConflict}: false,
	} {
		if temporaryError(err) != temporary {
			t.Fatalf("%v: temporary=%v", err, !temporary)
		}
	}
}
