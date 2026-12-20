# Proposal: api.go changes to match the MAIN runtime

Owner decision 2026-12-20: truth is the main (current) runtime, not
the old standalone one. This is the exact `engine/api.go` change set.
Nothing here is applied yet; waiting for approval.

## 1. CONFIRMSCREEN / INFOSCREEN: screen effect after save

Main: the save before the box is already committed. The box is a
client effect; Yes/No/OK branches are separate actions the client
runs, each in its own transaction. There is no confirm pause and no
re-run with an answer.

```go
const (
	EffectInfoScreen    EffectKind = "info-screen"    // exists
	EffectConfirmScreen EffectKind = "confirm-screen" // NEW
)

type Effect struct {
	// ... existing fields (Tab already exists, unchanged) ...
	Style string // NEW: "" or "danger" (info/confirm)
	Size  string // NEW: "small", "medium", "large" (info/confirm)
}
```

And remove the confirm pause:

```go
const (
	// NeedsConfirm removed: confirm is an effect, not a pause.
	NeedsLocation NeedsKind = "location"
)
```

Interpreter change: CONFIRMSCREEN emits `EffectConfirmScreen` with
message/style/size, then stops the action (main: an answered box is
last, or its branch is the continuation). Branch actions need no new
Effect fields: the client runs the same binding key with event
"yes" / "no" (confirm) or "ok" (info AfterOk), each its own
transaction, exactly as main runs branch actions. INFOSCREEN
likewise carries style/size instead of running its body inline.

## 2. CREATEPDF: browser device step

Main immediate CREATEPDF: the browser renders the template,
rasterises it, uploads the PDF as a tenant media asset, and the
action re-runs with the alias `{FileId, AssetRef}`. Only after WAIT
(background) does the server render it.

```go
const (
	NeedsLocation  NeedsKind = "location"
	NeedsCreatePDF NeedsKind = "create-pdf" // NEW
)

type NeedsInput struct {
	Kind   NeedsKind
	Key    string
	Prompt string
	// NEW, for NeedsCreatePDF: what the client must render.
	Template string
	RecordID string
}
```

`DocumentService.CreatePDF` stays, but its contract narrows to the
background/after-WAIT server render only:

```go
// CreatePDF renders one record with its print template on the
// server, for CREATEPDF after WAIT (background). Immediate
// CREATEPDF is a client device step (NeedsCreatePDF): the browser
// renders and uploads, exactly as the main runtime does.
CreatePDF(ctx context.Context, session Session, object string, recordID string) (fileID string, err error)
```

Note the main-runtime quirk this preserves: an uploaded PDF is not
rolled back if a later step fails.

## 3. FLOW: screen effect after save

Main: FLOW is a client effect run after the save commits, except
after WAIT where the flow must be autolaunched and runs server-side.

```go
const (
	EffectFlow EffectKind = "flow" // NEW
)

type Effect struct {
	// ... existing fields ...
	FlowAPI string // NEW: for EffectFlow
}
```

`FlowService.RunFlow` stays for the after-WAIT autolaunched case and
generated server code; its comment changes to say so. The
interpreter emits `EffectFlow` instead of queueing a post-commit
server run.

## 4. Agent 3 additions, merged (owner-approved shape)

SIGNIN(UserId, PinOrPassword, [Page]): main verifies server-side.
StaffMember path (Active, StaffMember.User = actor, 4-8 digit PIN,
5 wrong = 15-minute lock) keeps the same session and token and sets
the staff identity. User PIN / password path issues a new
trusted-device session as that user (same 5/15 lockout; MFA users
are refused with the sign-in-on-platform message). The handler then
navigates to Page. No sign-in effect: the secret never goes back to
the client as an effect.

```go
type SessionService interface {
	// ... existing methods ...

	// SignInPerson switches the signed-in person, for SIGNIN.
	// Staff sign-in returns the same session with staff identity
	// set and an empty TokenPair (token unchanged). User sign-in
	// returns the new session and its tokens. PIN lockout copies
	// the runtime: 5 wrong tries lock for 15 minutes.
	SignInPerson(ctx context.Context, session Session, userID string, pinOrPassword string) (Session, TokenPair, error)
}
```

GUESTLINK(App, RecordId, AS(x)): main runs it server-side inside
the action transaction, revoking any live link for the app+record.

```go
// GuestService issues guest links. Security manage, guest access
// on, record readable by the actor; all checked inside. The
// returned string is the guest URL for the AS alias; the secret in
// it is shown once and only its hash is stored.
type GuestService interface {
	GuestLink(ctx context.Context, session Session, appAPIName string, recordID string) (string, error)
}

// Services gains:
Guests GuestService
```

VERIFYPIN gate form (pin + role/permission): bool only, same
lockout as VerifyPIN.

```go
type PermissionService interface {
	// ... existing methods ...

	// VerifyPersonPIN checks a PIN for a person holding the named
	// role or custom permission, for VERIFYPIN gates. Bool only:
	// wrong, missing and locked all return false, with the same
	// 5-wrong / 15-minute lockout as VerifyPIN.
	VerifyPersonPIN(ctx context.Context, session Session, pin string, roleOrPermission string) (bool, error)
}
```

WAIT in main is a durable scheduled job (1s to 365 days), not a
client timer, so `EffectWait` should go. The engine schedules the
continuation itself; generated code needs one field to carry it:

```go
type ActionInputs struct {
	Values    map[string]Value
	Answers   map[string]Value
	RequestID string
	// NEW: opaque continuation token the engine issued when this
	// action was scheduled after WAIT. Empty on a normal tap.
	Continuation string
}
```

SCREEN already carries Mode/Tab/Seconds; no change needed there.
LOCKSCREEN is already an effect; the shell must do the main
behaviour (stash work, log out, PIN picker), not an overlay.
VERIFYPIN already matches main (user or StaffMember, counter joins
the action transaction, 5 wrong = 15-minute lock).

## Breaking changes summary

- `NeedsConfirm` removed.
- `EffectWait` removed.
- Everything else is additive: new effect kinds, Effect Style/Size,
  `NeedsCreatePDF`, `ActionInputs.Continuation`, `SignInPerson`,
  `GuestService` + `Services.Guests`, `VerifyPersonPIN`.
