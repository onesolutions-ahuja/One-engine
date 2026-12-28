//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
	"golang.org/x/sys/windows/svc"
)

// service keeps the till's programs running, whatever happens to one of them.
type service struct {
	key    string // Device settings: only the till's own server has it
	server *kept
	base   *kept
	net    *kept // nil: the shop has its own
}

func (own *service) Execute(_ []string, requests <-chan svc.ChangeRequest, changes chan<- svc.Status) (bool, uint32) {
	const accepts = svc.AcceptStop | svc.AcceptShutdown | svc.AcceptPreShutdown
	changes <- svc.Status{State: svc.StartPending, WaitHint: 30000}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	if err := own.start(ctx); err != nil {
		log.Printf("service: %v", err)
		return true, 1 // Windows starts it again
	}
	changes <- svc.Status{State: svc.Running, Accepts: accepts}
	for request := range requests {
		switch request.Cmd {
		case svc.Interrogate:
			changes <- request.CurrentStatus
		case svc.Stop, svc.Shutdown, svc.PreShutdown:
			changes <- svc.Status{State: svc.StopPending, WaitHint: 40000}
			stop()
			own.server.stop()
			own.base.stop()
			if own.net != nil {
				own.net.stop()
			}
			return false, 0
		}
	}
	return false, 0
}

func (own *service) start(ctx context.Context) error {
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return err
	}
	own.key = hex.EncodeToString(random)
	_ = os.WriteFile(state("help-connected"), []byte("no"), 0o600)
	_ = os.MkdirAll(state("temp"), 0o700)

	devices, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	address := "http://" + devices.Addr().String() + "/"
	// For `quidtill device ...` on the command line; the folder is closed to everyone but administrators.
	content, _ := json.Marshal(map[string]string{"address": address, "key": own.key})
	if err := os.WriteFile(state("control", "device.json"), content, 0o600); err != nil {
		return err
	}
	go func() { log.Printf("device: %v", http.Serve(devices, http.HandlerFunc(own.answerDevice))) }()

	token, err := localService()
	if err != nil {
		return err
	}
	own.base = &kept{name: "database", log: openLog("database.log"), start: start{token: token,
		path: filepath.Join(programs(), "pg", "bin", "postgres.exe"), args: []string{"-D", state("db")},
		dir: state("db"), env: plainEnvironment()}, before: func() error { return prepareDatabase(token) }, end: func(*program) { stopDatabase(token) }}
	leave := "1"
	if tillOnly() {
		leave = "0"
	}
	own.server = &kept{name: "server", log: openLog("server.log"), start: start{token: token, stdin: true,
		path: filepath.Join(programs(), "till", "go-runtime.exe"), dir: state("apps")},
		end: func(running *program) { running.stdin.Close() }} // it finishes what it is answering
	own.server.before = func() error {
		if err := databaseReady(); err != nil {
			return err
		}
		// Here, not before: the first time the database gets its password only now.
		own.server.start.env = plainEnvironment(
			"TILL_PLATFORM="+setting("Platform"), "TILL_TOKEN_FILE="+state("key", "till.key"), "TILL_VERSION="+setting("Version"),
			"DATABASE_URL="+databaseURL(databaseName), "GO_PUBLISH_ROOT="+state("apps"), "PORT="+port(), "GO_ENV=production",
			"INVOCATION_ID=windows", "TILL_STOP_WITH_INPUT=1", "TILL_STATE="+state(), "TILL_LEAVE="+leave,
			"TILL_DEVICE="+address, "TILL_DEVICE_KEY="+own.key)
		return nil
	}
	go own.base.keep(ctx)
	go own.server.keep(ctx)

	// 2222 as on Linux: there the private network brings the helper.
	ssh, err := net.Listen("tcp", "127.0.0.1:2222")
	if err != nil {
		if ssh, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
	}
	_ = os.WriteFile(state("control", "ssh"), []byte(ssh.Addr().String()), 0o600)
	till := tillline.Till{Platform: strings.TrimRight(setting("Platform"), "/"), KeyFile: state("key", "till.key"), SSH: ssh.Addr().String()}
	go letHelpIn(ctx, ssh, till)
	go till.Answer(ctx)
	if ownTailscale() {
		log.Printf("private network: this computer is on one of its own already (Tailscale): it is kept")
	} else if own.net, err = privateNetwork(); err != nil {
		log.Printf("private network: %v", err)
	} else {
		go own.net.keep(ctx)
		go joinNetwork(ctx)
	}
	go own.openWindow(ctx)
	return nil
}

// openWindow: the installer asked for the till window to open again after an update.
func (own *service) openWindow(ctx context.Context) {
	if _, err := os.Stat(state("control", "open")); err != nil {
		return
	}
	_ = os.Remove(state("control", "open"))
	for try := 0; try < 20 && ctx.Err() == nil; try++ {
		if _, err := inTheirSession(nil, false, `winsta0\default`, "session"); err == nil {
			return
		} else if try == 19 {
			log.Printf("window: %v", err)
		}
		time.Sleep(3 * time.Second)
	}
}

// ---- a program that is always there ----

type kept struct {
	name   string
	start  start
	log    *logFile
	before func() error
	end    func(*program)

	mu      sync.Mutex
	running *program
	stopped bool
	done    chan struct{}
}

func (one *kept) keep(ctx context.Context) {
	one.mu.Lock()
	one.done = make(chan struct{})
	one.mu.Unlock()
	defer close(one.done)
	said := ""
	say := func(err error) {
		if err.Error() != said {
			said = err.Error()
			log.Printf("%s: %v", one.name, err)
		}
	}
	for ctx.Err() == nil {
		if one.before != nil {
			if err := one.before(); err != nil {
				say(err)
				time.Sleep(time.Second)
				continue
			}
		}
		out, err := one.log.follow()
		if err != nil {
			say(err)
			time.Sleep(time.Second)
			continue
		}
		what := one.start
		what.out = out
		one.mu.Lock()
		if one.stopped {
			one.mu.Unlock()
			out.Close()
			return
		}
		running, err := what.run()
		if err == nil {
			running.stayTogether()
			one.running = running
		}
		one.mu.Unlock()
		out.Close()
		if err != nil {
			say(err)
			time.Sleep(2 * time.Second)
			continue
		}
		said = ""
		log.Printf("%s: running", one.name)
		<-running.ended
		if ctx.Err() == nil {
			log.Printf("%s: ended (%d); starting it again", one.name, int32(running.code))
			time.Sleep(time.Second)
		}
	}
}

// again: it ends in good order and is started again.
func (one *kept) again() {
	one.mu.Lock()
	running := one.running
	one.mu.Unlock()
	if running != nil {
		one.finish(running)
	}
}

func (one *kept) finish(running *program) {
	one.end(running)
	select {
	case <-running.ended:
	case <-time.After(15 * time.Second):
		log.Printf("%s: did not stop by itself", one.name)
		running.end()
		<-running.ended
	}
}

func (one *kept) stop() {
	one.mu.Lock()
	one.stopped = true
	running := one.running
	one.mu.Unlock()
	if running != nil {
		one.finish(running)
	}
}

// ---- Device settings ----

func (own *service) answerDevice(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodPost || request.Header.Get("Authorization") != "Bearer "+own.key {
		http.NotFound(writer, request)
		return
	}
	var body struct {
		Arguments []string `json:"arguments"`
		Input     []byte   `json:"input"`
	}
	if err := json.NewDecoder(io.LimitReader(request.Body, 8<<20)).Decode(&body); err != nil || len(body.Arguments) == 0 {
		http.NotFound(writer, request)
		return
	}
	out, err := own.device(request.Context(), body.Input, body.Arguments[0], append(body.Arguments[1:], "", "")...)
	answer := map[string]string{"out": out}
	if err != nil {
		answer["error"] = err.Error()
	}
	writer.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(writer).Encode(answer)
}

// askService: `quidtill device ...`, for an administrator.
func askService(input []byte, arguments ...string) (string, error) {
	var where struct{ Address, Key string }
	content, err := os.ReadFile(state("control", "device.json"))
	if err != nil {
		return "", fmt.Errorf("the Quidtill service is not running, or this is not an administrator's window")
	}
	if err := json.Unmarshal(content, &where); err != nil {
		return "", err
	}
	body, _ := json.Marshal(map[string]any{"arguments": arguments, "input": input})
	request, err := http.NewRequest(http.MethodPost, where.Address, strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", "Bearer "+where.Key)
	response, err := (&http.Client{Timeout: 2 * time.Minute}).Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	var answer struct{ Out, Error string }
	if err := json.NewDecoder(response.Body).Decode(&answer); err != nil {
		return "", err
	}
	if answer.Error != "" {
		return answer.Out, fmt.Errorf("%s", answer.Error)
	}
	return answer.Out, nil
}
