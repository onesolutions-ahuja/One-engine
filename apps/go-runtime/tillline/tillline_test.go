package tillline

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestKeysAsSSHWritesThem(t *testing.T) {
	if _, err := exec.LookPath("ssh-keygen"); err != nil {
		t.Skip("no ssh-keygen")
	}
	file := filepath.Join(t.TempDir(), "key")
	make := func(words string) []byte {
		os.Remove(file)
		if out, err := exec.Command("ssh-keygen", "-q", "-t", "ed25519", "-N", words, "-f", file).CombinedOutput(); err != nil {
			t.Fatalf("%v %s", err, out)
		}
		content, _ := os.ReadFile(file)
		return content
	}
	private, err := ParsePrivateKey(make(""))
	if err != nil {
		t.Fatal(err)
	}
	public, _ := os.ReadFile(file + ".pub")
	keys := ParseKeys("# note\nssh-rsa AAAA x\n\n" + string(public))
	if len(keys) != 1 || !bytes.Equal(keys[0], private.Public().(ed25519.PublicKey)) {
		t.Fatal("the two halves do not belong together")
	}
	if _, err := ParsePrivateKey(make("secret words")); err == nil {
		t.Fatal("a key with a passphrase must be refused in words")
	}
}

func signed(key ed25519.PrivateKey, change func(*Signed)) Signed {
	question := Signed{Action: "open", Host: "here", Till: "a/b", At: time.Now().Unix(), Nonce: random()}
	if change != nil {
		change(&question)
	}
	question.SignWith(key)
	return question
}

func TestOnlyASupportKeyOnceAndNow(t *testing.T) {
	public, key, _ := ed25519.GenerateKey(rand.Reader)
	_, stranger, _ := ed25519.GenerateKey(rand.Reader)
	relay := NewRelay([]ed25519.PublicKey{public})
	good := signed(key, nil)
	if err := relay.Check(good, "open", "here"); err != nil {
		t.Fatal(err)
	}
	other := signed(key, nil)
	other.Till = "a/c" // changed after it was signed
	for name, question := range map[string]Signed{
		"again": good, "stranger": signed(stranger, nil), "changed": other,
		"old":        signed(key, func(q *Signed) { q.At -= 600 }),
		"elsewhere":  signed(key, func(q *Signed) { q.Host = "there" }),
		"other work": signed(key, func(q *Signed) { q.Action = "list" }),
	} {
		if relay.Check(question, "open", "here") == nil {
			t.Errorf("%s was let in", name)
		}
	}
	if NewRelay(nil).Check(signed(key, nil), "open", "here") == nil {
		t.Error("with no keys nobody may come in")
	}
}

func exchange(t *testing.T) (*Relay, *httptest.Server) {
	relay := NewRelay(nil)
	mux := http.NewServeMux()
	mux.HandleFunc("POST "+Path+"/wait", func(writer http.ResponseWriter, request *http.Request) {
		_ = json.NewEncoder(writer).Encode(relay.Wait(request.Context(), "shop/till"))
	})
	mux.HandleFunc("GET "+Path+"/{line}/down", relay.Down)
	mux.HandleFunc("POST "+Path+"/{line}/up", relay.Up)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return relay, server
}

// call: a till that echoes, and the helper's end of a line to it.
func call(t *testing.T, relay *Relay, address string) net.Conn {
	client := &http.Client{Transport: Transport()}
	go func() {
		got := relay.Wait(context.Background(), "shop/till")
		tillEnd, echo := net.Pipe()
		go func() { _, _ = io.Copy(echo, echo); echo.Close() }()
		_ = Pump(context.Background(), client, address, got, tillEnd)
	}()
	for !relay.Online("shop/till") {
		time.Sleep(5 * time.Millisecond)
	}
	open, err := relay.Open("shop/till")
	if err != nil {
		t.Fatal(err)
	}
	mine, theirs := net.Pipe()
	go func() { _ = Pump(context.Background(), client, address, open, theirs) }()
	return mine
}

func TestALineCarriesEverythingBothWays(t *testing.T) {
	relay, server := exchange(t)
	line := call(t, relay, server.URL)
	sent := make([]byte, 3<<20)
	_, _ = rand.Read(sent)
	go func() { _, _ = line.Write(sent) }()
	got := make([]byte, len(sent))
	_ = line.SetReadDeadline(time.Now().Add(30 * time.Second))
	if _, err := io.ReadFull(line, got); err != nil || !bytes.Equal(sent, got) {
		t.Fatalf("not the same came back: %v", err)
	}
	relay.EndTill("shop/till") // blocked in Named Devices
	if _, err := line.Read(got); err == nil {
		t.Fatal("a blocked till's line must end")
	}
}

func TestALineNeedsItsKeyAndATillThatIsThere(t *testing.T) {
	relay, server := exchange(t)
	if _, err := relay.Open("shop/till"); err != ErrOffline {
		t.Fatalf("a till that never asked: %v", err)
	}
	relay.mu.Lock()
	relay.waiter("shop/till").seen = time.Now()
	relay.mu.Unlock()
	open, err := relay.Open("shop/till")
	if err != nil {
		t.Fatal(err)
	}
	request, _ := http.NewRequest("GET", server.URL+Path+"/"+open.Line+"/down", nil)
	request.Header.Set("X-Line-Key", random())
	if response, err := http.DefaultClient.Do(request); err != nil || response.StatusCode != 404 {
		t.Fatalf("a wrong key: %v %v", response, err)
	}
	// The same piece twice counts once; a gap is refused.
	send := func(number string) int {
		request, _ := http.NewRequest("POST", server.URL+Path+"/"+open.Line+"/up?n="+number, bytes.NewReader([]byte("x")))
		request.Header.Set("X-Line-Key", open.Key)
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		return response.StatusCode
	}
	if a, b, c := send("0"), send("0"), send("2"); a != 204 || b != 204 || c != 409 {
		t.Fatal(a, b, c)
	}
	relay.mu.Lock()
	waiting := len(relay.lines[open.Line].sides[0].in)
	relay.mu.Unlock()
	if waiting != 1 {
		t.Fatalf("%d pieces", waiting)
	}
	for range maxPerTill - 1 {
		_, _ = relay.Open("shop/till")
	}
	if _, err := relay.Open("shop/till"); err != ErrBusy {
		t.Fatalf("no limit: %v", err)
	}
}

func TestAHelpCodeIsAKeySSHTakes(t *testing.T) {
	code, public, err := NewCode()
	if err != nil {
		t.Fatal(err)
	}
	key, err := ParseCode(" " + code + "\n")
	if err != nil || !bytes.Equal(key.Public().(ed25519.PublicKey), public) {
		t.Fatal(err)
	}
	for _, wrong := range []string{"", "UNE-", code[4:], code + "x"} {
		if _, err := ParseCode(wrong); err == nil {
			t.Errorf("%q was taken", wrong)
		}
	}
	again, err := ParsePrivateKey(PrivateKeyFile(key))
	if err != nil || !bytes.Equal(again, key) {
		t.Fatal("not the same key", err)
	}
	if _, err := exec.LookPath("ssh-keygen"); err != nil {
		return
	}
	file := filepath.Join(t.TempDir(), "key")
	_ = os.WriteFile(file, PrivateKeyFile(key), 0o600)
	out, err := exec.Command("ssh-keygen", "-y", "-f", file).Output()
	if err != nil || string(bytes.TrimSpace(out)) != KeyLine(public) {
		t.Fatalf("%v %s", err, out)
	}
}
