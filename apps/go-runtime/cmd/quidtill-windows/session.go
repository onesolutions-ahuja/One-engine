//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
)

// session keeps the till window open, as the person who is signed in. It is
// what Windows starts at sign-in: instead of the desktop on a computer that
// is only a till, beside it on one that is more.
func session() {
	name, _ := windows.UTF16PtrFromString(`Local\QuidtillSession`)
	if _, err := windows.CreateMutex(nil, false, name); err != nil {
		return // it is open already
	}
	window := filepath.Join(programs(), "till", "electron", "Quidtill.exe")
	for {
		run := exec.Command(window)
		run.Dir = filepath.Dir(window)
		run.Env = append(os.Environ(), "QUIDTILL_PORT="+port())
		if !tillOnly() {
			run.Env = append(run.Env, "QUIDTILL_LEAVE=1")
		}
		began := time.Now()
		_ = run.Run()
		if run.ProcessState != nil && run.ProcessState.ExitCode() == 7 && !tillOnly() {
			return // Device settings > Go to Windows
		}
		if time.Since(began) < 5*time.Second {
			time.Sleep(3 * time.Second)
		}
		time.Sleep(time.Second)
	}
}
