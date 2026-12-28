//go:build windows

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// The private network (Tailscale), as on Linux: the other way in for help. It
// joins by itself once the till is linked and the platform has such a network.
// It runs inside its own program, with no network card of its own: what comes
// for port 2222 goes to the till's SSH on this computer, and nothing else does
// anything. A Tailscale that the shop has is left alone.

const netPipe = `\\.\pipe\ProtectedPrefix\Administrators\Quidtill\tailscaled`

func netProgram(name string) string { return filepath.Join(programs(), "net", name) }

// ownTailscale: the shop's.
func ownTailscale() bool {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\Tailscale`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	key.Close()
	return true
}

func privateNetwork() (*kept, error) {
	if _, err := os.Stat(netProgram("tailscaled.exe")); err != nil {
		return nil, err
	}
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ALL_ACCESS, &token); err != nil {
		return nil, err
	}
	folder := state("control", "net")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		return nil, err
	}
	env := append(plainEnvironment(), "TEMP="+folder, "TMP="+folder, "LOCALAPPDATA="+folder, "APPDATA="+folder, "USERPROFILE="+folder)
	return &kept{name: "private network", log: openLog("network.log"), end: func(running *program) { running.end() },
		start: start{token: token, path: netProgram("tailscaled.exe"), dir: folder, env: env,
			args: []string{"--state=" + filepath.Join(folder, "state"), "--statedir=" + folder, "--socket=" + netPipe,
				"--tun=userspace-networking", "--port=0", "--no-logs-no-support"}}}, nil
}

func tailscale(ctx context.Context, arguments ...string) ([]byte, error) {
	run := exec.CommandContext(ctx, netProgram("tailscale.exe"), append([]string{"--socket=" + netPipe}, arguments...)...)
	run.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return run.Output()
}

// netState: "Running" on the private network, "NeedsLogin" waiting to be linked, "" when it is not there.
func netState() string {
	ctx, stop := context.WithTimeout(context.Background(), 20*time.Second)
	defer stop()
	out, err := tailscale(ctx, "status", "--json")
	var answer struct{ BackendState string }
	if json.Unmarshal(out, &answer) != nil {
		_ = err
		return ""
	}
	return answer.BackendState
}

// joinNetwork asks the platform for a key that works once, and joins with it.
func joinNetwork(ctx context.Context) {
	rest := func(within time.Duration) bool {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(within):
			return true
		}
	}
	for ctx.Err() == nil {
		if netState() == "Running" {
			rest(10 * time.Minute)
			continue
		}
		var key struct{ Token string }
		content, err := os.ReadFile(state("key", "till.key"))
		if err != nil || json.Unmarshal(content, &key) != nil || key.Token == "" {
			rest(20 * time.Second) // not linked yet
			continue
		}
		// Joined before and only starting: it needs no new key.
		if !rest(15*time.Second) || netState() == "Running" {
			continue
		}
		name, err := joinOnce(ctx, key.Token)
		switch {
		case err != nil:
			log.Printf("private network: %v", err)
			rest(5 * time.Minute)
		case name == "":
			rest(5 * time.Minute) // not set up on the platform
		default:
			log.Printf("private network: joined as %s", name)
			rest(2 * time.Minute)
		}
	}
}

func joinOnce(ctx context.Context, token string) (string, error) {
	ctx, stop := context.WithTimeout(ctx, 2*time.Minute)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, setting("Platform")+"/api/go/till-sync/net", strings.NewReader("{}"))
	if err != nil {
		return "", err
	}
	request.Header.Set("Authorization", "Till "+token)
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	var answer struct{ Key, Name, Tag string }
	if response.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(response.Body, 1<<16)).Decode(&answer) != nil || answer.Key == "" {
		return "", nil
	}
	// By a file, so that no key shows in the list of programs.
	file := state("control", "net-key")
	if err := os.WriteFile(file, []byte(answer.Key), 0o600); err != nil {
		return "", err
	}
	defer os.Remove(file)
	if _, err := tailscale(ctx, "up", "--reset", "--unattended", "--timeout=60s", "--auth-key=file:"+file, "--hostname="+answer.Name,
		"--advertise-tags="+answer.Tag, "--accept-dns=false", "--accept-routes=false"); err != nil {
		return "", errors.New("could not join; it tries again")
	}
	return answer.Name, nil
}
