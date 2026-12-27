//go:build windows

package main

import (
	"bufio"
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"io"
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

// What a VNC viewer reads is the screen as it was, in each way of sending it.
func TestLiveScreen(t *testing.T) {
	seen := &screenshot{wide: 150, high: 70, dots: make([]byte, 150*70*4)}
	for at := 0; at < 150*70; at++ {
		if at%150 >= block { // the first piece stays one colour
			copy(seen.dots[at*4:], []byte{byte(at), byte(at >> 3), byte(at >> 6)})
		}
	}
	little := ownFormat
	big := dotFormat{Bits: 32, Depth: 24, Big: 1, True: 1, Most: ownFormat.Most, Shift: ownFormat.Shift}
	for name, one := range map[string]struct {
		format dotFormat
		zrle   bool
		size   int
	}{"packed": {little, true, 3}, "packed, other way round": {big, true, 3}, "raw": {little, false, 4}} {
		var line bytes.Buffer
		show := &viewing{out: bufio.NewWriter(&line), format: one.format, zrle: one.zrle}
		show.packer = zlib.NewWriter(&show.packed)
		all := []byte{} // the packed parts, one after the other
		got := make([]byte, len(seen.dots))
		var pieces []part
		read := func() {
			head := line.Next(4)
			for count := int(binary.BigEndian.Uint16(head[2:])); count > 0; count-- {
				piece := line.Next(12)
				where := part{int(binary.BigEndian.Uint16(piece)), int(binary.BigEndian.Uint16(piece[2:])), int(binary.BigEndian.Uint16(piece[4:])), int(binary.BigEndian.Uint16(piece[6:]))}
				if one.zrle {
					pieces = append(pieces, where)
					all = append(all, line.Next(int(binary.BigEndian.Uint32(line.Next(4))))...)
					continue
				}
				for y := 0; y < where.high; y++ {
					copy(got[((where.y+y)*seen.wide+where.x)*4:], line.Next(where.wide*4))
				}
			}
		}
		if answered, err := show.send(seen); !answered || err != nil {
			t.Fatal(name, answered, err)
		}
		read()
		if answered, _ := show.send(seen); answered {
			t.Fatal(name, "nothing changed, and it was sent again")
		}
		next := &screenshot{wide: seen.wide, high: seen.high, dots: bytes.Clone(seen.dots)}
		next.dots[(69*150+149)*4] = 200
		if answered, _ := show.send(next); !answered || binary.BigEndian.Uint16(line.Bytes()[2:]) != 1 {
			t.Fatal(name, "one dot changed: one piece")
		}
		read()
		if one.zrle {
			unpacked, err := zlib.NewReader(bytes.NewReader(all))
			if err != nil {
				t.Fatal(name, err)
			}
			for _, where := range pieces {
				kind := make([]byte, 1)
				_, _ = io.ReadFull(unpacked, kind)
				dot := make([]byte, 3)
				for at := 0; at < where.wide*where.high; at++ {
					if kind[0] == 0 || at == 0 {
						if _, err := io.ReadFull(unpacked, dot); err != nil {
							t.Fatal(name, err)
						}
					}
					to := got[((where.y+at/where.wide)*seen.wide+where.x+at%where.wide)*4:]
					copy(to, dot)
					if one.format.Big != 0 {
						to[0], to[1], to[2] = dot[2], dot[1], dot[0]
					}
				}
			}
			if pieces[0].wide != block || unsafe.Sizeof(keyInput{}) != 40 {
				t.Fatal(name, pieces[0], unsafe.Sizeof(keyInput{}))
			}
		}
		if !bytes.Equal(got, next.dots) {
			t.Errorf("%s: the viewer sees another picture", name)
		}
	}
}
