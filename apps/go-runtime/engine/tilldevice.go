package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Device settings on the till's own screen: Wi-Fi, Bluetooth, printer,
// scanner, brightness, time, restart and shut down. The shop never sees
// Linux, so this is where they are. What needs root goes through one fixed
// list of commands (`quidtill device ...`, install.sh), never a shell line
// made here. Only this computer can ask, and only a page of the till.

const tillHelperSudo = "/usr/bin/sudo"

// tillHelper runs one command of that list. input goes in by the keyboard
// line, so a Wi-Fi password is never part of a command.
func tillHelper(ctx context.Context, input string, arguments ...string) (string, error) {
	if tillOnWindows {
		return windowsHelper(ctx, []byte(input), arguments...)
	}
	command := []string{}
	if own := os.Getenv("TILL_HELPER"); own != "" { // tests
		command = append(command, own)
	} else {
		script := "/usr/bin/quidtill" // from the till file; the install link writes the other one
		if _, err := os.Stat(script); err != nil {
			script = "/usr/local/bin/quidtill"
		}
		command = append(command, tillHelperSudo, "-n", script, "device")
	}
	command = append(command, arguments...)
	run := exec.CommandContext(ctx, command[0], command[1:]...)
	run.Stdin = strings.NewReader(input)
	var out, problem bytes.Buffer
	run.Stdout, run.Stderr = &out, &problem
	if err := run.Run(); err != nil {
		words := strings.TrimSpace(problem.String())
		if words == "" {
			words = strings.TrimSpace(out.String())
		}
		log.Printf("till: device %s: %v: %s", arguments[0], err, limitText(words, 300))
		return out.String(), &Error{Code: CodeUnavailable, Message: tillHelperWords(words)}
	}
	return out.String(), nil
}

// tillHelperWords: the last line, without the program's own prefixes.
func tillHelperWords(text string) string {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	last := strings.TrimSpace(lines[len(lines)-1])
	if strings.Contains(text, "Secrets were required") || strings.Contains(text, "802-11-wireless-security") || strings.Contains(text, "property is invalid") {
		return "The Wi-Fi password is not right"
	}
	for _, prefix := range []string{"Error: ", "Stopped: ", "Failed to "} {
		last = strings.TrimPrefix(last, prefix)
	}
	if last == "" {
		return "That did not work. Try again."
	}
	return limitText(strings.ToUpper(last[:1])+last[1:], 200)
}

func (server *Server) tillDeviceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /till-device", server.handleTillDevicePage)
	mux.HandleFunc("GET /till-local/{part}", tillLocal(server.tillDeviceRead))
	mux.HandleFunc("POST /till-local/{part}", tillLocal(server.tillDeviceDo))
	mux.HandleFunc("POST /till-local/usb-print", tillPrintUSB)
}

// tillLocal: only this computer, and only a page the till itself serves (a
// page from anywhere else cannot send the X-Till line).
func tillLocal(run func(*http.Request, string) (any, error)) http.HandlerFunc {
	return func(writer http.ResponseWriter, request *http.Request) {
		host, _, _ := net.SplitHostPort(request.RemoteAddr)
		address := net.ParseIP(host)
		origin, _ := url.Parse(request.Header.Get("Origin"))
		if address == nil || !address.IsLoopback() || request.Header.Get("X-Till") != "1" ||
			request.Header.Get("Origin") != "" && (origin == nil || origin.Host != request.Host) {
			http.NotFound(writer, request)
			return
		}
		writer.Header().Set("Cache-Control", "no-store")
		answer, err := run(request, request.PathValue("part"))
		if err != nil {
			writeUIError(writer, err)
			return
		}
		writeJSON(writer, http.StatusOK, answer)
	}
}

// ---- reading ----

func (server *Server) tillDeviceRead(request *http.Request, part string) (any, error) {
	ctx, stop := context.WithTimeout(request.Context(), 40*time.Second)
	defer stop()
	switch part {
	case "about":
		return server.tillAbout(ctx), nil
	case "wifi":
		scan := "auto"
		if request.URL.Query().Get("scan") == "1" {
			scan = "yes"
		}
		text, err := tillHelper(ctx, "", "wifi", scan)
		if err != nil {
			return nil, err
		}
		return readWifi(text), nil
	case "bluetooth":
		scan := "no"
		if request.URL.Query().Get("scan") == "1" {
			scan = "yes"
		}
		text, err := tillHelper(ctx, "", "bluetooth", scan)
		if err != nil {
			return nil, err
		}
		return readBluetooth(text), nil
	case "printers":
		return map[string]any{"printers": tillPrinters(ctx)}, nil
	case "screen":
		if tillOnWindows {
			text, err := tillHelper(ctx, "", "brightness")
			percent, _ := strconv.Atoi(strings.TrimSpace(text))
			if err != nil || percent == 0 {
				percent = 100
			}
			return map[string]any{"brightness": percent}, nil
		}
		return map[string]any{"brightness": tillBrightness()}, nil
	case "time":
		text, err := tillHelper(ctx, "", "time")
		if err != nil {
			return nil, err
		}
		values := readLines(text)
		return map[string]any{"zone": values["Timezone"], "auto": values["NTP"] == "yes", "right": values["NTPSynchronized"] == "yes",
			"now": time.Now().Format("2006-01-02T15:04")}, nil
	case "zones":
		text, err := tillHelper(ctx, "", "zones")
		if err != nil {
			return nil, err
		}
		zones := strings.Fields(text)
		if tillOnWindows { // one on a line: "GMT Standard Time"
			zones = strings.FieldsFunc(text, func(char rune) bool { return char == '\n' || char == '\r' })
		}
		return map[string]any{"zones": zones}, nil
	}
	return nil, &Error{Code: CodeNotFound, Message: "Unknown setting"}
}

func readLines(text string) map[string]string {
	values := map[string]string{}
	for _, line := range strings.Split(text, "\n") {
		if name, value, ok := strings.Cut(strings.TrimSpace(line), "="); ok {
			values[name] = value
		}
	}
	return values
}

func (server *Server) tillAbout(ctx context.Context) map[string]any {
	about := map[string]any{"program": tillProgram(), "remote": readTillRemote().ID, "help": tillHelpReady(ctx), "address": ownAddresses(), "paired": false,
		"leave": os.Getenv("TILL_LEAVE") == "1"} // a computer that is more than a till: Quidtill can be closed
	if server.till == nil {
		return about
	}
	status := server.till.status()
	about["paired"], about["status"], about["app"] = true, status, status.App
	if tenant := server.till.tenantID(); tenant != "" {
		if pkg := server.loader.currentByAPIFold(tenant, status.App); pkg != nil {
			about["version"] = pkg.app.Version
		}
		rows, err := server.till.database.query(ctx, `SELECT update_at, auto_update FROM md_app_update_settings
WHERE tenant_id = $1 AND lower(app_api) = lower($2)`, tenant, status.App)
		about["updateAt"], about["autoUpdate"] = "03:00", true
		if err == nil && len(rows) > 0 {
			about["updateAt"], about["autoUpdate"] = rowString(rows[0], "update_at"), rowBool(rows[0], "auto_update")
		}
	}
	return about
}

func ownAddresses() []string {
	found := []string{}
	interfaces, _ := net.Interfaces()
	for _, card := range interfaces {
		if card.Flags&net.FlagLoopback != 0 || card.Flags&net.FlagUp == 0 {
			continue
		}
		addresses, _ := card.Addrs()
		for _, address := range addresses {
			if network, ok := address.(*net.IPNet); ok && network.IP.To4() != nil {
				found = append(found, network.IP.String())
			}
		}
	}
	return found
}

type wifiNetwork struct {
	Name   string `json:"name"`
	Signal int    `json:"signal"`
	Locked bool   `json:"locked"`
	Used   bool   `json:"used"`
	Saved  bool   `json:"saved"`
}

// nmcliFields splits one line of `nmcli -t`: ":" between, "\:" and "\\" inside.
func nmcliFields(line string) []string {
	fields, field := []string{}, strings.Builder{}
	for index := 0; index < len(line); index++ {
		switch {
		case line[index] == '\\' && index+1 < len(line):
			index++
			field.WriteByte(line[index])
		case line[index] == ':':
			fields = append(fields, field.String())
			field.Reset()
		default:
			field.WriteByte(line[index])
		}
	}
	return append(fields, field.String())
}

// readWifi reads the parts `quidtill device wifi` prints: [radio], [saved],
// [networks], [cable]. Each network once, the strongest signal, best first.
func readWifi(text string) map[string]any {
	part, on, present := "", false, false
	saved, best, cable := map[string]bool{}, map[string]*wifiNetwork{}, false
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			part = strings.Trim(line, "[]")
			continue
		}
		if line == "" {
			continue
		}
		fields := nmcliFields(line)
		switch part {
		case "radio":
			on = line == "enabled"
		case "cards":
			if len(fields) == 3 {
				present = present || fields[1] == "wifi"
				cable = cable || fields[1] == "ethernet" && fields[2] == "connected"
			}
		case "saved":
			if len(fields) == 2 && fields[0] == "802-11-wireless" {
				saved[fields[1]] = true
			}
		case "networks":
			if len(fields) != 4 || fields[3] == "" {
				continue
			}
			signal, _ := strconv.Atoi(fields[1])
			network := &wifiNetwork{Name: fields[3], Signal: signal, Locked: fields[2] != "" && fields[2] != "--", Used: fields[0] == "*"}
			if held := best[network.Name]; held != nil {
				held.Used, held.Signal = held.Used || network.Used, max(held.Signal, network.Signal)
				continue
			}
			best[network.Name] = network
		}
	}
	list := []*wifiNetwork{}
	for name, network := range best {
		network.Saved = saved[name]
		list = append(list, network)
	}
	slices.SortFunc(list, func(one, other *wifiNetwork) int {
		if one.Used != other.Used {
			if one.Used {
				return -1
			}
			return 1
		}
		if one.Signal != other.Signal {
			return other.Signal - one.Signal
		}
		return strings.Compare(one.Name, other.Name)
	})
	return map[string]any{"present": present, "on": on, "cable": cable, "networks": list}
}

type bluetoothDevice struct {
	Address   string `json:"address"`
	Name      string `json:"name"`
	Paired    bool   `json:"paired"`
	Connected bool   `json:"connected"`
}

var (
	bluetoothLine    = regexp.MustCompile(`Device ([0-9A-F]{2}(?::[0-9A-F]{2}){5})(?: (.*))?$`)
	bluetoothAddress = regexp.MustCompile(`^[0-9A-F]{2}(:[0-9A-F]{2}){5}$`)
	bluetoothNoName  = regexp.MustCompile(`^[0-9A-F]{2}(-[0-9A-F]{2}){5}$`)
)

func readBluetooth(text string) map[string]any {
	part, present, on := "", false, false
	devices, order := map[string]*bluetoothDevice{}, []string{}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			part = strings.Trim(line, "[]")
			continue
		}
		if part == "show" {
			present = present || strings.HasPrefix(line, "Controller ")
			on = on || line == "Powered: yes"
			continue
		}
		match := bluetoothLine.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		device := devices[match[1]]
		if device == nil {
			device = &bluetoothDevice{Address: match[1], Name: match[2]}
			devices[match[1]] = device
			order = append(order, match[1])
		}
		device.Paired = device.Paired || part == "paired"
		device.Connected = device.Connected || part == "connected"
	}
	list := []*bluetoothDevice{}
	for _, address := range order {
		device := devices[address]
		// Phones and beacons passing by have no name: nothing to choose.
		if !device.Paired && (device.Name == "" || bluetoothNoName.MatchString(device.Name)) {
			continue
		}
		list = append(list, device)
	}
	slices.SortStableFunc(list, func(one, other *bluetoothDevice) int {
		rank := func(device *bluetoothDevice) int {
			switch {
			case device.Connected:
				return 0
			case device.Paired:
				return 1
			}
			return 2
		}
		return rank(one) - rank(other)
	})
	return map[string]any{"present": present, "on": on, "devices": list}
}

type tillPrinter struct {
	ID   string `json:"id"` // usb:/dev/usb/lp0, serial:/dev/serial/by-id/..., cups:Name, or "" when it cannot be tested here
	Name string `json:"name"`
	How  string `json:"how"`
	// Windows only: a USB printer the pages print to through the till (tillUSBScript).
	Vendor  int    `json:"vendor,omitempty"`
	Product int    `json:"product,omitempty"`
	Serial  string `json:"serial,omitempty"`
}

// tillPrinters: what looks like a printer on this computer.
func tillPrinters(ctx context.Context) []tillPrinter {
	if tillOnWindows {
		return windowsPrinters(ctx)
	}
	found, named := []tillPrinter{}, map[string]bool{}
	text := func(path string) string {
		content, _ := os.ReadFile(path)
		return strings.TrimSpace(string(content))
	}
	ports, _ := filepath.Glob("/sys/class/usbmisc/lp*")
	for _, port := range ports {
		name := "USB printer"
		if device, err := filepath.EvalSymlinks(filepath.Join(port, "device")); err == nil {
			parent := filepath.Dir(device)
			if words := strings.TrimSpace(text(filepath.Join(parent, "manufacturer")) + " " + text(filepath.Join(parent, "product"))); words != "" {
				name = words
			}
			named[parent] = true
		}
		found = append(found, tillPrinter{ID: "usb:/dev/usb/" + filepath.Base(port), Name: name, How: "USB"})
	}
	classes, _ := filepath.Glob("/sys/bus/usb/devices/*/bInterfaceClass")
	for _, class := range classes {
		if text(class) != "07" {
			continue
		}
		device, err := filepath.EvalSymlinks(filepath.Dir(class))
		if err != nil || named[filepath.Dir(device)] {
			continue
		}
		parent := filepath.Dir(device)
		named[parent] = true
		name := strings.TrimSpace(text(filepath.Join(parent, "manufacturer")) + " " + text(filepath.Join(parent, "product")))
		if name == "" {
			name = "USB printer"
		}
		found = append(found, tillPrinter{Name: name, How: "USB, in use by the till: print a receipt to test it"})
	}
	serial, _ := filepath.Glob("/dev/serial/by-id/*")
	for _, port := range serial {
		found = append(found, tillPrinter{ID: "serial:" + port, Name: strings.ReplaceAll(strings.TrimPrefix(filepath.Base(port), "usb-"), "_", " "), How: "Serial cable"})
	}
	if out, err := exec.CommandContext(ctx, "lpstat", "-e").Output(); err == nil {
		for _, name := range strings.Fields(string(out)) {
			found = append(found, tillPrinter{ID: "cups:" + name, Name: name, How: "Network or office printer"})
		}
	}
	return found
}

// ---- brightness ----

func brightnessFile() string { return filepath.Join(os.Getenv("HOME"), ".brightness") }

func backlightDirectory() string {
	screens, _ := filepath.Glob("/sys/class/backlight/*")
	if len(screens) == 0 {
		return ""
	}
	return screens[0]
}

func readNumber(path string) int {
	content, _ := os.ReadFile(path)
	number, _ := strconv.Atoi(strings.TrimSpace(string(content)))
	return number
}

func tillBrightness() int {
	if directory := backlightDirectory(); directory != "" {
		if full := readNumber(filepath.Join(directory, "max_brightness")); full > 0 {
			return readNumber(filepath.Join(directory, "brightness")) * 100 / full
		}
	}
	if kept := readNumber(brightnessFile()); kept > 0 {
		return kept
	}
	return 100
}

// setBrightness: the screen's own light where Linux can reach it, else the
// picture is made darker (most till monitors). The session puts it back after a restart.
func setBrightness(ctx context.Context, percent int) error {
	percent = min(100, max(30, percent)) // never black: nobody could turn it up again
	if tillOnWindows || backlightDirectory() != "" {
		_, err := tillHelper(ctx, "", "backlight", strconv.Itoa(percent))
		return err
	}
	if err := os.WriteFile(brightnessFile(), []byte(strconv.Itoa(percent)+"\n"), 0o600); err != nil {
		return err
	}
	apply := exec.CommandContext(ctx, "/usr/local/lib/quidtill/brightness")
	apply.Env = append(os.Environ(), "DISPLAY=:0", "XAUTHORITY="+filepath.Join(os.Getenv("HOME"), ".Xauthority"))
	if out, err := apply.CombinedOutput(); err != nil {
		log.Printf("till: brightness: %v: %s", err, limitText(string(out), 200))
		return &Error{Code: CodeUnavailable, Message: "This screen's brightness cannot be changed here. Use its own buttons."}
	}
	return nil
}

// ---- doing ----

var (
	windowsZone  = regexp.MustCompile(`^[A-Za-z0-9 .()+-]{3,64}$`)
	zonePattern  = regexp.MustCompile(`^[A-Za-z0-9_+-]+(/[A-Za-z0-9_+-]+){0,2}$`)
	clockPattern = regexp.MustCompile(`^20\d\d-\d\d-\d\d \d\d:\d\d$`)
)

type tillDeviceOrder struct {
	On       *bool  `json:"on"`
	Name     string `json:"name"`
	Password string `json:"password"`
	Address  string `json:"address"`
	ID       string `json:"id"`
	Percent  int    `json:"percent"`
	Zone     string `json:"zone"`
	At       string `json:"at"`
}

func (server *Server) tillDeviceDo(request *http.Request, part string) (any, error) {
	var order tillDeviceOrder
	if err := readJSON(request, &order); err != nil {
		return nil, uiInvalid("Invalid request body")
	}
	ctx, stop := context.WithTimeout(request.Context(), 75*time.Second)
	defer stop()
	run := func(input string, arguments ...string) (any, error) {
		_, err := tillHelper(ctx, input, arguments...)
		return map[string]any{"ok": err == nil}, err
	}
	onOff := func() (string, error) {
		if order.On == nil {
			return "", uiInvalid("Choose on or off")
		}
		return map[bool]string{true: "on", false: "off"}[*order.On], nil
	}
	oneLine := func(text string, least, most int) bool {
		return len(text) >= least && len(text) <= most && !strings.ContainsFunc(text, func(char rune) bool { return char < 0x20 || char == 0x7f })
	}
	switch part {
	case "wifi-power", "bluetooth-power", "clock-auto":
		state, err := onOff()
		if err != nil {
			return nil, err
		}
		return run("", part, state)
	case "wifi-join":
		if !oneLine(order.Name, 1, 32) || order.Password != "" && !oneLine(order.Password, 8, 63) {
			return nil, uiInvalid("A Wi-Fi password has 8 characters or more")
		}
		return run(order.Name+"\n"+order.Password+"\n", part)
	case "wifi-forget":
		if !oneLine(order.Name, 1, 32) {
			return nil, uiInvalid("Choose a network")
		}
		return run(order.Name+"\n", part)
	case "bluetooth-pair", "bluetooth-connect", "bluetooth-forget":
		if !bluetoothAddress.MatchString(order.Address) {
			return nil, uiInvalid("Choose a device")
		}
		return run("", part, order.Address)
	case "printer-test":
		return map[string]any{"ok": true}, testPrinter(ctx, order.ID)
	case "screen":
		return map[string]any{"ok": true}, setBrightness(ctx, order.Percent)
	case "zone":
		if !zonePattern.MatchString(order.Zone) && !(tillOnWindows && windowsZone.MatchString(order.Zone)) {
			return nil, uiInvalid("Choose a time zone")
		}
		return run("", part, order.Zone)
	case "clock":
		at := strings.Replace(order.At, "T", " ", 1)
		if !clockPattern.MatchString(at) {
			return nil, uiInvalid("Choose the date and time")
		}
		return run("", part, at)
	case "restart-till", "restart", "shutdown":
		return run("", part)
	case "update":
		if server.till == nil {
			return nil, uiInvalid("Link this till first")
		}
		server.till.stateMu.Lock()
		server.till.updateNow = true
		server.till.stateMu.Unlock()
		select {
		case server.till.checkApps <- struct{}{}:
		default:
		}
		return map[string]any{"ok": true}, nil
	}
	return nil, &Error{Code: CodeNotFound, Message: "Unknown setting"}
}

// testPrinter prints a few words on one of the printers just listed.
func testPrinter(ctx context.Context, id string) error {
	if id == "" || !slices.ContainsFunc(tillPrinters(ctx), func(printer tillPrinter) bool { return printer.ID == id }) {
		return uiInvalid("This printer is no longer there. Check its cable and power.")
	}
	ctx, stop := context.WithTimeout(ctx, 12*time.Second)
	defer stop()
	if tillOnWindows {
		_, err := windowsHelper(ctx, nil, "printer-test", id)
		return err
	}
	how, where, _ := strings.Cut(id, ":")
	words := "Quidtill test\n" + time.Now().Format("2 Jan 2006 15:04") + "\nThis printer works.\n"
	var run *exec.Cmd
	switch how {
	case "cups":
		run = exec.CommandContext(ctx, "lp", "-d", where, "-t", "Quidtill test")
	case "serial":
		if out, err := exec.CommandContext(ctx, "stty", "-F", where, "9600", "raw", "-echo").CombinedOutput(); err != nil {
			log.Printf("till: printer test: %v: %s", err, limitText(string(out), 200))
		}
		fallthrough
	default:
		words = "\x1b@" + words + "\n\n\n\n\x1dVB\x00" // start clean, print, cut
		run = exec.CommandContext(ctx, "dd", "of="+where, "conv=notrunc,nocreat", "status=none")
	}
	run.Stdin = strings.NewReader(words)
	if out, err := run.CombinedOutput(); err != nil {
		log.Printf("till: printer test %s: %v: %s", id, err, limitText(string(out), 200))
		return &Error{Code: CodeUnavailable, Message: "The printer did not take the test. Check its power, paper and cable."}
	}
	return nil
}

// handleTillDevicePage: the Device settings screen.
func (server *Server) handleTillDevicePage(writer http.ResponseWriter, _ *http.Request) {
	page, err := tillInstallFiles.ReadFile("till/device.html")
	if err != nil {
		http.Error(writer, "not found", http.StatusNotFound)
		return
	}
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	_, _ = writer.Write(page)
}

// ---- the till window's own files ----

var tillWindowFiles = []string{"main.js", "keyboard.js", "package.json"}

// tillWindowStamp says which till window belongs to this program.
func tillWindowStamp() string {
	hash := sha256.New()
	for _, name := range tillWindowFiles {
		content, _ := tillInstallFiles.ReadFile("till/app/" + name)
		_, _ = hash.Write(content)
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// PutTillWindow: this program brings its own till window. After an update by
// itself, the window's files are put in place; the window opens again when
// nobody is using the till (main.js sees the new stamp).
func PutTillWindow() {
	program, err := os.Executable()
	if err != nil {
		return
	}
	directory := filepath.Join(filepath.Dir(program), "electron", "resources", "app")
	if info, err := os.Stat(directory); err != nil || !info.IsDir() {
		return
	}
	for _, name := range tillWindowFiles {
		wanted, err := tillInstallFiles.ReadFile("till/app/" + name)
		if err != nil {
			continue
		}
		path := filepath.Join(directory, name)
		if held, err := os.ReadFile(path); err == nil && bytes.Equal(held, wanted) {
			continue
		}
		if err := os.WriteFile(path+".part", wanted, 0o644); err == nil {
			err = renameFile(path+".part", path)
		}
		if err != nil {
			log.Printf("till: window file %s: %v", name, err)
		}
	}
}

// tillKeyScript (till): the app's pages know this computer by the till's own
// key, as this server does. With a key of the browser's own, a sale saved
// here and the page looking for it would speak of two devices.
func (server *Server) tillKeyScript(ctx context.Context) string {
	key := server.till.ownKey(ctx)
	if key == "" {
		return ""
	}
	return "<script>window.__uneDeviceKey=" + strconv.Quote(key) + "</script>"
}

// ownKey: the device key of this till's Named Device, "" when not known yet.
func (till *tillSync) ownKey(ctx context.Context) string {
	id, tenant := till.thisTill(), till.tenantID()
	if id == "" || tenant == "" {
		return ""
	}
	native, err := till.core.nativeMetadata(ctx, tenant, tillObject)
	if err != nil {
		return ""
	}
	rows, err := till.database.query(ctx, fmt.Sprintf("SELECT to_jsonb(t)::text AS row FROM %q t WHERE id = $1", native.tableName), id)
	if err != nil || len(rows) == 0 {
		return ""
	}
	values, err := nativeRowValues(rowString(rows[0], "row"), native.fields)
	if err != nil {
		return ""
	}
	key := strings.Trim(string(values["DeviceId"]), `"`)
	if !deviceKeyPattern.MatchString(key) {
		return ""
	}
	return key
}

func tillLogo() string {
	content, err := tillInstallFiles.ReadFile("till/logo.png")
	if err != nil {
		return ""
	}
	return html.EscapeString("data:image/png;base64," + base64.StdEncoding.EncodeToString(content))
}
