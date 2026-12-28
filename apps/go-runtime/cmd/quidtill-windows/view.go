//go:build windows

package main

import (
	"bufio"
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"time"
	"unsafe"
)

// `quidtill view`: the screen, live, for a VNC viewer, as x11vnc gives it on
// Linux: on 127.0.0.1:5900 only, for one viewer, for as long as it looks. It
// comes to the helper through the till's own SSH.

const viewAddress = "127.0.0.1:5900"

func view() error {
	listener, err := net.Listen("tcp", viewAddress)
	if err != nil {
		return fmt.Errorf("the live screen is in use: %w", err)
	}
	_ = listener.(*net.TCPListener).SetDeadline(time.Now().Add(5 * time.Minute))
	fmt.Println("The screen is ready to look at.")
	viewer, err := listener.Accept()
	listener.Close()
	if err != nil {
		return errors.New("nobody looked for five minutes")
	}
	defer viewer.Close()
	if atIt() {
		return showScreen(viewer, viewer)
	}
	from, to, err := os.Pipe()
	if err != nil {
		return err
	}
	defer from.Close()
	made, err := inTheirSession(to, true, `winsta0\default`, "here", "view")
	to.Close()
	if err != nil {
		return err
	}
	go func() {
		_, _ = io.Copy(made.stdin, viewer)
		made.stdin.Close()
	}()
	_, _ = io.Copy(viewer, from)
	viewer.Close()
	select {
	case <-made.ended:
	case <-time.After(3 * time.Second):
		made.end()
	}
	return nil
}

// ---- the picture ----

type screenshot struct {
	left, top, wide, high int
	dots                  []byte // blue, green, red, nothing
}

// look: all screens together, as they are now.
func look() (*screenshot, error) {
	seen := &screenshot{left: metric(76), top: metric(77), wide: metric(78), high: metric(79)}
	if seen.wide <= 0 || seen.high <= 0 {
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
	}{size: 40, wide: int32(seen.wide), high: -int32(seen.high), planes: 1, bits: 32}
	var dots unsafe.Pointer
	bitmap, _, _ := dibSection.Call(memory, uintptr(unsafe.Pointer(&header)), 0, uintptr(unsafe.Pointer(&dots)), 0, 0)
	if bitmap == 0 || dots == nil {
		return nil, errors.New("no memory for the picture")
	}
	defer deleteObject.Call(bitmap)
	before, _, _ := selectObject.Call(memory, bitmap)
	defer selectObject.Call(memory, before)
	const copyAll = 0x00cc0020 | 0x40000000 // SRCCOPY, layered windows too
	if ok, _, _ := bitBlt.Call(memory, 0, 0, uintptr(seen.wide), uintptr(seen.high), screen, uintptr(seen.left), uintptr(seen.top), copyAll); ok == 0 {
		return nil, errors.New("the screen cannot be seen now (is Windows asking for a password?)")
	}
	seen.dots = bytes.Clone(unsafe.Slice((*byte)(dots), seen.wide*seen.high*4))
	return seen, nil
}

// ---- VNC (RFB 3.8, RFC 6143) ----

// dotFormat: how the viewer wants a dot.
type dotFormat struct {
	Bits, Depth, Big, True uint8
	Most                   [3]uint16 // red, green, blue
	Shift                  [3]uint8
	_                      [3]uint8
}

var ownFormat = dotFormat{Bits: 32, Depth: 24, True: 1, Most: [3]uint16{255, 255, 255}, Shift: [3]uint8{16, 8, 0}}

// short: in a compressed picture a dot of 32 bits with 24 of colour goes in three bytes.
func (format dotFormat) short() (is bool, from int) {
	if format.Bits != 32 || format.Depth > 24 {
		return false, 0
	}
	var all uint32
	for at := range format.Most {
		all |= uint32(format.Most[at]) << format.Shift[at]
	}
	low := all&0xff000000 == 0
	if !low && all&0xff != 0 {
		return false, 0
	}
	if low == (format.Big == 0) {
		return true, 0
	}
	return true, 1
}

func (format dotFormat) put(out []byte, dot []byte, compressed bool) []byte {
	value := uint32(0)
	for at, colour := range [3]byte{dot[2], dot[1], dot[0]} {
		value |= (uint32(colour)*uint32(format.Most[at]) + 127) / 255 << format.Shift[at]
	}
	var made [4]byte
	switch {
	case format.Bits == 8:
		return append(out, byte(value))
	case format.Bits == 16 && format.Big != 0:
		return binary.BigEndian.AppendUint16(out, uint16(value))
	case format.Bits == 16:
		return binary.LittleEndian.AppendUint16(out, uint16(value))
	case format.Big != 0:
		binary.BigEndian.PutUint32(made[:], value)
	default:
		binary.LittleEndian.PutUint32(made[:], value)
	}
	if is, from := format.short(); is && compressed {
		return append(out, made[from:from+3]...)
	}
	return append(out, made[:]...)
}

const (
	asRaw      = 0
	asZRLE     = 16
	asNewSize  = -223
	block      = 64
	lookEvery  = 80 * time.Millisecond
	lookAtMost = 1 << 20
)

type viewing struct {
	out     *bufio.Writer
	format  dotFormat
	zrle    bool
	newSize bool
	sent    *screenshot
	packed  bytes.Buffer
	packer  *zlib.Writer // one for the whole time: that is how the viewer reads it
}

type viewerSays struct {
	kind  byte
	whole bool // everything, not only what changed
	form  dotFormat
	zrle  bool
	size  bool
}

func showScreen(in io.Reader, out io.Writer) error {
	reader := bufio.NewReader(in)
	seen, err := look()
	if err != nil {
		return err
	}
	show := &viewing{out: bufio.NewWriterSize(out, 1<<16), format: ownFormat}
	show.packer = zlib.NewWriter(&show.packed)
	if err := show.greet(reader, seen); err != nil {
		return err
	}
	says, gone := make(chan viewerSays), make(chan struct{})
	defer close(gone)
	hands := &hands{left: seen.left, top: seen.top, down: map[uint16]bool{}}
	defer hands.letGo()
	go func() {
		defer close(says)
		for {
			said, err := listen(reader, hands)
			if err != nil {
				return
			}
			if said.kind == 0xff {
				continue
			}
			select {
			case says <- said:
			case <-gone:
				return
			}
		}
	}()
	waiting := false
	again := time.NewTicker(lookEvery)
	defer again.Stop()
	for {
		select {
		case said, open := <-says:
			if !open {
				return nil
			}
			switch said.kind {
			case 0:
				show.format = said.form
				show.sent = nil
			case 2:
				show.zrle, show.newSize = said.zrle, said.size
			case 3:
				waiting = true
				if said.whole {
					show.sent = nil
				}
			}
		case <-again.C:
			if !waiting {
				continue
			}
			seen, err := look()
			if err != nil {
				continue // Windows asks something: the picture comes back
			}
			hands.place(seen.left, seen.top)
			answered, err := show.send(seen)
			if err != nil {
				return err
			}
			waiting = !answered
		}
	}
}

func (show *viewing) greet(reader *bufio.Reader, seen *screenshot) error {
	say := func(parts ...any) error {
		for _, part := range parts {
			if err := binary.Write(show.out, binary.BigEndian, part); err != nil {
				return err
			}
		}
		return show.out.Flush()
	}
	if err := say([]byte("RFB 003.008\n")); err != nil {
		return err
	}
	version := make([]byte, 12)
	if _, err := io.ReadFull(reader, version); err != nil {
		return err
	}
	if !bytes.HasPrefix(version, []byte("RFB 003.")) {
		return errors.New("that is no VNC viewer")
	}
	if string(version[8:11]) < "007" {
		if err := say(uint32(1)); err != nil {
			return err
		}
	} else {
		if err := say([]byte{1, 1}); err != nil { // no password: only the helper's SSH comes here
			return err
		}
		if chosen, err := reader.ReadByte(); err != nil || chosen != 1 {
			return errors.New("the viewer wants a password")
		}
		if string(version[8:11]) >= "008" {
			if err := say(uint32(0)); err != nil {
				return err
			}
		}
	}
	if _, err := reader.ReadByte(); err != nil { // shared or not: there is one
		return err
	}
	name := []byte("Quidtill till")
	return say(uint16(seen.wide), uint16(seen.high), ownFormat, uint32(len(name)), name)
}

// listen takes one message of the viewer; 0xff is one that needs no answer.
func listen(reader *bufio.Reader, hands *hands) (viewerSays, error) {
	said := viewerSays{kind: 0xff}
	kind, err := reader.ReadByte()
	if err != nil {
		return said, err
	}
	read := func(count int) []byte {
		data := make([]byte, count)
		if err == nil {
			_, err = io.ReadFull(reader, data)
		}
		return data
	}
	switch kind {
	case 0:
		said.kind = kind
		if data := read(19); err == nil {
			err = binary.Read(bytes.NewReader(data[3:]), binary.BigEndian, &said.form)
		}
		if bits := said.form.Bits; err == nil && (said.form.True == 0 || bits != 8 && bits != 16 && bits != 32) {
			err = errors.New("the viewer wants colours that are not here")
		}
	case 2:
		said.kind = kind
		count := int(binary.BigEndian.Uint16(read(3)[1:]))
		list := read(4 * count)
		for at := 0; at < len(list); at += 4 {
			switch int32(binary.BigEndian.Uint32(list[at:])) {
			case asZRLE:
				said.zrle = true
			case asNewSize:
				said.size = true
			}
		}
	case 3:
		said.kind = kind
		said.whole = read(9)[0] == 0
	case 4:
		if data := read(7); err == nil {
			hands.key(binary.BigEndian.Uint32(data[3:]), data[0] != 0)
		}
	case 5:
		if data := read(5); err == nil {
			hands.point(int(binary.BigEndian.Uint16(data[1:])), int(binary.BigEndian.Uint16(data[3:])), data[0])
		}
	case 6:
		count := binary.BigEndian.Uint32(read(7)[3:])
		if err == nil && count > lookAtMost {
			err = errors.New("too much text")
		}
		if err == nil {
			_, err = io.CopyN(io.Discard, reader, int64(count))
		}
	default:
		err = fmt.Errorf("the viewer says %d", kind)
	}
	return said, err
}

type part struct{ x, y, wide, high int }

// changed: the pieces that are not as they were sent.
func changed(now, before *screenshot) []part {
	parts := []part{}
	for y := 0; y < now.high; y += block {
		high := min(block, now.high-y)
		for x := 0; x < now.wide; x += block {
			wide := min(block, now.wide-x)
			same := before != nil
			for row := y; same && row < y+high; row++ {
				from, to := (row*now.wide+x)*4, (row*now.wide+x+wide)*4
				same = bytes.Equal(now.dots[from:to], before.dots[from:to])
			}
			if !same {
				parts = append(parts, part{x, y, wide, high})
			}
		}
	}
	return parts
}

// send: what changed. Nothing changed: no answer yet, the viewer waits.
func (show *viewing) send(seen *screenshot) (bool, error) {
	put := func(values ...any) {
		for _, value := range values {
			_ = binary.Write(show.out, binary.BigEndian, value) // Flush says it
		}
	}
	if show.sent != nil && (show.sent.wide != seen.wide || show.sent.high != seen.high) {
		if !show.newSize {
			return false, errors.New("the screen has another size now: look again")
		}
		put([]byte{0, 0}, uint16(1), uint16(0), uint16(0), uint16(seen.wide), uint16(seen.high), int32(asNewSize))
		show.sent = nil
		return true, show.out.Flush()
	}
	parts := changed(seen, show.sent)
	if len(parts) == 0 {
		return false, nil
	}
	put([]byte{0, 0}, uint16(len(parts)))
	dots := make([]byte, 0, block*block*4)
	for _, one := range parts {
		dots = dots[:0]
		solid := show.zrle
		first := seen.dots[(one.y*seen.wide+one.x)*4:][:3]
		for row := one.y; row < one.y+one.high; row++ {
			for at := (row*seen.wide + one.x) * 4; at < (row*seen.wide+one.x+one.wide)*4; at += 4 {
				dot := seen.dots[at : at+4]
				solid = solid && bytes.Equal(dot[:3], first)
				dots = show.format.put(dots, dot, show.zrle)
			}
		}
		put(uint16(one.x), uint16(one.y), uint16(one.wide), uint16(one.high))
		if !show.zrle {
			put(int32(asRaw))
			_, _ = show.out.Write(dots)
			continue
		}
		show.packed.Reset()
		if solid {
			_, _ = show.packer.Write(append([]byte{1}, dots[:len(dots)/(one.wide*one.high)]...))
		} else {
			_, _ = show.packer.Write([]byte{0})
			_, _ = show.packer.Write(dots)
		}
		_ = show.packer.Flush()
		put(int32(asZRLE), uint32(show.packed.Len()))
		_, _ = show.out.Write(show.packed.Bytes())
	}
	show.sent = seen
	return true, show.out.Flush()
}
