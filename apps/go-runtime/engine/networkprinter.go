package engine

import (
	"bytes"
	"context"
	"encoding/base64"
	"image"
	"image/color"
	"image/png"
	"log"
	"net"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A printer on the shop's own network (Wi-Fi or cable), printed to straight
// from the till: no platform and no internet. The bytes are those a USB
// printer gets from the page (ActionDevices.ts: escPos, escPosRaster).

const (
	networkPrinterPort = "9100" // raw printing, what receipt printers listen on
	receiptDots        = 576    // 72 mm at 203 dpi
	rasterBand         = 128
)

var networkPrinterPattern = regexp.MustCompile(`^([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(?::(\d{1,5}))?$`)

// networkPrinter is the address to connect to, "" when the device has none.
func networkPrinter(address string) string {
	found := networkPrinterPattern.FindStringSubmatch(strings.TrimSpace(address))
	if found == nil {
		return ""
	}
	port := found[2]
	if number, err := strconv.Atoi(port); port == "" {
		port = networkPrinterPort
	} else if err != nil || number < 1 || number > 65535 {
		return ""
	}
	return net.JoinHostPort(found[1], port)
}

// deviceJob sends a command to a network device: straight to it when this is
// a till and the device has an address, else as a job it fetches (CloudPRNT).
func (core *engineCore) deviceJob(ctx context.Context, session Session, device Record, command, text, image string) error {
	address := networkPrinter(toText(device["Address"]))
	if core.till == nil || address == "" {
		return core.queueDeviceJob(ctx, session, toText(device["DeviceId"]), command, text, image)
	}
	content := escPos(command, text)
	if image != "" {
		raw, err := receiptImage(command, image)
		if err == nil {
			content, err = escPosImage(raw)
		}
		if err != nil {
			return err
		}
	}
	if err := sendToPrinter(ctx, address, content); err != nil {
		log.Printf("till: printer %s: %v", address, err)
		return &Error{Code: CodeValidation, Message: "The printer " + toText(device["Name"]) + " did not answer at " +
			strings.TrimSuffix(address, ":"+networkPrinterPort) + ". Check it is on, has paper and is on this network."}
	}
	return nil
}

// receiptImage checks a receipt drawn by the page.
func receiptImage(command, encoded string) ([]byte, error) {
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if command != "PRINT" || err != nil || len(encoded) > 1_500_000 || !bytes.HasPrefix(raw, []byte("\x89PNG\r\n\x1a\n")) {
		return nil, &Error{Code: CodeValidation, Message: "Receipt image must be a PNG under 1 MB"}
	}
	return raw, nil
}

// escPos copies escPos (ActionDevices.ts).
func escPos(command, text string) []byte {
	out := []byte{0x1b, 0x40}
	if command == "OPEN" {
		out = append(out, 0x1b, 0x70, 0x00, 0x19, 0xfa)
	}
	if command == "PRINT" {
		for _, char := range strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n") {
			switch {
			case char == '£':
				out = append(out, 0x9c)
			case char == '€':
				out = append(out, 0xd5)
			case char < 128:
				out = append(out, byte(char))
			default:
				out = append(out, '?')
			}
		}
		out = append(out, 0x0a, 0x0a, 0x0a, 0x0a)
	}
	if command == "PRINT" || command == "CUT" {
		out = append(out, 0x1d, 0x56, 0x01)
	}
	return out
}

// escPosImage copies rasterBits and escPosRaster (ActionDevices.ts).
func escPosImage(raw []byte) ([]byte, error) {
	size, err := png.DecodeConfig(bytes.NewReader(raw))
	if err != nil || size.Width < 1 || size.Height < 1 || size.Width > 8*receiptDots || size.Width*size.Height > 40_000_000 {
		return nil, &Error{Code: CodeValidation, Message: "Invalid receipt image"}
	}
	picture, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, &Error{Code: CodeValidation, Message: "Invalid receipt image"}
	}
	width, height := size.Width, size.Height
	light := func(x, y int) float64 {
		pixel := color.NRGBAModel.Convert(picture.At(x+picture.Bounds().Min.X, y+picture.Bounds().Min.Y)).(color.NRGBA)
		alpha := float64(pixel.A) / 255
		// Transparent pixels are paper (white).
		return (0.299*float64(pixel.R)+0.587*float64(pixel.G)+0.114*float64(pixel.B))*alpha + 255*(1-alpha)
	}
	if width > receiptDots { // wider than the paper: made to fit
		wide, high := width, height
		width, height = receiptDots, max(1, high*receiptDots/wide)
		full := image.NewGray(image.Rect(0, 0, wide, high))
		for y := range high {
			for x := range wide {
				full.Pix[y*full.Stride+x] = uint8(light(x, y))
			}
		}
		light = func(x, y int) float64 {
			total, count := 0, 0
			for from := y * high / height; from < max((y+1)*high/height, y*high/height+1); from++ {
				for at := x * wide / width; at < max((x+1)*wide/width, x*wide/width+1); at++ {
					total, count = total+int(full.Pix[from*full.Stride+at]), count+1
				}
			}
			return float64(total) / float64(count)
		}
	}
	row := (width + 7) / 8
	out := make([]byte, 0, row*height+height/rasterBand*8+32)
	out = append(out, 0x1b, 0x40)
	for top := 0; top < height; top += rasterBand {
		rows := min(rasterBand, height-top)
		out = append(out, 0x1d, 0x76, 0x30, 0x00, byte(row), byte(row>>8), byte(rows), byte(rows>>8))
		for y := top; y < top+rows; y++ {
			line := make([]byte, row)
			for x := range width {
				if light(x, y) < 160 {
					line[x>>3] |= 0x80 >> (x & 7)
				}
			}
			out = append(out, line...)
		}
	}
	return append(out, 0x0a, 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x01), nil
}

var printerQueues sync.Map // address -> *sync.Mutex: one job at a time

func sendToPrinter(ctx context.Context, address string, content []byte) error {
	queue, _ := printerQueues.LoadOrStore(address, &sync.Mutex{})
	queue.(*sync.Mutex).Lock()
	defer queue.(*sync.Mutex).Unlock()
	line, err := (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "tcp", address)
	if err != nil {
		return err
	}
	defer line.Close()
	for len(content) > 0 { // in pieces: a printer takes as much as it can print
		piece := content[:min(len(content), 4096)]
		if err := line.SetWriteDeadline(time.Now().Add(15 * time.Second)); err != nil {
			return err
		}
		if _, err := line.Write(piece); err != nil {
			return err
		}
		content = content[len(piece):]
	}
	// Said: that is all. The printer closes when it has read it; it is not cut off before.
	if whole, ok := line.(*net.TCPConn); ok && whole.CloseWrite() == nil {
		_ = line.SetReadDeadline(time.Now().Add(2 * time.Second))
		buffer := make([]byte, 256)
		for {
			if _, err := line.Read(buffer); err != nil {
				break
			}
		}
	}
	return nil
}
