//go:build windows

package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
	"golang.org/x/crypto/ssh"
)

// Help from afar, as on Linux: an SSH of the till's own, which only the help
// line reaches (it listens on this computer alone) and only a key in
// support.keys opens, or a help code of this till that still counts. The shop
// does nothing for it, and no password exists.

func letHelpIn(ctx context.Context, listener net.Listener, till tillline.Till) {
	own, err := hostKey()
	if err != nil {
		log.Printf("help: %v", err)
		return
	}
	settings := &ssh.ServerConfig{MaxAuthTries: 20, PublicKeyCallback: func(line ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
		if line.User() != "tillhelp" {
			return nil, errors.New("only help comes in here")
		}
		text := strings.TrimSpace(string(ssh.MarshalAuthorizedKey(key)))
		for _, known := range tillline.SupportKeys() {
			if tillline.KeyLine(known) == text {
				return with(key), nil
			}
		}
		allowed, err := till.Allowed(text)
		if err == nil && allowed == text {
			return with(key), nil
		}
		if err != nil {
			log.Printf("help: the platform was not asked about a key: %v", err)
		}
		return nil, errors.New("this key does not open this till")
	}}
	settings.AddHostKey(own)
	log.Printf("help: ready")
	for ctx.Err() == nil {
		line, err := listener.Accept()
		if err != nil {
			time.Sleep(time.Second)
			continue
		}
		go helpLine(line, settings)
	}
}

// with: which key it was, for the log.
func with(key ssh.PublicKey) *ssh.Permissions {
	return &ssh.Permissions{Extensions: map[string]string{"key": ssh.FingerprintSHA256(key)}}
}

func hostKey() (ssh.Signer, error) {
	file := state("control", "ssh_host_key")
	content, err := os.ReadFile(file)
	if err != nil {
		_, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		block, err := ssh.MarshalPrivateKey(private, "quidtill")
		if err != nil {
			return nil, err
		}
		content = pem.EncodeToMemory(block)
		if err := os.WriteFile(file, content, 0o600); err != nil {
			return nil, err
		}
	}
	return ssh.ParsePrivateKey(content)
}

var (
	helpers   int
	helpersMu sync.Mutex
)

// helping: the till says at the top of its screen that help is connected.
func helping(change int) {
	helpersMu.Lock()
	defer helpersMu.Unlock()
	helpers += change
	_ = os.WriteFile(state("help-connected"), []byte(yes(helpers > 0)), 0o600)
}

func helpLine(line net.Conn, settings *ssh.ServerConfig) {
	defer line.Close()
	_ = line.SetDeadline(time.Now().Add(time.Minute))
	server, channels, requests, err := ssh.NewServerConn(line, settings)
	if err != nil {
		return
	}
	defer server.Close()
	_ = line.SetDeadline(time.Time{})
	log.Printf("help: signed in with %s", server.Permissions.Extensions["key"])
	helping(1)
	defer helping(-1)
	go ssh.DiscardRequests(requests)
	for asked := range channels {
		if asked.ChannelType() != "session" {
			_ = asked.Reject(ssh.UnknownChannelType, "only commands")
			continue
		}
		channel, orders, err := asked.Accept()
		if err != nil {
			continue
		}
		go helpSession(channel, orders)
	}
}

func helpSession(channel ssh.Channel, orders <-chan *ssh.Request) {
	defer channel.Close()
	for order := range orders {
		switch order.Type {
		case "env", "pty-req", "window-change":
			_ = order.Reply(order.Type == "env", nil) // no terminal: plain lines in and out
		case "exec", "shell":
			var what struct{ Command string }
			if order.Type == "exec" && ssh.Unmarshal(order.Payload, &what) != nil {
				_ = order.Reply(false, nil)
				return
			}
			_ = order.Reply(true, nil)
			code := helpCommand(what.Command, channel)
			_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{uint32(code)}))
			return
		default:
			_ = order.Reply(false, nil)
		}
	}
}

var ownCommands = regexp.MustCompile(`^\s*sudo( -n)? quidtill( [a-z0-9-]+)+\s*(;\s*sudo( -n)? quidtill( [a-z0-9-]+)+\s*)*$`)

// helpCommand: the till's own commands as they are (a photo is not text);
// anything else is for PowerShell, where `sudo` and `quidtill` mean the same as on Linux.
func helpCommand(command string, channel ssh.Channel) int {
	own := filepath.Join(programs(), "quidtill.exe")
	if ownCommands.MatchString(command) {
		code := 0
		for _, one := range strings.Split(command, ";") {
			words := strings.Fields(one)
			for words[0] != "quidtill" {
				words = words[1:]
			}
			code = helpRun(exec.Command(own, words[1:]...), channel)
		}
		return code
	}
	arguments := []string{"-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command"}
	if command == "" {
		arguments = append(arguments, "-") // lines as they come
	} else {
		arguments = append(arguments, "function sudo{$c,$r=$args;if($c -eq '-n'){$c,$r=$r};& $c @r};"+command)
	}
	return helpRun(exec.Command("powershell.exe", arguments...), channel)
}

func helpRun(run *exec.Cmd, channel ssh.Channel) int {
	run.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	run.Dir = programs()
	run.Env = append(os.Environ(), "PATH="+programs()+";"+os.Getenv("PATH"))
	run.Stdout, run.Stderr = channel, channel.Stderr()
	input, err := run.StdinPipe()
	if err == nil {
		err = run.Start()
	}
	if err != nil {
		_, _ = io.WriteString(channel.Stderr(), err.Error()+"\n")
		return 127
	}
	go func() {
		_, _ = io.Copy(input, channel)
		input.Close()
	}()
	if err := run.Wait(); err != nil {
		var ended *exec.ExitError
		if errors.As(err, &ended) {
			return ended.ExitCode()
		}
		return 1
	}
	return 0
}
