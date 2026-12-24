package engine

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// A name may come from a setting or a variable, in every step that has one.
func TestStepNamesComeFromValues(t *testing.T) {
	run := func(steps string) []Effect {
		t.Helper()
		var list []*step
		if err := json.Unmarshal([]byte(steps), &list); err != nil {
			t.Fatal(err)
		}
		state := &actionState{variables: map[string]Value{"t": "Receipt", "m": Record{"Id": "printer-1"}},
			inputs: ActionInputs{Values: map[string]Value{}}}
		if err := state.runSteps(context.Background(), list); err != nil {
			t.Fatal(err)
		}
		return state.effects
	}
	variable := func(name string) string {
		return `{"kind":"reference","scope":"variable","path":["` + name + `"],"raw":"` + name + `"}`
	}
	got := run(`[{"name":"PRINT","nameValue":` + variable("t") + `,"id":{"kind":"literal","value":"i1"},"values":[` + variable("m") + `]},
		{"name":"RUNONPAGE","nameValue":{"kind":"literal","value":"Till.Refresh"}},
		{"name":"DEVICE","values":[` + variable("m") + `,{"kind":"literal","value":"Open"}]}]`)
	if got[0].Template != "Receipt" || got[0].Device != "printer-1" {
		t.Fatalf("print: %+v", got[0])
	}
	if got[1].Page != "Till" || got[1].Component != "Refresh" {
		t.Fatalf("run on page: %+v", got[1])
	}
	if got[2].Device != "printer-1" || got[2].DeviceCommand != "Open" {
		t.Fatalf("device: %+v", got[2])
	}
	state := &actionState{variables: map[string]Value{}, inputs: ActionInputs{Values: map[string]Value{}}}
	blank := &step{Name: "PRINT", NameValue: &exprNode{Kind: "literal", Value: ""}}
	if err := state.runStep(context.Background(), blank); err == nil || !strings.Contains(err.Error(), "blank") {
		t.Fatalf("a blank setting says so: %v", err)
	}
}

func TestImagesPDFKeepsTheDesignedSize(t *testing.T) {
	var page bytes.Buffer
	if err := png.Encode(&page, image.NewRGBA(image.Rect(0, 0, 40, 30))); err != nil {
		t.Fatal(err)
	}
	encoded := base64.StdEncoding.EncodeToString(page.Bytes())
	binary, err := imagesPDF(400, 300, []string{encoded, encoded}, nil)
	if err != nil {
		t.Fatal(err)
	}
	text := string(binary)
	if strings.Count(text, "/Type /Page /") != 2 || strings.Count(text, "/Subtype /Image") != 2 {
		t.Fatalf("two pages, one picture each: %d %d", strings.Count(text, "/Type /Page /"), strings.Count(text, "/Subtype /Image"))
	}
	roll, err := imagesPDF(400, 450, []string{encoded, encoded}, []float64{300, 150})
	if err != nil || strings.Count(string(roll), "/Type /Page /") != 1 ||
		strings.Count(string(roll), "/Subtype /Image") != 2 {
		t.Fatalf("a long receipt is one page: %v", err)
	}
	if _, err := imagesPDF(400, 300, []string{"bm90IGEgcG5n"}, nil); err == nil {
		t.Fatal("something else than a picture is refused")
	}
}

func TestLiveHubTellsWhatIsNew(t *testing.T) {
	hub := newLiveHub()
	start, _ := hub.since(0, "t1", "")
	hub.take(`{"k":"record","t":"t1","o":"CartLine","c":"me-me-me-me-me-me"}`)
	hub.take(`{"k":"record","t":"t2","o":"Secret"}`)
	hub.take(`{"k":"record","t":"t1","o":"Product"}`)
	got, _ := hub.since(start.Number, "t1", "me-me-me-me-me-me")
	if strings.Join(got.Objects, ",") != "Product" {
		t.Fatalf("other people's changes only: %v", got.Objects)
	}
	got, _ = hub.since(start.Number, "t1", "someone-else")
	if strings.Join(got.Objects, ",") != "CartLine,Product" {
		t.Fatalf("both: %v", got.Objects)
	}
	hub.miss()
	if got, _ = hub.since(start.Number, "t1", ""); !got.Again {
		t.Fatal("after a break the page reads again")
	}
	if got, _ = hub.since(got.Number+500, "t1", ""); !got.Again {
		t.Fatal("a number of another run says nothing")
	}
}

// The database's own notices reach the pages.
func TestLiveChangesFromPostgres(t *testing.T) {
	databaseURL := os.Getenv("GO_PUBLISH_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("GO_PUBLISH_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	hub, stop := newLiveHub(), make(chan struct{})
	defer close(stop)
	start, wake := hub.since(0, "t1", "")
	hub.listen(&postgresStore{pool: pool}, stop)
	wait := func() {
		select {
		case <-wake:
		case <-ctx.Done():
			t.Fatal("nothing came")
		}
	}
	// Listening started: whatever was before it may have been missed.
	wait()
	var now liveAnswer
	if now, wake = hub.since(start.Number, "t1", ""); !now.Again {
		t.Fatal("the page reads again once the line is up")
	}
	if _, err := pool.Exec(ctx, `SELECT pg_notify('md_live_changes', '{"k":"record","t":"t1","o":"CartLine"}')`); err != nil {
		t.Fatal(err)
	}
	wait()
	if now, _ = hub.since(now.Number, "t1", ""); strings.Join(now.Objects, ",") != "CartLine" {
		t.Fatalf("the change: %+v", now)
	}
}
