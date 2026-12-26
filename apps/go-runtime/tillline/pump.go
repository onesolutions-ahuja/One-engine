package tillline

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"time"
)

// Path is where the platform answers.
const Path = "/api/go/till-line"

var errEnded = errors.New("the line has ended")

// Pump joins local (SSH on the till, or the helper's own ssh program) to a line, until either hangs up.
func Pump(ctx context.Context, client *http.Client, platform string, call Call, local io.ReadWriteCloser) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	defer local.Close()
	address := platform + Path + "/" + call.Line
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address+"/down", nil)
	if err != nil {
		return err
	}
	request.Header.Set("X-Line-Key", call.Key)
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("the line was not opened: HTTP %d", response.StatusCode)
	}
	finished := make(chan error, 2)
	go func() { finished <- down(response.Body, local, stop) }()
	go func() { finished <- up(ctx, client, address, call.Key, local) }()
	err = <-finished
	if errors.Is(err, io.EOF) { // this side hung up: the last answers may still come
		select {
		case <-finished:
		case <-time.After(5 * time.Second):
		}
	}
	if err == nil || errors.Is(err, io.EOF) || errors.Is(err, errEnded) {
		return nil
	}
	return err
}

func down(from io.Reader, to io.Writer, stop func()) error {
	// Nothing at all for this long, not even an empty piece: the way is broken.
	quiet := time.AfterFunc(3*stillHere, stop)
	defer quiet.Stop()
	var size [4]byte
	piece := make([]byte, maxPiece)
	for {
		if _, err := io.ReadFull(from, size[:]); err != nil {
			return errEnded
		}
		length := binary.BigEndian.Uint32(size[:])
		if length > maxPiece {
			return errors.New("the line is damaged")
		}
		if _, err := io.ReadFull(from, piece[:length]); err != nil {
			return errEnded
		}
		quiet.Reset(3 * stillHere)
		if _, err := to.Write(piece[:length]); err != nil {
			return err
		}
	}
}

func up(ctx context.Context, client *http.Client, address, key string, from io.Reader) error {
	buffer := make([]byte, maxPiece)
	for number := 0; ; number++ {
		count, err := from.Read(buffer)
		end := ""
		if err != nil {
			end = "&end=1"
		}
		if sendErr := sendPiece(ctx, client, address+"/up?n="+strconv.Itoa(number)+end, key, buffer[:count]); sendErr != nil {
			return sendErr
		}
		if err != nil {
			return io.EOF
		}
	}
}

// sendPiece tries again for a while: a shop's internet drops for a moment.
func sendPiece(ctx context.Context, client *http.Client, address, key string, piece []byte) error {
	var last error
	for try := 0; try < 6; try++ {
		if try > 0 {
			select {
			case <-ctx.Done():
				return errEnded
			case <-time.After(time.Duration(try) * 500 * time.Millisecond):
			}
		}
		one, stop := context.WithTimeout(ctx, 70*time.Second)
		request, err := http.NewRequestWithContext(one, http.MethodPost, address, bytes.NewReader(piece))
		if err != nil {
			stop()
			return err
		}
		request.Header.Set("X-Line-Key", key)
		request.Header.Set("Content-Type", "application/octet-stream")
		response, err := client.Do(request)
		if err != nil {
			stop()
			last = err
			continue
		}
		response.Body.Close()
		stop()
		switch {
		case response.StatusCode == http.StatusNoContent:
			return nil
		case response.StatusCode < 500:
			return errEnded
		}
		last = fmt.Errorf("HTTP %d", response.StatusCode)
	}
	return last
}

// Transport: no limit on a whole answer (a line lasts), but none may hang before it starts.
func Transport() *http.Transport {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	dialer := &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		// Shops have IPv6 that goes nowhere; IPv4 first.
		if conn, err := dialer.DialContext(ctx, "tcp4", address); err == nil {
			return conn, nil
		}
		return dialer.DialContext(ctx, network, address)
	}
	transport.ResponseHeaderTimeout = 70 * time.Second
	return transport
}
