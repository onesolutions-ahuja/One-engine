//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Bluetooth printers and scanners (the kind that pairs), by Windows' own library.

var (
	bthprops      = windows.NewLazySystemDLL("bthprops.cpl")
	btFirstRadio  = bthprops.NewProc("BluetoothFindFirstRadio")
	btCloseRadio  = bthprops.NewProc("BluetoothFindRadioClose")
	btFirstDevice = bthprops.NewProc("BluetoothFindFirstDevice")
	btNextDevice  = bthprops.NewProc("BluetoothFindNextDevice")
	btCloseDevice = bthprops.NewProc("BluetoothFindDeviceClose")
	btInfo        = bthprops.NewProc("BluetoothGetDeviceInfo")
	btRegister    = bthprops.NewProc("BluetoothRegisterForAuthenticationEx")
	btUnregister  = bthprops.NewProc("BluetoothUnregisterAuthentication")
	btAnswer      = bthprops.NewProc("BluetoothSendAuthenticationResponseEx")
	btPair        = bthprops.NewProc("BluetoothAuthenticateDeviceEx")
	btRemove      = bthprops.NewProc("BluetoothRemoveDevice")
	btServices    = bthprops.NewProc("BluetoothEnumerateInstalledServices")
	btSetService  = bthprops.NewProc("BluetoothSetServiceState")
)

type btDevice struct { // BLUETOOTH_DEVICE_INFO
	size       uint32
	_          uint32
	address    uint64
	class      uint32
	connected  int32
	remembered int32
	paired     int32
	seen, used windows.Systemtime
	name       [248]uint16
}

type btSearch struct { // BLUETOOTH_DEVICE_SEARCH_PARAMS
	size                                  uint32
	paired, remembered, unknown, connects int32
	ask                                   int32
	times                                 byte
	radio                                 windows.Handle
}

func btRadio() (windows.Handle, bool) {
	if bthprops.Load() != nil {
		return 0, false
	}
	size := uint32(4)
	var radio windows.Handle
	find, _, _ := btFirstRadio.Call(uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&radio)))
	if find == 0 {
		return 0, false
	}
	_, _, _ = btCloseRadio.Call(find)
	return radio, true
}

func (one btDevice) text() string {
	parts := make([]string, 6)
	for index := range parts {
		parts[index] = fmt.Sprintf("%02X", byte(one.address>>(8*(5-index))))
	}
	return "Device " + strings.Join(parts, ":") + " " + strings.ReplaceAll(windows.UTF16ToString(one.name[:]), "\n", " ")
}

// bluetoothThere: the computer has it, also when it is switched off here.
func bluetoothThere() bool {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\BTHUSB\Enum`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	count, _, err := key.GetIntegerValue("Count")
	return err == nil && count > 0 || setting("BluetoothOff") == "1"
}

func bluetoothList(scan bool) string {
	radio, on := btRadio()
	out := strings.Builder{}
	out.WriteString("[show]\n")
	if on || bluetoothThere() {
		out.WriteString("Controller here\n")
	}
	if !on {
		return out.String()
	}
	defer windows.CloseHandle(radio)
	out.WriteString("Powered: yes\n[all]\n")
	search := btSearch{paired: 1, remembered: 1, unknown: 1, connects: 1, times: 8, radio: radio} // 8 x 1.28 seconds
	search.size = uint32(unsafe.Sizeof(search))
	if scan {
		search.ask = 1
	}
	found := []btDevice{}
	one := btDevice{}
	one.size = uint32(unsafe.Sizeof(one))
	find, _, _ := btFirstDevice.Call(uintptr(unsafe.Pointer(&search)), uintptr(unsafe.Pointer(&one)))
	for more := find; more != 0; {
		found = append(found, one)
		more, _, _ = btNextDevice.Call(find, uintptr(unsafe.Pointer(&one)))
	}
	if find != 0 {
		_, _, _ = btCloseDevice.Call(find)
	}
	list := func(title string, want func(btDevice) bool) {
		if title != "" {
			out.WriteString(title + "\n")
		}
		for _, one := range found {
			if want(one) {
				out.WriteString(one.text() + "\n")
			}
		}
	}
	list("", func(btDevice) bool { return true })
	list("[paired]", func(one btDevice) bool { return one.paired != 0 })
	list("[connected]", func(one btDevice) bool { return one.connected != 0 })
	return out.String()
}

func btFind(radio windows.Handle, address string) (btDevice, error) {
	one := btDevice{}
	one.size = uint32(unsafe.Sizeof(one))
	var bytes [6]byte
	if count, err := fmt.Sscanf(address, "%02X:%02X:%02X:%02X:%02X:%02X", &bytes[0], &bytes[1], &bytes[2], &bytes[3], &bytes[4], &bytes[5]); err != nil || count != 6 {
		return one, errors.New("unknown device")
	}
	for _, part := range bytes {
		one.address = one.address<<8 | uint64(part)
	}
	if code, _, _ := btInfo.Call(uintptr(radio), uintptr(unsafe.Pointer(&one))); code != 0 {
		return one, errors.New("unknown device")
	}
	return one, nil
}

type btQuestion struct { // BLUETOOTH_AUTHENTICATION_CALLBACK_PARAMS
	device       btDevice
	method       uint32
	capability   uint32
	requirements uint32
	number       uint32
}

type btReply struct { // BLUETOOTH_AUTHENTICATE_RESPONSE
	address uint64
	method  uint32
	pin     [32]byte // the PIN and its length share the place of the other answers
	refuse  byte
	_       [3]byte
}

// The device asks how to pair: a till says yes; old printers want their usual PIN.
var btQuestions = windows.NewCallback(func(_ uintptr, question *btQuestion) uintptr {
	pins := []string{"0000", "1234"}
	for try := range len(pins) {
		reply := btReply{address: question.device.address, method: question.method}
		if question.method == 1 { // the old way
			copy(reply.pin[:], pins[try])
			reply.pin[16] = byte(len(pins[try]))
		} else {
			*(*uint32)(unsafe.Pointer(&reply.pin[0])) = question.number
		}
		if code, _, _ := btAnswer.Call(0, uintptr(unsafe.Pointer(&reply))); code == 0 {
			return 1
		}
	}
	return 1
})

func bluetoothPair(address string) error {
	radio, on := btRadio()
	if !on {
		return errors.New("Bluetooth is off")
	}
	defer windows.CloseHandle(radio)
	device, err := btFind(radio, address)
	if err != nil {
		return err
	}
	var registered uintptr
	if code, _, _ := btRegister.Call(uintptr(unsafe.Pointer(&device)), uintptr(unsafe.Pointer(&registered)), btQuestions, 0); code == 0 {
		defer btUnregister.Call(registered)
	}
	const notNeeded = 0 // MITMProtectionNotRequired
	if code, _, _ := btPair.Call(0, uintptr(radio), uintptr(unsafe.Pointer(&device)), 0, notNeeded); code != 0 && windows.Errno(code) != windows.ERROR_NO_MORE_ITEMS {
		return errors.New("it did not pair. Put the device in pairing mode and try again")
	}
	return bluetoothConnect(address)
}

// What a till's devices do: a serial line (printers), keys (scanners), sound.
var btUses = []windows.GUID{
	{Data1: 0x00001101, Data2: 0, Data3: 0x1000, Data4: [8]byte{0x80, 0, 0, 0x80, 0x5f, 0x9b, 0x34, 0xfb}},
	{Data1: 0x00001124, Data2: 0, Data3: 0x1000, Data4: [8]byte{0x80, 0, 0, 0x80, 0x5f, 0x9b, 0x34, 0xfb}},
	{Data1: 0x0000110b, Data2: 0, Data3: 0x1000, Data4: [8]byte{0x80, 0, 0, 0x80, 0x5f, 0x9b, 0x34, 0xfb}},
}

func bluetoothConnect(address string) error {
	radio, on := btRadio()
	if !on {
		return errors.New("Bluetooth is off")
	}
	defer windows.CloseHandle(radio)
	device, err := btFind(radio, address)
	if err != nil {
		return err
	}
	if device.paired == 0 {
		return errors.New("it did not pair. Put the device in pairing mode and try again")
	}
	worked := false
	for index := range btUses {
		if code, _, _ := btSetService.Call(uintptr(radio), uintptr(unsafe.Pointer(&device)), uintptr(unsafe.Pointer(&btUses[index])), 1); code == 0 {
			worked = true
		}
	}
	var count uint32
	if code, _, _ := btServices.Call(uintptr(radio), uintptr(unsafe.Pointer(&device)), uintptr(unsafe.Pointer(&count)), 0); !worked && (code != 0 && windows.Errno(code) != windows.ERROR_MORE_DATA || count == 0) {
		return errors.New("it did not connect. Is it switched on and near?")
	}
	return nil
}

func bluetoothForget(address string) error {
	radio, on := btRadio()
	if !on {
		return errors.New("Bluetooth is off")
	}
	defer windows.CloseHandle(radio)
	device, err := btFind(radio, address)
	if err != nil {
		return err
	}
	if code, _, _ := btRemove.Call(uintptr(unsafe.Pointer(&device.address))); code != 0 {
		return errors.New("it is not paired")
	}
	return nil
}

func bluetoothPower(ctx context.Context, on bool) error {
	verb, off := "Enable", ""
	if !on {
		verb, off = "Disable", "1"
	}
	_, err := powershell(ctx, "Get-PnpDevice -Class Bluetooth | Where-Object {$_.InstanceId -match '^(USB|PCI|ACPI)'} | "+verb+"-PnpDevice -Confirm:$false")
	if err != nil {
		return err
	}
	return keepSetting("BluetoothOff", off)
}
