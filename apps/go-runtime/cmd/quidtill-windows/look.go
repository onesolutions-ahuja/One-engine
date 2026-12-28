//go:build windows

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

// What help looks at first: status, doctor, logs.

func tillStatus() map[string]any {
	client := http.Client{Timeout: 4 * time.Second}
	response, err := client.Get("http://127.0.0.1:" + port() + "/api/go/till-sync/status")
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	var answer map[string]any
	if json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&answer) != nil {
		return nil
	}
	return answer
}

func serviceRuns() bool {
	manager, err := mgr.Connect()
	if err != nil {
		return false
	}
	defer manager.Disconnect()
	own, err := manager.OpenService(serviceName)
	if err != nil {
		return false
	}
	defer own.Close()
	now, err := own.Query()
	return err == nil && now.State == svc.Running
}

func windowOpen() bool {
	open := false
	eachProgram(filepath.Join(programs(), "till", "electron"), func(uint32, string) { open = true })
	return open
}

func disk() (free, total uint64) {
	folder, _ := windows.UTF16PtrFromString(state())
	_ = windows.GetDiskFreeSpaceEx(folder, &free, &total, nil)
	return free, total
}

func status() {
	fmt.Println("\nTill (Windows)")
	fmt.Printf("  Version: %s   Only a till: %s   Service: %s   Window: %s\n", setting("Version"), yes(tillOnly()),
		map[bool]string{true: "running", false: "stopped"}[serviceRuns()], map[bool]string{true: "open", false: "closed"}[windowOpen()])
	if now := tillStatus(); now != nil {
		said := func(name string) any {
			if value, ok := now[name]; ok && value != nil {
				return value
			}
			return "-"
		}
		fmt.Printf("  Linked: %v   Internet: %v   Blocked: %v   Last sync: %v\n", said("paired"), said("online"), said("blocked"), said("lastSync"))
		fmt.Printf("  Sales waiting to send: %v   Refused by the platform: %v   New version waiting: %v\n", said("waiting"), said("attention"), said("newVersions"))
	} else {
		fmt.Println("  The till's server does not answer")
	}
	free, _ := disk()
	fmt.Printf("  On since: %s   Free disk: %d GB\n", time.Now().Add(-windows.DurationSinceBoot()).Format("2 Jan 15:04"), free>>30)
}

func doctor() {
	fmt.Println("\nChecks")
	check := func(good bool, fine, wrong string) {
		if good {
			fmt.Println("  ok    " + fine)
		} else {
			fmt.Println("  FIX   " + wrong)
		}
	}
	check(serviceRuns(), "the Quidtill service is running", "the Quidtill service is not running: restart the computer")
	now := tillStatus()
	check(now != nil, "till server answers", "till server does not answer: quidtill restart")
	check(databaseReady() == nil, "database answers", "database does not answer: quidtill logs")
	check(windowOpen(), "till window is open", "till window is not open: quidtill restart")
	ctx, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	request, _ := http.NewRequestWithContext(ctx, http.MethodGet, setting("Platform")+"/api/go/till-sync/status", nil)
	response, err := http.DefaultClient.Do(request)
	if err == nil {
		response.Body.Close()
	}
	check(err == nil, "platform answers", "platform does not answer (the till still sells)")
	switch {
	case ownTailscale():
		fmt.Println("  -     the shop's own Tailscale is kept (the help line works)")
	case netState() == "Running":
		fmt.Println("  ok    on the private network")
	default:
		fmt.Println("  -     not on the private network (the help line still works)")
	}
	check(clockRight(ctx), "clock is right", "clock is wrong, or there is no internet (a wrong clock breaks sign-in)")
	check(now == nil || now["blocked"] != true, "not blocked", "this till is blocked in Named Devices")
	free, total := disk()
	check(total == 0 || free*10 > total, "enough free disk", "the disk is nearly full")
}

func logs() {
	for _, name := range []string{"service.log", "server.log", "database.log", "network.log"} {
		content, err := os.ReadFile(state("logs", name))
		if err != nil {
			continue
		}
		lines := strings.Split(strings.TrimSpace(string(content)), "\n")
		fmt.Println("--- " + name)
		fmt.Println(strings.Join(lines[max(0, len(lines)-60):], "\n"))
	}
}
