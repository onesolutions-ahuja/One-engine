package engine

import (
	"errors"
	"net/http"
)

// POST /api/go/apps/{app}/sync: the actions a device queued while it
// was offline, in the order they were tapped, in one request. Each
// one runs exactly as POST .../actions runs it: its own transaction,
// the user's own permissions, and its requestId, so a batch sent
// again after a lost answer never charges or saves twice.

const maxSyncActions = 200

type syncRequest struct {
	Actions []actionRequest `json:"actions"`
}

type syncOutcome struct {
	RequestID string `json:"requestId"`
	Status    string `json:"status"` // done | failed
	Code      string `json:"code,omitempty"`
	Message   string `json:"message,omitempty"`
}

// temporary errors may pass on a later try: the action stays queued.
func temporaryError(err error) bool {
	var engineError *Error
	if !errors.As(err, &engineError) {
		return true
	}
	switch engineError.Code {
	case CodeValidation, CodeConflict, CodeNotFound, CodePermissionDenied:
		return false
	}
	return true
}

func (server *Server) handleSync(writer http.ResponseWriter, request *http.Request, session Session) {
	pkg, err := server.packageFor(request.Context(), session, request.PathValue("app"))
	if err != nil {
		writeError(writer, err)
		return
	}
	var body syncRequest
	if err := readJSON(request, &body); err != nil {
		writeError(writer, &Error{Code: CodeValidation, Message: "Invalid request body"})
		return
	}
	if len(body.Actions) > maxSyncActions {
		writeError(writer, &Error{Code: CodeValidation, Message: "Too many queued actions in one request"})
		return
	}
	seen := map[string]bool{}
	for _, action := range body.Actions {
		if action.RequestID == "" || seen[action.RequestID] {
			writeError(writer, &Error{Code: CodeValidation, Message: "Each queued action needs its own requestId"})
			return
		}
		seen[action.RequestID] = true
	}
	outcomes := []syncOutcome{}
	stoppedBy := ""
	for _, action := range body.Actions {
		event := action.Event
		if event == "" {
			event = "click"
		}
		_, err := server.services.Flows.ExecuteAction(withRequestCache(request.Context()), session, pkg.app,
			action.BindingKey, event, ActionInputs{
				Values:  server.fillPageValues(request.Context(), request, session, action.Values),
				Answers: action.Answers, RequestID: action.RequestID,
			})
		if err == nil {
			outcomes = append(outcomes, syncOutcome{RequestID: action.RequestID, Status: "done"})
			continue
		}
		var engineError *Error
		if temporaryError(err) {
			// Keep the order: nothing after this one runs before it.
			stoppedBy = "unavailable"
			if errors.As(err, &engineError) {
				stoppedBy = engineError.Code
			}
			break
		}
		errors.As(err, &engineError)
		outcomes = append(outcomes, syncOutcome{RequestID: action.RequestID, Status: "failed",
			Code: engineError.Code, Message: engineError.Message})
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"results": outcomes, "remaining": len(body.Actions) - len(outcomes), "stoppedBy": stoppedBy})
}
