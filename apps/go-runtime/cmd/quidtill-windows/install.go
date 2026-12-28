//go:build windows

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

func say(format string, values ...any) { fmt.Printf(format+"\n", values...) }

// install: the files are in place (Quidtill-Setup.exe); this makes a till of them.
func install(arguments []string) error {
	options := flag.NewFlagSet("install", flag.ContinueOnError)
	platform := options.String("platform", "https://unesolutions.co.uk", "")
	version := options.String("version", "", "")
	only := options.String("till-only", "keep", "on, off or keep")
	if err := options.Parse(arguments); err != nil {
		return err
	}
	if held := setting("Platform"); held != "" && *platform == "https://unesolutions.co.uk" {
		*platform = held
	}
	say("1/4 Folders")
	if err := folders(); err != nil {
		return err
	}
	for name, value := range map[string]string{"Platform": strings.TrimRight(*platform, "/"), "Version": *version, "Folder": programs()} {
		if err := keepSetting(name, value); err != nil {
			return err
		}
	}
	if setting("Port") == "" {
		if err := keepSetting("Port", freePort(8090)); err != nil {
			return err
		}
		if err := keepSetting("DatabasePort", freePort(5488)); err != nil {
			return err
		}
	}
	say("2/4 The till's window")
	first := setting("TillOnly") == ""
	if *only != "keep" || setting("TillOnly") == "" {
		if err := setTillOnly(*only == "on"); err != nil {
			return err
		}
	}
	// The service opens it, as the person who is there: this runs as an administrator.
	// After an update it opens only if it was open (stopAll).
	if first && !tillOnly() {
		_ = os.WriteFile(state("control", "open"), []byte("yes"), 0o600)
	}
	say("3/4 The till's service")
	if err := putService(); err != nil {
		return err
	}
	say("4/4 The till's own database and server (the first time takes a minute)")
	if !waitFor(4*time.Minute, func() bool { return tillStatus() != nil }) {
		logs()
		return errors.New("the till's server did not start. Restart the computer; if it stays so, send the file " + state("logs", "service.log"))
	}
	say("Quidtill is ready.")
	return nil
}

func freePort(wanted int) string {
	for number := wanted; number < wanted+50; number++ {
		if listener, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(number)); err == nil {
			listener.Close()
			return strconv.Itoa(number)
		}
	}
	return strconv.Itoa(wanted)
}

// Well-known accounts by number: their names are in the language of Windows.
const (
	idSystem = "*S-1-5-18"
	idAdmins = "*S-1-5-32-544"
	idLocal  = "*S-1-5-19"
)

func rights(path string, more ...string) error {
	arguments := append([]string{path, "/inheritance:r", "/grant:r", idSystem + ":(OI)(CI)F", idAdmins + ":(OI)(CI)F"}, more...)
	if out, err := exec.Command("icacls.exe", append(arguments, "/Q")...).CombinedOutput(); err != nil {
		return fmt.Errorf("the rights of %s: %s", path, strings.TrimSpace(string(out)))
	}
	return nil
}

func folders() error {
	for _, name := range []string{"", "control", "logs", "db-new", "apps", "key", "temp"} {
		if err := os.MkdirAll(state(name), 0o700); err != nil {
			return err
		}
	}
	// The shop's people cannot open any of it. The till's server and database
	// (LocalService) only get at their own.
	if err := rights(state(), idLocal+":(OI)(CI)RX"); err != nil {
		return err
	}
	for _, name := range []string{"control", "logs"} {
		if err := rights(state(name)); err != nil {
			return err
		}
	}
	for _, name := range []string{"db-new", "db", "apps", "key", "temp"} {
		if _, err := os.Stat(state(name)); err == nil {
			if err := rights(state(name), idLocal+":(OI)(CI)M"); err != nil {
				return err
			}
		}
	}
	// The till's server brings its own updates and those of its window.
	if out, err := exec.Command("icacls.exe", filepath.Join(programs(), "till"), "/grant", idLocal+":(OI)(CI)M", "/Q").CombinedOutput(); err != nil {
		return fmt.Errorf("the rights of the till's programs: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func putService() error {
	manager, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer manager.Disconnect()
	path := filepath.Join(programs(), "QuidtillService.exe")
	settings := mgr.Config{StartType: mgr.StartAutomatic, DisplayName: "Quidtill till",
		Description: "The Quidtill till: its own database and server. It sells with no internet."}
	own, err := manager.OpenService(serviceName)
	if err != nil {
		if own, err = manager.CreateService(serviceName, path, settings, "service"); err != nil {
			return err
		}
	} else if held, err := own.Config(); err == nil {
		held.BinaryPathName = syscall.EscapeArg(path) + " service"
		held.StartType, held.DisplayName, held.Description = settings.StartType, settings.DisplayName, settings.Description
		if err := own.UpdateConfig(held); err != nil {
			return err
		}
	}
	defer own.Close()
	again := mgr.RecoveryAction{Type: mgr.ServiceRestart, Delay: 3 * time.Second}
	if err := own.SetRecoveryActions([]mgr.RecoveryAction{again, again, again}, 60); err != nil {
		return err
	}
	_ = own.SetRecoveryActionsOnNonCrashFailures(true)
	if err := own.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return fmt.Errorf("the service did not start: %w", err)
	}
	return nil
}

// stopAll: before new files are put in, and before all goes.
func stopAll() error {
	if windowOpen() {
		_ = os.WriteFile(state("control", "open"), []byte("yes"), 0o600)
	}
	if manager, err := mgr.Connect(); err == nil {
		if own, err := manager.OpenService(serviceName); err == nil {
			_, _ = own.Control(svc.Stop)
			waitFor(time.Minute, func() bool { now, err := own.Query(); return err != nil || now.State == svc.Stopped })
			own.Close()
		}
		manager.Disconnect()
	}
	closeProgramsIn(programs())
	time.Sleep(500 * time.Millisecond)
	return nil
}

func uninstall() error {
	_ = setTillOnly(false)
	_ = stopAll()
	_ = os.Remove(state("control", "open"))
	_ = registry.DeleteKey(registry.LOCAL_MACHINE, keyPath)
	if manager, err := mgr.Connect(); err == nil {
		if own, err := manager.OpenService(serviceName); err == nil {
			_ = own.Delete()
			own.Close()
		}
		manager.Disconnect()
	}
	if key, err := registry.OpenKey(registry.LOCAL_MACHINE, runKey, registry.SET_VALUE); err == nil {
		_ = key.DeleteValue("Quidtill")
		key.Close()
	}
	say("Quidtill is removed. The till's sales are kept in %s.", state())
	return nil
}

// takeUpdate: a new Quidtill-Setup.exe, sent by the helper. It goes in by
// itself: the line it came by drops meanwhile.
func takeUpdate(from io.Reader) error {
	file := state("control", "Quidtill-Setup.exe")
	out, err := os.Create(file)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, from)
	if closed := out.Close(); err == nil {
		err = closed
	}
	if err != nil {
		return err
	}
	if productName(file) != "Quidtill" {
		_ = os.Remove(file)
		return errors.New("that is not a till file")
	}
	run := exec.Command(file, "/S")
	run.Dir = state("control")
	run.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP}
	if err := run.Start(); err != nil {
		return err
	}
	say("  ok    the new file is being put in; the till closes and opens again in a minute")
	return nil
}

func productName(file string) string {
	size, err := windows.GetFileVersionInfoSize(file, nil)
	if err != nil || size == 0 {
		return ""
	}
	info := make([]byte, size)
	if windows.GetFileVersionInfo(file, 0, size, unsafe.Pointer(&info[0])) != nil {
		return ""
	}
	var pairs *struct{ language, page uint16 }
	var length uint32
	if windows.VerQueryValue(unsafe.Pointer(&info[0]), `\VarFileInfo\Translation`, unsafe.Pointer(&pairs), &length) != nil || length < 4 {
		return ""
	}
	var name *uint16
	if windows.VerQueryValue(unsafe.Pointer(&info[0]), fmt.Sprintf(`\StringFileInfo\%04x%04x\ProductName`, pairs.language, pairs.page), unsafe.Pointer(&name), &length) != nil {
		return ""
	}
	return windows.UTF16PtrToString(name)
}

func quiet(name string, arguments ...string) {
	ctx, stop := context.WithTimeout(context.Background(), time.Minute)
	defer stop()
	_ = exec.CommandContext(ctx, name, arguments...).Run()
}
