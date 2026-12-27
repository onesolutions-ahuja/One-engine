//go:build windows

package main

import (
	"bufio"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"strconv"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The screen, for help from afar. The service itself sees no screen: these
// run in the session of the person at the computer (`here`).

var (
	user32          = windows.NewLazySystemDLL("user32.dll")
	gdi32           = windows.NewLazySystemDLL("gdi32.dll")
	dxva2           = windows.NewLazySystemDLL("dxva2.dll")
	dpiAware        = user32.NewProc("SetProcessDpiAwarenessContext")
	systemMetrics   = user32.NewProc("GetSystemMetrics")
	getDC           = user32.NewProc("GetDC")
	releaseDC       = user32.NewProc("ReleaseDC")
	touchReady      = user32.NewProc("InitializeTouchInjection")
	touchInject     = user32.NewProc("InjectTouchInput")
	setCursor       = user32.NewProc("SetCursorPos")
	mouseEvent      = user32.NewProc("mouse_event")
	eachMonitor     = user32.NewProc("EnumDisplayMonitors")
	compatibleDC    = gdi32.NewProc("CreateCompatibleDC")
	dibSection      = gdi32.NewProc("CreateDIBSection")
	selectObject    = gdi32.NewProc("SelectObject")
	bitBlt          = gdi32.NewProc("BitBlt")
	deleteDC        = gdi32.NewProc("DeleteDC")
	deleteObject    = gdi32.NewProc("DeleteObject")
	monitorCount    = dxva2.NewProc("GetNumberOfPhysicalMonitorsFromHMONITOR")
	monitorList     = dxva2.NewProc("GetPhysicalMonitorsFromHMONITOR")
	monitorLight    = dxva2.NewProc("GetMonitorBrightness")
	setMonitorLight = dxva2.NewProc("SetMonitorBrightness")
)

func metric(which int) int {
	value, _, _ := systemMetrics.Call(uintptr(which))
	return int(int32(value))
}

// here: what `inTheirSession` starts.
func here(rest []string) error {
	const perMonitor = ^uintptr(3) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4): real dots
	if dpiAware.Find() == nil {
		_, _, _ = dpiAware.Call(perMonitor)
	}
	if len(rest) == 0 {
		return errors.New("what?")
	}
	switch rest[0] {
	case "photo":
		picture, err := screenPicture()
		if err != nil {
			return err
		}
		out := bufio.NewWriter(os.Stdout)
		if err := png.Encode(out, picture); err != nil {
			return err
		}
		return out.Flush()
	case "tap":
		if len(rest) != 3 {
			return errors.New("where?")
		}
		x, _ := strconv.Atoi(rest[1])
		y, _ := strconv.Atoi(rest[2])
		return tapHere(x, y)
	case "brightness":
		if len(rest) == 1 {
			percent, err := screenLight(-1)
			fmt.Println(percent)
			return err
		}
		percent, err := strconv.Atoi(rest[1])
		if err != nil {
			return err
		}
		_, err = screenLight(percent)
		return err
	}
	return errors.New("what?")
}

// atIt: this very program is in the session of the person at the screen (a
// command window there), not the service's own.
func atIt() bool {
	var session uint32
	return windows.ProcessIdToSessionId(windows.GetCurrentProcessId(), &session) == nil && session != 0
}

func photo() error {
	if atIt() {
		return here([]string{"photo"})
	}
	content, err := askTheirSession(20*time.Second, "photo")
	if err != nil {
		return err
	}
	_, err = os.Stdout.Write(content)
	return err
}

func tap(x, y int) error {
	if atIt() {
		return here([]string{"tap", strconv.Itoa(x), strconv.Itoa(y)})
	}
	_, err := askTheirSession(10*time.Second, "tap", strconv.Itoa(x), strconv.Itoa(y))
	return err
}

func screenPicture() (image.Image, error) {
	left, top, wide, high := metric(76), metric(77), metric(78), metric(79) // all screens together
	if wide <= 0 || high <= 0 {
		return nil, errors.New("there is no screen")
	}
	screen, _, _ := getDC.Call(0)
	if screen == 0 {
		return nil, errors.New("the screen cannot be seen now")
	}
	defer releaseDC.Call(0, screen)
	memory, _, _ := compatibleDC.Call(screen)
	defer deleteDC.Call(memory)
	header := struct { // BITMAPINFOHEADER
		size                   uint32
		wide, high             int32
		planes, bits           uint16
		compression, imageSize uint32
		perX, perY             int32
		used, important        uint32
		_                      uint32
	}{size: 40, wide: int32(wide), high: -int32(high), planes: 1, bits: 32}
	var dots unsafe.Pointer
	bitmap, _, _ := dibSection.Call(memory, uintptr(unsafe.Pointer(&header)), 0, uintptr(unsafe.Pointer(&dots)), 0, 0)
	if bitmap == 0 || dots == nil {
		return nil, errors.New("no memory for the picture")
	}
	defer deleteObject.Call(bitmap)
	_, _, _ = selectObject.Call(memory, bitmap)
	const copyAll = 0x00cc0020 | 0x40000000 // SRCCOPY, layered windows too
	if ok, _, _ := bitBlt.Call(memory, 0, 0, uintptr(wide), uintptr(high), screen, uintptr(left), uintptr(top), copyAll); ok == 0 {
		return nil, errors.New("the screen cannot be seen now (is Windows asking for a password?)")
	}
	picture := image.NewNRGBA(image.Rect(0, 0, wide, high))
	from := unsafe.Slice((*byte)(dots), wide*high*4)
	for at := 0; at < len(from); at += 4 {
		picture.Pix[at], picture.Pix[at+1], picture.Pix[at+2], picture.Pix[at+3] = from[at+2], from[at+1], from[at], 255
	}
	return picture, nil
}

type touch struct { // POINTER_TOUCH_INFO
	kind, id, frame, flags uint32
	source, window         uintptr
	at, raw, himetric      [2]int32
	himetricRaw            [2]int32
	time, history          uint32
	inputData              int32
	keys                   uint32
	counter                uint64
	change                 uint32
	_                      uint32
	touchFlags, touchMask  uint32
	contact, contactRaw    [4]int32
	orientation, pressure  uint32
}

// tapHere: as a finger makes it; with the mouse where Windows has no touch. The
// place is one in the photo; only the cashier's (main) screen takes it.
func tapHere(x, y int) error {
	x, y = x+metric(76), y+metric(77)
	if x < 0 || y < 0 || x >= metric(0) || y >= metric(1) {
		return errors.New("that place is not on the cashier's screen")
	}
	if touchInject.Find() == nil {
		if ok, _, _ := touchReady.Call(1, 1); ok != 0 {
			finger := touch{kind: 2, at: [2]int32{int32(x), int32(y)}, touchMask: 7, orientation: 90, pressure: 32000,
				contact: [4]int32{int32(x) - 2, int32(y) - 2, int32(x) + 2, int32(y) + 2}}
			const down, held, up = 0x10000 | 2 | 4, 0x20000 | 2 | 4, 0x40000
			finger.flags = down
			if ok, _, _ := touchInject.Call(1, uintptr(unsafe.Pointer(&finger))); ok != 0 {
				time.Sleep(40 * time.Millisecond)
				finger.flags = held
				_, _, _ = touchInject.Call(1, uintptr(unsafe.Pointer(&finger)))
				time.Sleep(40 * time.Millisecond)
				finger.flags = up
				_, _, _ = touchInject.Call(1, uintptr(unsafe.Pointer(&finger)))
				time.Sleep(100 * time.Millisecond)
				return nil
			}
		}
	}
	if ok, _, _ := setCursor.Call(uintptr(x), uintptr(y)); ok == 0 {
		return errors.New("the screen takes no tap now")
	}
	_, _, _ = mouseEvent.Call(2, 0, 0, 0, 0)
	time.Sleep(60 * time.Millisecond)
	_, _, _ = mouseEvent.Call(4, 0, 0, 0, 0)
	return nil
}

var monitors []uintptr

var addMonitor = windows.NewCallback(func(monitor, _, _, _ uintptr) uintptr {
	monitors = append(monitors, monitor)
	return 1
})

// screenLight sets (or, with -1, reads) the light of the screens over their own cable.
func screenLight(percent int) (int, error) {
	monitors = nil
	_, _, _ = eachMonitor.Call(0, 0, addMonitor, 0)
	type physical struct { // PHYSICAL_MONITOR
		handle windows.Handle
		name   [128]uint16
	}
	read, worked := 100, false
	for _, monitor := range monitors {
		var count uint32
		if ok, _, _ := monitorCount.Call(monitor, uintptr(unsafe.Pointer(&count))); ok == 0 || count == 0 {
			continue
		}
		list := make([]physical, count)
		if ok, _, _ := monitorList.Call(monitor, uintptr(count), uintptr(unsafe.Pointer(&list[0]))); ok == 0 {
			continue
		}
		for _, one := range list {
			var least, now, most uint32
			if ok, _, _ := monitorLight.Call(uintptr(one.handle), uintptr(unsafe.Pointer(&least)), uintptr(unsafe.Pointer(&now)), uintptr(unsafe.Pointer(&most))); ok == 0 || most <= least {
				continue
			}
			if percent < 0 {
				read, worked = int((now-least)*100/(most-least)), true
				continue
			}
			if ok, _, _ := setMonitorLight.Call(uintptr(one.handle), uintptr(least+(most-least)*uint32(percent)/100)); ok != 0 {
				worked = true
			}
		}
	}
	if !worked && percent >= 0 {
		return 0, errors.New("this screen cannot be reached")
	}
	return read, nil
}
