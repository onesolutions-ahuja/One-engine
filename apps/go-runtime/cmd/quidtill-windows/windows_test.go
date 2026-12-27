//go:build windows

package main

import (
	"strings"
	"testing"
	"unsafe"
)

func TestUSBPaths(t *testing.T) {
	one, ok := readUSBPath(`\\?\usb#vid_04b8&pid_0202#J7ZF049276#{28d78fad-5a12-11d1-ae5b-0000f803a8c2}`)
	if !ok || one.Vendor != 0x04b8 || one.Product != 0x0202 || one.Serial != "J7ZF049276" || !strings.HasPrefix(one.ID, `usb:\\?\usb#`) {
		t.Fatalf("%+v %v", one, ok)
	}
	// Part of a bigger device, and a number that Windows made up.
	if one, ok = readUSBPath(`\\?\USB#VID_0519&PID_0003&MI_00#6&2a9c1b4&0&0000#{28d78fad-5a12-11d1-ae5b-0000f803a8c2}`); !ok || one.Vendor != 0x0519 || one.Serial != "" {
		t.Fatalf("%+v %v", one, ok)
	}
	if _, ok = readUSBPath(`\\?\hid#vid_04b8&pid_0202#1#{28d78fad}`); ok {
		t.Fatal("not a printer")
	}
}

func TestWifiProfile(t *testing.T) {
	text := wifiProfile(`Shop "&<Wi-Fi>`, `pass<word>&1`, "WPA2PSK", true)
	for _, part := range []string{"<nonBroadcast>true</nonBroadcast>", "pass&lt;word&gt;&amp;1", "<hex>53686F7020", "WPA2PSK"} {
		if !strings.Contains(text, part) {
			t.Errorf("%s is not in %s", part, text)
		}
	}
	if !strings.Contains(wifiProfile("Open", "", "", false), "<authentication>open</authentication>") {
		t.Error("an open network has no password")
	}
}

// The shapes Windows fills in: a wrong size and it writes over our memory.
func TestShapes(t *testing.T) {
	for name, sizes := range map[string][2]uintptr{
		"BLUETOOTH_DEVICE_INFO":           {unsafe.Sizeof(btDevice{}), 560},
		"BLUETOOTH_DEVICE_SEARCH_PARAMS":  {unsafe.Sizeof(btSearch{}), 40},
		"BLUETOOTH_AUTHENTICATE_RESPONSE": {unsafe.Sizeof(btReply{}), 48},
		"WLAN_AVAILABLE_NETWORK":          {unsafe.Sizeof(wlanNetwork{}), 628},
		"WLAN_INTERFACE_INFO":             {unsafe.Sizeof(wlanCard{}), 532},
		"POINTER_TOUCH_INFO":              {unsafe.Sizeof(touch{}), 144},
	} {
		if sizes[0] != sizes[1] {
			t.Errorf("%s is %d bytes, not %d", name, sizes[0], sizes[1])
		}
	}
}

func TestOwnCommands(t *testing.T) {
	for command, own := range map[string]bool{"sudo quidtill photo": true, "sudo quidtill status; sudo quidtill doctor": true,
		"sudo -n quidtill tap 10 20": true, "sudo quidtill photo | more": false, "Get-Process": false, "quidtill photo & del x": false} {
		if ownCommands.MatchString(command) != own {
			t.Errorf("%q", command)
		}
	}
}
