//go:build windows

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// The fixed list of commands of Device settings, as `quidtill device` on
// Linux: every value is checked again here. What it prints has the form of
// Linux's tools, which the till's server reads (tilldevice.go).

var (
	zoneName     = regexp.MustCompile(`^[A-Za-z0-9 .()+-]{3,64}$`)
	clockTime    = regexp.MustCompile(`^20\d\d-\d\d-\d\d \d\d:\d\d$`)
	kernel32     = windows.NewLazySystemDLL("kernel32.dll")
	setLocalTime = kernel32.NewProc("SetLocalTime")
)

func (own *service) device(ctx context.Context, input []byte, what string, more ...string) (string, error) {
	value := more[0]
	on := value == "on"
	if strings.HasSuffix(what, "-power") || what == "clock-auto" {
		if !on && value != "off" {
			return "", errors.New("on or off")
		}
	}
	lines := strings.SplitN(strings.ReplaceAll(string(input), "\r\n", "\n"), "\n", 3)
	switch what {
	case "wifi":
		return wifiList(value == "yes"), nil
	case "wifi-power":
		return "", wifiPower(on)
	case "wifi-join":
		if len(lines) < 2 || lines[0] == "" {
			return "", errors.New("choose a network")
		}
		return "", wifiJoin(lines[0], lines[1])
	case "wifi-forget":
		return "", wifiForget(lines[0])
	case "bluetooth":
		return bluetoothList(value == "yes"), nil
	case "bluetooth-power":
		return "", bluetoothPower(ctx, on)
	case "bluetooth-pair":
		return "", bluetoothPair(value)
	case "bluetooth-connect":
		return "", bluetoothConnect(value)
	case "bluetooth-forget":
		return "", bluetoothForget(value)
	case "printers":
		content, err := json.Marshal(printers())
		return string(content), err
	case "printer-test":
		return "", printerTest(value)
	case "usb-print":
		return "", usbPrint(value, input)
	case "brightness":
		if percent, err := laptopLight(ctx); err == nil {
			return strconv.Itoa(percent), nil
		}
		content, err := askTheirSession(8*time.Second, "brightness")
		return strings.TrimSpace(string(content)), err
	case "backlight":
		percent, err := strconv.Atoi(value)
		if err != nil || percent < 30 || percent > 100 {
			return "", errors.New("30 to 100")
		}
		if _, err := laptopLight(ctx); err == nil {
			return powershell(ctx, "Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]0;Brightness=[byte]"+value+"} | Out-Null")
		}
		if _, err := askTheirSession(8*time.Second, "brightness", value); err != nil {
			return "", errors.New("This screen's brightness cannot be changed here. Use its own buttons.")
		}
		return "", nil
	case "time":
		zone, err := hiddenOutput(ctx, "tzutil.exe", "/g")
		auto := clockFromInternet()
		return "Timezone=" + strings.TrimSpace(zone) + "\nNTP=" + yes(auto) + "\nNTPSynchronized=" + yes(auto && clockRight(ctx)) + "\n", err
	case "zones":
		text, err := hiddenOutput(ctx, "tzutil.exe", "/l")
		names := []string{} // a name for people, the name itself, an empty line
		for _, part := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n\n") {
			if pair := strings.Split(strings.TrimSpace(part), "\n"); len(pair) == 2 {
				names = append(names, strings.TrimSpace(pair[1]))
			}
		}
		return strings.Join(names, "\n"), err
	case "zone":
		if !zoneName.MatchString(value) {
			return "", errors.New("unknown time zone")
		}
		if _, err := hiddenOutput(ctx, "tzutil.exe", "/s", value); err != nil {
			return "", err
		}
		// The till's server keeps the zone it started with.
		go own.server.again()
		return "", nil
	case "clock-auto":
		return "", setClockFromInternet(ctx, on)
	case "clock":
		at, err := time.ParseInLocation("2006-01-02 15:04", value, time.UTC)
		if err != nil || !clockTime.MatchString(value) {
			return "", errors.New("unknown date")
		}
		return "", setClock(at)
	case "restart-till":
		go func() {
			time.Sleep(500 * time.Millisecond) // the answer first
			own.server.again()
			closeProgramsIn(filepath.Join(programs(), "till", "electron")) // the session opens it again
		}()
		return "", nil
	case "restart":
		return hiddenOutput(ctx, "shutdown.exe", "/r", "/t", "2")
	case "shutdown":
		return hiddenOutput(ctx, "shutdown.exe", "/s", "/t", "2")
	}
	return "", errors.New("unknown setting")
}

func yes(is bool) string {
	if is {
		return "yes"
	}
	return "no"
}

func hiddenOutput(ctx context.Context, name string, arguments ...string) (string, error) {
	run := exec.CommandContext(ctx, name, arguments...)
	run.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := run.CombinedOutput()
	if err != nil {
		log.Printf("%s: %v: %s", name, err, strings.TrimSpace(string(out)))
		return string(out), errors.New("That did not work. Try again.")
	}
	return string(out), nil
}

func powershell(ctx context.Context, script string) (string, error) {
	return hiddenOutput(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "$ErrorActionPreference='Stop';"+script)
}

// laptopLight: the screen's own light, where Windows can reach it (tablets, all-in-one tills).
func laptopLight(ctx context.Context) (int, error) {
	run := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
		"(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1).CurrentBrightness")
	run.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := run.Output()
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(strings.TrimSpace(string(out)))
}

// ---- the clock ----

const clockKey = `SYSTEM\CurrentControlSet\Services\W32Time\Parameters`

func clockFromInternet() bool {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, clockKey, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	kind, _, _ := key.GetStringValue("Type")
	return kind != "" && !strings.EqualFold(kind, "NoSync")
}

func setClockFromInternet(ctx context.Context, on bool) error {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, clockKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	if !on {
		if err := key.SetStringValue("Type", "NoSync"); err != nil {
			return err
		}
		_, _ = hiddenOutput(ctx, "net.exe", "stop", "w32time")
		return nil
	}
	if err := key.SetStringValue("NtpServer", "time.windows.com,0x9 pool.ntp.org,0x9 time.cloudflare.com,0x9"); err != nil {
		return err
	}
	if err := key.SetStringValue("Type", "NTP"); err != nil {
		return err
	}
	_, _ = hiddenOutput(ctx, "sc.exe", "config", "w32time", "start=", "auto")
	_, _ = hiddenOutput(ctx, "net.exe", "stop", "w32time")
	_, _ = hiddenOutput(ctx, "net.exe", "start", "w32time")
	go func() {
		within, stop := context.WithTimeout(context.Background(), time.Minute)
		defer stop()
		_, _ = hiddenOutput(within, "w32tm.exe", "/resync", "/force")
	}()
	return nil
}

// clockRight compares with the platform's own clock: what signing in goes by.
func clockRight(ctx context.Context) bool {
	ctx, stop := context.WithTimeout(ctx, 6*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodHead, setting("Platform"), nil)
	if err != nil {
		return false
	}
	response, err := http.DefaultTransport.RoundTrip(request)
	if err != nil {
		return false
	}
	response.Body.Close()
	there, err := http.ParseTime(response.Header.Get("Date"))
	return err == nil && time.Since(there).Abs() < 30*time.Second
}

func setClock(at time.Time) error {
	now := windows.Systemtime{Year: uint16(at.Year()), Month: uint16(at.Month()), Day: uint16(at.Day()), Hour: uint16(at.Hour()), Minute: uint16(at.Minute())}
	if err := allow("SeSystemtimePrivilege"); err != nil {
		return err
	}
	if ok, _, err := setLocalTime.Call(uintptr(unsafe.Pointer(&now))); ok == 0 {
		return fmt.Errorf("the clock was not set: %w", err)
	}
	return nil
}

// allow switches one of this account's rights on.
func allow(right string) error {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		return err
	}
	defer token.Close()
	name, _ := windows.UTF16PtrFromString(right)
	rights := windows.Tokenprivileges{PrivilegeCount: 1}
	if err := windows.LookupPrivilegeValue(nil, name, &rights.Privileges[0].Luid); err != nil {
		return err
	}
	rights.Privileges[0].Attributes = windows.SE_PRIVILEGE_ENABLED
	return windows.AdjustTokenPrivileges(token, false, &rights, 0, nil, nil)
}
