//go:build windows

package main

import (
	"sync"
	"unicode/utf16"
	"unsafe"
)

// The helper's mouse and keyboard in the live screen.

var (
	keyEvent  = user32.NewProc("keybd_event")
	sendInput = user32.NewProc("SendInput")
	keyOf     = user32.NewProc("VkKeyScanW")
)

type hands struct {
	mu        sync.Mutex
	left, top int
	buttons   byte
	down      map[uint16]bool
}

func (own *hands) place(left, top int) {
	own.mu.Lock()
	own.left, own.top = left, top
	own.mu.Unlock()
}

func (own *hands) point(x, y int, buttons byte) {
	own.mu.Lock()
	defer own.mu.Unlock()
	_, _, _ = setCursor.Call(uintptr(x+own.left), uintptr(y+own.top))
	for at, events := range [3][2]uintptr{{2, 4}, {0x20, 0x40}, {8, 0x10}} { // left, middle, right
		bit := byte(1) << at
		if buttons&bit != 0 && own.buttons&bit == 0 {
			_, _, _ = mouseEvent.Call(events[0], 0, 0, 0, 0)
		} else if buttons&bit == 0 && own.buttons&bit != 0 {
			_, _, _ = mouseEvent.Call(events[1], 0, 0, 0, 0)
		}
	}
	const wheel, notch = 0x800, int32(120)
	if buttons&8 != 0 && own.buttons&8 == 0 {
		_, _, _ = mouseEvent.Call(wheel, 0, 0, uintptr(uint32(notch)), 0)
	}
	if buttons&16 != 0 && own.buttons&16 == 0 {
		down := -notch
		_, _, _ = mouseEvent.Call(wheel, 0, 0, uintptr(uint32(down)), 0)
	}
	own.buttons = buttons
}

// Keys that are no letters: VNC's number and Windows'.
var plainKeys = map[uint32]uint16{
	0xff08: 0x08, 0xff09: 0x09, 0xff0d: 0x0d, 0xff1b: 0x1b, 0xffff: 0x2e, 0xff63: 0x2d,
	0xff50: 0x24, 0xff51: 0x25, 0xff52: 0x26, 0xff53: 0x27, 0xff54: 0x28, 0xff55: 0x21, 0xff56: 0x22, 0xff57: 0x23,
	0xffe1: 0xa0, 0xffe2: 0xa1, 0xffe3: 0xa2, 0xffe4: 0xa3, 0xffe9: 0xa4, 0xffea: 0xa5, 0xffeb: 0x5b, 0xffec: 0x5c, 0xffe5: 0x14,
	0xff8d: 0x0d, 0xffaa: 0x6a, 0xffab: 0x6b, 0xffad: 0x6d, 0xffae: 0x6e, 0xffaf: 0x6f,
}

func windowsKey(symbol uint32) uint16 {
	switch {
	case symbol >= 0xffbe && symbol <= 0xffd5: // F1 to F24
		return uint16(0x70 + symbol - 0xffbe)
	case symbol >= 0xffb0 && symbol <= 0xffb9: // the numbers at the side
		return uint16(0x60 + symbol - 0xffb0)
	}
	return plainKeys[symbol]
}

// letterOf: what a key writes; 0 when it writes nothing.
func letterOf(symbol uint32) rune {
	switch {
	case symbol >= 0x20 && symbol <= 0x7e, symbol >= 0xa0 && symbol <= 0xff:
		return rune(symbol)
	case symbol > 0x01000000 && symbol <= 0x0110ffff:
		return rune(symbol - 0x01000000)
	case symbol == 0x20ac:
		return '€'
	}
	return 0
}

func (own *hands) key(symbol uint32, down bool) {
	own.mu.Lock()
	defer own.mu.Unlock()
	key := windowsKey(symbol)
	letter := letterOf(symbol)
	if key == 0 && letter != 0 && (own.held(0xa2, 0xa3, 0xa4, 0x5b, 0x5c) || own.lettersHeld(letter)) {
		// With Ctrl, Alt or Windows it is that key, not what it writes.
		if found, _, _ := keyOf.Call(uintptr(letter)); int16(found) != -1 {
			key = uint16(found) & 0xff
		}
	}
	if key != 0 {
		own.press(key, down)
		return
	}
	if letter != 0 {
		write(letter, down)
	}
}

func (own *hands) held(keys ...uint16) bool {
	for _, key := range keys {
		if own.down[key] {
			return true
		}
	}
	return false
}

// lettersHeld: it went down as a key, with Ctrl; it comes up as one too.
func (own *hands) lettersHeld(letter rune) bool {
	found, _, _ := keyOf.Call(uintptr(letter))
	return int16(found) != -1 && own.down[uint16(found)&0xff]
}

func (own *hands) press(key uint16, down bool) {
	flags := uintptr(0)
	switch key {
	case 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2d, 0x2e, 0xa3, 0xa5, 0x5b, 0x5c, 0x6f:
		flags = 1 // on the keyboard's other part
	}
	if !down {
		flags |= 2
	}
	_, _, _ = keyEvent.Call(uintptr(key), 0, flags, 0)
	if down {
		own.down[key] = true
	} else {
		delete(own.down, key)
	}
}

type keyInput struct { // INPUT, for a keyboard
	kind  uint32
	_     uint32
	key   uint16
	scan  uint16
	flags uint32
	time  uint32
	_     uint32
	extra uintptr
	_     [8]byte
}

func write(letter rune, down bool) {
	for _, unit := range utf16.Encode([]rune{letter}) {
		one := keyInput{kind: 1, scan: unit, flags: 4}
		if !down {
			one.flags |= 2
		}
		_, _, _ = sendInput.Call(1, uintptr(unsafe.Pointer(&one)), unsafe.Sizeof(one))
	}
}

// letGo: the helper is gone; nothing stays pressed.
func (own *hands) letGo() {
	own.mu.Lock()
	defer own.mu.Unlock()
	for key := range own.down {
		own.press(key, false)
	}
	for at, up := range [3]uintptr{4, 0x40, 0x10} {
		if own.buttons&(1<<at) != 0 {
			_, _, _ = mouseEvent.Call(up, 0, 0, 0, 0)
		}
	}
	own.buttons = 0
}
