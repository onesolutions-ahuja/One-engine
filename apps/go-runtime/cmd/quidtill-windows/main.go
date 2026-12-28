//go:build windows

// Command quidtill-windows is what Linux gives a till (systemd, sudo, the
// `quidtill` command), for Windows. It is built twice from this one code:
//
//	QuidtillService.exe  no window of its own: the service, and what runs in
//	                     the person's session (the till window, photo, tap)
//	quidtill.exe         the same, for a command line
//
// The service keeps the till's own database and server running, answers
// Device settings, and lets help in. Quidtill-Setup.exe (till-windows/) puts
// it all in place with `quidtill install`.
package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"
)

const (
	serviceName = "Quidtill"
	keyPath     = `SOFTWARE\Quidtill`
	kioskUser   = "quidtill"
)

const usage = `quidtill status         how the till is (internet, sales waiting, versions)
quidtill doctor         check everything
quidtill logs           last lines of the till's programs
quidtill restart        reopen the till
quidtill reboot         restart the computer
quidtill photo          a picture of the screen, to standard output
quidtill view           the screen, live, on 127.0.0.1:5900 (for help from afar)
quidtill tap <x> <y>    a tap on the screen, at a place in that picture
quidtill take-update    put in a new Quidtill-Setup.exe, from standard input
quidtill till-only on   this computer is only a till (off: Windows as usual)
quidtill till-only off`

func programs() string {
	own, err := os.Executable()
	if err != nil {
		return `C:\Program Files\Quidtill`
	}
	return filepath.Dir(own)
}

func state(parts ...string) string {
	base := os.Getenv("ProgramData")
	if base == "" {
		base = `C:\ProgramData`
	}
	return filepath.Join(append([]string{base, "Quidtill"}, parts...)...)
}

// setting: what the installer wrote down. Anyone may read it; nothing secret is there.
func setting(name string) string {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, keyPath, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer key.Close()
	value, _, _ := key.GetStringValue(name)
	return value
}

func keepSetting(name, value string) error {
	key, _, err := registry.CreateKey(registry.LOCAL_MACHINE, keyPath, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(name, value)
}

func tillOnly() bool { return setting("TillOnly") == "1" }

func port() string {
	if chosen := setting("Port"); chosen != "" {
		return chosen
	}
	return "8090"
}

func fail(err error) {
	fmt.Fprintf(os.Stderr, "Stopped: %v\n", err)
	os.Exit(1)
}

func main() {
	if inService, err := svc.IsWindowsService(); err == nil && inService && (len(os.Args) < 2 || os.Args[1] == "service") {
		keepLogs("service.log")
		if err := svc.Run(serviceName, &service{}); err != nil {
			fail(err)
		}
		return
	}
	what, rest := "", []string{}
	if len(os.Args) > 1 {
		what, rest = os.Args[1], os.Args[2:]
	}
	var err error
	switch what {
	case "install":
		err = install(rest)
	case "uninstall":
		err = uninstall()
	case "stop-all":
		err = stopAll()
	case "session":
		session()
	case "till-only":
		if len(rest) != 1 || rest[0] != "on" && rest[0] != "off" {
			err = fmt.Errorf("on or off")
		} else if err = setTillOnly(rest[0] == "on"); err == nil {
			fmt.Println("Done. Restart the computer.")
		}
	case "photo":
		err = photo()
	case "tap":
		if len(rest) != 2 {
			err = fmt.Errorf("quidtill tap <x> <y>, in dots")
			break
		}
		x, errX := strconv.Atoi(rest[0])
		y, errY := strconv.Atoi(rest[1])
		if errX != nil || errY != nil {
			err = fmt.Errorf("two numbers, as in the photo")
			break
		}
		err = tap(x, y)
	case "here": // in the person's own session, started by the service
		err = here(rest)
	case "status":
		status()
	case "doctor":
		doctor()
	case "logs":
		logs()
	case "device":
		var input []byte
		if len(rest) > 0 && (rest[0] == "wifi-join" || rest[0] == "wifi-forget" || rest[0] == "usb-print") {
			input, _ = io.ReadAll(os.Stdin)
		}
		var out string
		if out, err = askService(input, rest...); out != "" {
			fmt.Println(out)
		}
	case "restart":
		_, err = askService(nil, "restart-till")
	case "reboot":
		_, err = askService(nil, "restart")
	case "take-update":
		err = takeUpdate(os.Stdin)
	case "view":
		err = view()
	default:
		fmt.Println(usage)
		if what != "" && !strings.Contains(what, "help") {
			os.Exit(1)
		}
	}
	if err != nil {
		fail(err)
	}
}

// waitFor tries until it works or the time is over.
func waitFor(within time.Duration, try func() bool) bool {
	for end := time.Now().Add(within); ; {
		if try() {
			return true
		}
		if time.Now().After(end) {
			return false
		}
		time.Sleep(300 * time.Millisecond)
	}
}
