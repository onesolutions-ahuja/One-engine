//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
)

// session opens the Quidtill window and keeps it open, as the person who is
// signed in. On a till Windows starts it at sign-in instead of the desktop. As
// a normal PC app its icon starts it, and closing the window ends it.
func session() {
	name, _ := windows.UTF16PtrFromString(`Local\QuidtillSession`)
	_, already := windows.CreateMutex(nil, false, name)
	window := filepath.Join(programs(), "till", "electron", "Quidtill.exe")
	// The shop's own account on a till has the normal app too: it must be able to close it.
	asApp := !tillOnly() || !strings.EqualFold(os.Getenv("USERNAME"), kioskUser)
	for {
		run := exec.Command(window)
		run.Dir = filepath.Dir(window)
		run.Env = append(os.Environ(), "QUIDTILL_PORT="+port())
		if asApp {
			run.Env = append(run.Env, "QUIDTILL_LEAVE=1")
		}
		if already != nil { // open: this brings its window to the front and ends
			_ = run.Run()
			return
		}
		began := time.Now()
		_ = run.Run()
		if run.ProcessState != nil && run.ProcessState.ExitCode() == 7 && asApp {
			return // closed by the person
		}
		if time.Since(began) < 5*time.Second {
			time.Sleep(3 * time.Second)
		}
		time.Sleep(time.Second)
	}
}
