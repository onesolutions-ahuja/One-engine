package engine

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Every 5xx writeError logs status, code and reason; 4xx does not
// log, and a plain internal error's reason reaches the log but
// never the client body.
func TestWriteErrorLogs5xx(t *testing.T) {
	logged := captureLog(t)

	recorder := httptest.NewRecorder()
	writeError(recorder, &Error{Code: CodeUnavailable,
		Message: "Field Weird is unavailable: unsupported native sql_type \"jsonb\""})
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503", recorder.Code)
	}
	for _, want := range []string{"HTTP 503", "code=unavailable", "jsonb"} {
		if !strings.Contains(logged.String(), want) {
			t.Fatalf("503 log %q missing %q", logged.String(), want)
		}
	}

	logged.Reset()
	recorder = httptest.NewRecorder()
	writeError(recorder, errors.New("dial tcp: connection refused"))
	if recorder.Code != http.StatusInternalServerError {
		t.Fatalf("status %d, want 500", recorder.Code)
	}
	if !strings.Contains(logged.String(), "HTTP 500") ||
		!strings.Contains(logged.String(), "connection refused") {
		t.Fatalf("500 log %q missing the reason", logged.String())
	}
	if strings.Contains(recorder.Body.String(), "connection refused") {
		t.Fatalf("client body leaked the internal reason: %s", recorder.Body.String())
	}

	logged.Reset()
	recorder = httptest.NewRecorder()
	writeError(recorder, &Error{Code: CodeValidation, Message: "Invalid request body"})
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status %d, want 400", recorder.Code)
	}
	if logged.Len() != 0 {
		t.Fatalf("400 logged %q, want no log line", logged.String())
	}
}
