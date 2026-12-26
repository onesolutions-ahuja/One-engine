//go:build linux

// Command till-touch taps the till's touch panel, as a finger would, for help
// from afar: `till-touch 0.5 0.25` is half across and a quarter down. The tap
// goes in at the panel itself, so everything a finger meets is met: the wrong
// screen, the keyboard over the page, a window on top. It needs root.
package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"syscall"
	"time"
	"unsafe"
)

// From linux/input-event-codes.h.
const (
	evSyn, evKey, evAbs    = 0, 1, 3
	btnTouch               = 0x14a
	absX, absY             = 0x00, 0x01
	mtSlot, mtX, mtY, mtID = 0x2f, 0x35, 0x36, 0x39
	propDirect             = 1 // a screen, not a laptop's touch pad
)

type event struct {
	kind, code uint16
	value      int32
}

// frames: the finger down, then up. slots: the panel follows several fingers.
func frames(x, y int32, slots bool) (down, up []event) {
	if slots {
		down = append(down, event{evAbs, mtSlot, 0}, event{evAbs, mtID, 7001}, event{evAbs, mtX, x}, event{evAbs, mtY, y})
		up = append(up, event{evAbs, mtSlot, 0}, event{evAbs, mtID, -1})
	}
	down = append(down, event{evKey, btnTouch, 1}, event{evAbs, absX, x}, event{evAbs, absY, y}, event{evSyn, 0, 0})
	up = append(up, event{evKey, btnTouch, 0}, event{evSyn, 0, 0})
	return down, up
}

// encode: struct input_event on a 64-bit computer; Linux fills in the time.
func encode(events []event) []byte {
	out := make([]byte, 0, 24*len(events))
	for _, item := range events {
		out = append(out, make([]byte, 16)...)
		out = binary.LittleEndian.AppendUint16(out, item.kind)
		out = binary.LittleEndian.AppendUint16(out, item.code)
		out = binary.LittleEndian.AppendUint32(out, uint32(item.value))
	}
	return out
}

// place: a part of the panel (0 to 1) in the panel's own numbers.
func place(part float64, low, high int32) int32 {
	return low + int32(part*float64(high-low)+0.5)
}

// ask: _IOC(_IOC_READ, 'E', number, size).
func ask(file *os.File, number, size uintptr, into unsafe.Pointer) error {
	_, _, code := syscall.Syscall(syscall.SYS_IOCTL, file.Fd(), 2<<30|size<<16|'E'<<8|number, uintptr(into))
	if code != 0 {
		return code
	}
	return nil
}

func has(bits []byte, number int) bool { return bits[number/8]&(1<<(number%8)) != 0 }

func limits(file *os.File, axis uintptr) (low, high int32, err error) {
	var info [6]int32 // value, minimum, maximum, fuzz, flat, resolution
	err = ask(file, 0x40+axis, unsafe.Sizeof(info), unsafe.Pointer(&info))
	return info[1], info[2], err
}

func tap(x, y float64) error {
	names, _ := filepath.Glob("/dev/input/event*")
	sort.Strings(names)
	for _, name := range names {
		file, err := os.OpenFile(name, os.O_RDWR, 0)
		if err != nil {
			continue
		}
		var props, axes, keys [96]byte
		if ask(file, 0x09, 8, unsafe.Pointer(&props)) != nil || !has(props[:], propDirect) ||
			ask(file, 0x20+evAbs, 8, unsafe.Pointer(&axes)) != nil || ask(file, 0x20+evKey, 96, unsafe.Pointer(&keys)) != nil || !has(keys[:], btnTouch) {
			file.Close()
			continue
		}
		slots := has(axes[:], mtSlot) && has(axes[:], mtX) && has(axes[:], mtID)
		across, down := uintptr(absX), uintptr(absY)
		if slots {
			across, down = mtX, mtY
		}
		lowX, highX, errX := limits(file, across)
		lowY, highY, errY := limits(file, down)
		if errX != nil || errY != nil || highX <= lowX || highY <= lowY {
			file.Close()
			continue
		}
		press, release := frames(place(x, lowX, highX), place(y, lowY, highY), slots)
		_, err = file.Write(encode(press))
		time.Sleep(80 * time.Millisecond)
		if _, upErr := file.Write(encode(release)); err == nil { // always up again
			err = upErr
		}
		file.Close()
		if err == nil {
			fmt.Println("tapped", name)
		}
		return err
	}
	return errors.New("this till has no touch panel")
}

func main() {
	if len(os.Args) == 3 {
		x, errX := strconv.ParseFloat(os.Args[1], 64)
		y, errY := strconv.ParseFloat(os.Args[2], 64)
		if errX == nil && errY == nil && x >= 0 && x <= 1 && y >= 0 && y <= 1 {
			if err := tap(x, y); err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			return
		}
	}
	fmt.Fprintln(os.Stderr, "till-touch <across 0-1> <down 0-1>")
	os.Exit(2)
}
