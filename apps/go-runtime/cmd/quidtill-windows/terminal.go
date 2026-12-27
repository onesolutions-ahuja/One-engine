//go:build windows

package main

import (
	"fmt"
	"io"
	"os"
	"unsafe"

	"golang.org/x/crypto/ssh"
	"golang.org/x/sys/windows"
)

// A real terminal for the helper (`tillhelp open`), as SSH gives on Linux:
// colours, arrows, Ctrl+C.

type terminalSize struct{ Columns, Rows, Wide, High uint32 }

func (size terminalSize) coord() windows.Coord {
	within := func(value uint32, usual int16) int16 {
		if value < 1 || value > 1000 {
			return usual
		}
		return int16(value)
	}
	return windows.Coord{X: within(size.Columns, 80), Y: within(size.Rows, 25)}
}

// inTerminal runs one command line in a terminal of its own until it ends or the helper is gone.
func inTerminal(line string, size terminalSize, sizes <-chan terminalSize, gone <-chan struct{}, channel ssh.Channel) (int, error) {
	theirIn, ourIn, err := os.Pipe()
	if err != nil {
		return 1, err
	}
	defer ourIn.Close()
	ourOut, theirOut, err := os.Pipe()
	if err != nil {
		theirIn.Close()
		return 1, err
	}
	defer ourOut.Close()
	var console windows.Handle
	err = windows.CreatePseudoConsole(size.coord(), windows.Handle(theirIn.Fd()), windows.Handle(theirOut.Fd()), 0, &console)
	theirIn.Close()
	theirOut.Close()
	if err != nil {
		return 1, fmt.Errorf("no terminal: %w", err)
	}
	drained := make(chan struct{})
	go func() {
		_, _ = io.Copy(channel, ourOut)
		close(drained)
	}()
	closed := false
	end := func() { // and with it all that runs there
		if !closed {
			closed = true
			windows.ClosePseudoConsole(console)
		}
	}
	defer func() { end(); <-drained }()

	list, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return 1, err
	}
	defer list.Delete()
	if err := list.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&console)), unsafe.Sizeof(console)); err != nil {
		return 1, err
	}
	info := windows.StartupInfoEx{ProcThreadAttributeList: list.List()}
	info.Cb = uint32(unsafe.Sizeof(info))
	info.Flags = windows.STARTF_USESTDHANDLES // none of the service's
	command, err := windows.UTF16PtrFromString(line)
	if err != nil {
		return 1, err
	}
	var process windows.ProcessInformation
	if err := windows.CreateProcess(nil, command, nil, nil, false, windows.CREATE_UNICODE_ENVIRONMENT|windows.EXTENDED_STARTUPINFO_PRESENT,
		environment(helpEnvironment()), wide(programs()), &info.StartupInfo, &process); err != nil {
		return 127, err
	}
	windows.CloseHandle(process.Thread)
	defer windows.CloseHandle(process.Process)
	go func() { _, _ = io.Copy(ourIn, channel) }()
	ended := make(chan struct{})
	go func() {
		_, _ = windows.WaitForSingleObject(process.Process, windows.INFINITE)
		close(ended)
	}()
	for {
		select {
		case size := <-sizes:
			_ = windows.ResizePseudoConsole(console, size.coord())
		case <-gone:
			end()
			_ = windows.TerminateProcess(process.Process, 1)
			<-ended
			return 1, nil
		case <-ended:
			var code uint32
			_ = windows.GetExitCodeProcess(process.Process, &code)
			return int(code), nil
		}
	}
}
