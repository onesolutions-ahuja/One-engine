//go:build windows

package main

import (
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Printers on a Windows till. A USB receipt printer is written to directly,
// as on Linux: no driver to install and no print queue in between.

type printer struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	How     string `json:"how"`
	Vendor  int    `json:"vendor,omitempty"`
	Product int    `json:"product,omitempty"`
	Serial  string `json:"serial,omitempty"`
}

var (
	// GUID_DEVINTERFACE_USBPRINT: what Windows' own usbprint makes of every USB printer.
	usbPrinters = windows.GUID{Data1: 0x28d78fad, Data2: 0x5a12, Data3: 0x11d1, Data4: [8]byte{0xae, 0x5b, 0x00, 0x00, 0xf8, 0x03, 0xa8, 0xc2}}
	usbPath     = regexp.MustCompile(`(?i)^\\\\\?\\usb#(vid_([0-9a-f]{4})&pid_([0-9a-f]{4})(?:&mi_[0-9a-f]{2})?)#([^#]*)#\{`)

	winspool         = windows.NewLazySystemDLL("winspool.drv")
	procEnumPrinters = winspool.NewProc("EnumPrintersW")
	procOpenPrinter  = winspool.NewProc("OpenPrinterW")
	procStartDoc     = winspool.NewProc("StartDocPrinterW")
	procWritePrinter = winspool.NewProc("WritePrinter")
	procEndDoc       = winspool.NewProc("EndDocPrinter")
	procClosePrinter = winspool.NewProc("ClosePrinter")
	procSetCommState = kernel32.NewProc("SetCommState")
	procBuildCommDCB = kernel32.NewProc("BuildCommDCBW")
	procCommTimeouts = kernel32.NewProc("SetCommTimeouts")
)

func usbList() []printer {
	found := []printer{}
	paths, err := windows.CM_Get_Device_Interface_List("", &usbPrinters, windows.CM_GET_DEVICE_INTERFACE_LIST_PRESENT)
	if err != nil {
		return found
	}
	for _, path := range paths {
		if one, ok := readUSBPath(path); ok {
			if name := deviceName(path); name != "" {
				one.Name = name
			}
			found = append(found, one)
		}
	}
	return found
}

// readUSBPath: \\?\usb#vid_04b8&pid_0202#J7ZF049276#{28d78fad-...}
func readUSBPath(path string) (printer, bool) {
	parts := usbPath.FindStringSubmatch(path)
	if parts == nil {
		return printer{}, false
	}
	vendor, _ := strconv.ParseInt(parts[2], 16, 32)
	product, _ := strconv.ParseInt(parts[3], 16, 32)
	one := printer{ID: "usb:" + path, Name: "USB printer", How: "USB", Vendor: int(vendor), Product: int(product)}
	// With no serial number of its own Windows makes up one with & in it.
	if !strings.Contains(parts[4], "&") {
		one.Serial = strings.ToUpper(parts[4])
	}
	return one, true
}

// deviceName: what the printer calls itself, as Windows heard it over the cable.
func deviceName(path string) string {
	parts := usbPath.FindStringSubmatch(path)
	if parts == nil {
		return ""
	}
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Enum\USBPRINT`, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return ""
	}
	defer key.Close()
	models, _ := key.ReadSubKeyNames(-1)
	for _, model := range models {
		// Its parent is the USB device: ParentIdPrefix ties them.
		parent, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Enum\USB\`+parts[1]+`\`+parts[4], registry.QUERY_VALUE)
		if err != nil {
			return ""
		}
		prefix, _, _ := parent.GetStringValue("ParentIdPrefix")
		parent.Close()
		copies, err := registry.OpenKey(key, model, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		ids, _ := copies.ReadSubKeyNames(-1)
		copies.Close()
		for _, id := range ids {
			if prefix != "" && strings.HasPrefix(strings.ToLower(id), strings.ToLower(prefix)) {
				return strings.TrimSpace(strings.ReplaceAll(strings.TrimRight(model, "0123456789ABCDEFabcdef"), "_", " "))
			}
		}
	}
	return ""
}

func printers() []printer {
	found := usbList()
	ports := []string{}
	if key, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DEVICEMAP\SERIALCOMM`, registry.QUERY_VALUE); err == nil {
		names, _ := key.ReadValueNames(-1)
		for _, name := range names {
			if port, _, err := key.GetStringValue(name); err == nil {
				ports = append(ports, port)
			}
		}
		key.Close()
	}
	sort.Strings(ports)
	for _, port := range ports {
		found = append(found, printer{ID: "serial:" + port, Name: port, How: "Serial cable"})
	}
	for _, name := range queues() {
		found = append(found, printer{ID: "windows:" + name, Name: name, How: "Windows printer"})
	}
	return found
}

// queues: the printers in Windows' own list, without the ones that only make files.
func queues() []string {
	const local, connections = 2, 4
	var need, count uint32
	_, _, _ = procEnumPrinters.Call(local|connections, 0, 4, 0, 0, uintptr(unsafe.Pointer(&need)), uintptr(unsafe.Pointer(&count)))
	if need == 0 {
		return nil
	}
	buffer := make([]byte, need)
	if ok, _, _ := procEnumPrinters.Call(local|connections, 0, 4, uintptr(unsafe.Pointer(&buffer[0])), uintptr(need), uintptr(unsafe.Pointer(&need)), uintptr(unsafe.Pointer(&count))); ok == 0 {
		return nil
	}
	type info struct { // PRINTER_INFO_4W
		name, server *uint16
		attributes   uint32
	}
	names := []string{}
	for _, one := range unsafe.Slice((*info)(unsafe.Pointer(&buffer[0])), count) {
		name := windows.UTF16PtrToString(one.name)
		if lower := strings.ToLower(name); strings.Contains(lower, "pdf") || strings.Contains(lower, "xps") || strings.Contains(lower, "onenote") || strings.Contains(lower, "fax") {
			continue
		}
		names = append(names, name)
	}
	return names
}

var usbQueue sync.Mutex

// usbPrint sends bytes to a USB printer that is plugged in now.
func usbPrint(id string, content []byte) error {
	path, isUSB := strings.CutPrefix(id, "usb:")
	known := false
	for _, one := range usbList() {
		known = known || one.ID == id
	}
	if !isUSB || !known {
		return errors.New("The USB printer is not there any more. Check it is on and plugged in.")
	}
	usbQueue.Lock()
	defer usbQueue.Unlock()
	return writeDevice(path, content, nil)
}

// writeDevice writes to a printer's own port, and gives up when it does not take it.
func writeDevice(path string, content []byte, prepare func(windows.Handle) error) error {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	handle, err := windows.CreateFile(name, windows.GENERIC_WRITE|windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil,
		windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL|windows.FILE_FLAG_OVERLAPPED, 0)
	if err != nil {
		// A serial port is one program's at a time, and is not shared.
		if handle, err = windows.CreateFile(name, windows.GENERIC_WRITE|windows.GENERIC_READ, 0, nil,
			windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL|windows.FILE_FLAG_OVERLAPPED, 0); err != nil {
			return errors.New("The printer is in use by another program, or it is off.")
		}
	}
	defer windows.CloseHandle(handle)
	if prepare != nil {
		if err := prepare(handle); err != nil {
			return err
		}
	}
	event, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(event)
	for len(content) > 0 {
		piece := content[:min(len(content), 8192)]
		wait := windows.Overlapped{HEvent: event}
		var written uint32
		err := windows.WriteFile(handle, piece, &written, &wait)
		if err == windows.ERROR_IO_PENDING {
			if state, _ := windows.WaitForSingleObject(event, 15000); state != windows.WAIT_OBJECT_0 {
				_ = windows.CancelIoEx(handle, &wait)
				_ = windows.GetOverlappedResult(handle, &wait, &written, true)
				return errors.New("The printer did not answer. Check it is on, has paper and is plugged in.")
			}
			err = windows.GetOverlappedResult(handle, &wait, &written, true)
		}
		if err != nil || written == 0 {
			return errors.New("The printer did not answer. Check it is on, has paper and is plugged in.")
		}
		content = content[written:]
		_ = windows.ResetEvent(event)
	}
	return nil
}

// printerTest prints a few words on one of the printers in the list.
func printerTest(id string) error {
	how, where, _ := strings.Cut(id, ":")
	words := "\x1b@Quidtill test\n" + time.Now().Format("2 Jan 2006 15:04") + "\nThis printer works.\n\n\n\n\n\x1dVB\x00" // start clean, print, cut
	switch how {
	case "usb":
		return usbPrint(id, []byte(words))
	case "serial":
		if !regexp.MustCompile(`^COM\d{1,3}$`).MatchString(where) {
			return errors.New("unknown port")
		}
		return writeDevice(`\\.\`+where, []byte(words), func(port windows.Handle) error { return serialSpeed(port, 9600) })
	case "windows":
		return queuePrint(where, []byte(words))
	}
	return errors.New("unknown printer")
}

func serialSpeed(port windows.Handle, speed int) error {
	dcb := make([]byte, 28)
	*(*uint32)(unsafe.Pointer(&dcb[0])) = 28
	words, _ := windows.UTF16PtrFromString(fmt.Sprintf("baud=%d parity=N data=8 stop=1", speed))
	if ok, _, err := procBuildCommDCB.Call(uintptr(unsafe.Pointer(words)), uintptr(unsafe.Pointer(&dcb[0]))); ok == 0 {
		return err
	}
	if ok, _, err := procSetCommState.Call(uintptr(port), uintptr(unsafe.Pointer(&dcb[0]))); ok == 0 {
		return err
	}
	limits := [5]uint32{0, 0, 0, 0, 15000}
	_, _, _ = procCommTimeouts.Call(uintptr(port), uintptr(unsafe.Pointer(&limits[0])))
	return nil
}

// queuePrint: printer language straight through a printer of Windows' own list.
func queuePrint(name string, content []byte) error {
	wrong := errors.New("The printer did not take the test. Check its power, paper and cable.")
	who, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return err
	}
	var handle windows.Handle
	if ok, _, _ := procOpenPrinter.Call(uintptr(unsafe.Pointer(who)), uintptr(unsafe.Pointer(&handle)), 0); ok == 0 {
		return errors.New("This printer is no longer there. Check its cable and power.")
	}
	defer procClosePrinter.Call(uintptr(handle))
	title, _ := windows.UTF16PtrFromString("Quidtill test")
	raw, _ := windows.UTF16PtrFromString("RAW")
	job := struct{ title, file, kind *uint16 }{title, nil, raw} // DOC_INFO_1W
	if ok, _, _ := procStartDoc.Call(uintptr(handle), 1, uintptr(unsafe.Pointer(&job))); ok == 0 {
		return wrong
	}
	defer procEndDoc.Call(uintptr(handle))
	var written uint32
	if ok, _, _ := procWritePrinter.Call(uintptr(handle), uintptr(unsafe.Pointer(&content[0])), uintptr(len(content)), uintptr(unsafe.Pointer(&written))); ok == 0 || int(written) != len(content) {
		return wrong
	}
	return nil
}
