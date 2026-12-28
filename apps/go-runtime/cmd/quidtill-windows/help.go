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
	"strconv"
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
		if asked.ChannelType() == "direct-tcpip" { // `tillhelp view`: the live screen, and nothing else here
			go lookThrough(asked)
			continue
		}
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

func lookThrough(asked ssh.NewChannel) {
	var where struct {
		Host     string
		Port     uint32
		From     string
		FromPort uint32
	}
	if ssh.Unmarshal(asked.ExtraData(), &where) != nil || net.JoinHostPort(where.Host, strconv.Itoa(int(where.Port))) != viewAddress {
		_ = asked.Reject(ssh.Prohibited, "only the live screen")
		return
	}
	screen, err := net.DialTimeout("tcp", viewAddress, 5*time.Second)
	if err != nil {
		_ = asked.Reject(ssh.ConnectionFailed, "the live screen is not ready")
		return
	}
	defer screen.Close()
	channel, orders, err := asked.Accept()
	if err != nil {
		return
	}
	defer channel.Close()
	go ssh.DiscardRequests(orders)
	go func() {
		_, _ = io.Copy(screen, channel)
		screen.Close()
	}()
	_, _ = io.Copy(channel, screen)
}

func helpSession(channel ssh.Channel, orders <-chan *ssh.Request) {
	defer channel.Close()
	var terminal *terminalSize
	sizes, gone := make(chan terminalSize, 8), make(chan struct{})
	defer func() { // what comes after the command began
		go ssh.DiscardRequests(orders)
	}()
	for order := range orders {
		switch order.Type {
		case "env":
			_ = order.Reply(true, nil)
		case "pty-req":
			var what struct {
				Kind                      string
				Columns, Rows, Wide, High uint32
				More                      string
			}
			err := ssh.Unmarshal(order.Payload, &what)
			if err == nil {
				terminal = &terminalSize{what.Columns, what.Rows, what.Wide, what.High}
			}
			_ = order.Reply(err == nil, nil)
		case "exec", "shell":
			var what struct{ Command string }
			if order.Type == "exec" && ssh.Unmarshal(order.Payload, &what) != nil {
				_ = order.Reply(false, nil)
				return
			}
			_ = order.Reply(true, nil)
			if terminal == nil {
				finished(channel, helpCommand(what.Command, channel))
				return
			}
			go func() {
				for order := range orders {
					var size terminalSize
					if order.Type == "window-change" && ssh.Unmarshal(order.Payload, &size) == nil {
						select {
						case sizes <- size:
						default:
						}
					}
					if order.WantReply {
						_ = order.Reply(false, nil)
					}
				}
				close(gone)
			}()
			code := 0
			for _, line := range terminalLines(what.Command) {
				var err error
				if code, err = inTerminal(line, *terminal, sizes, gone, channel); err != nil {
					_, _ = io.WriteString(channel, err.Error()+"\r\n")
				}
			}
			finished(channel, code)
			return
		default:
			_ = order.Reply(false, nil)
		}
	}
}

func finished(channel ssh.Channel, code int) {
	_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(struct{ Code uint32 }{uint32(code)}))
}

var ownCommands = regexp.MustCompile(`^\s*sudo( -n)? quidtill( [a-z0-9-]+)+\s*(;\s*sudo( -n)? quidtill( [a-z0-9-]+)+\s*)*$`)

// asLinux: PowerShell where `sudo` means what it does there.
const asLinux = "function sudo{$c,$r=$args;if($c -eq '-n'){$c,$r=$r};& $c @r};"

// ownWords: the till's own commands in a line; nil when it is something else.
func ownWords(command string) [][]string {
	if !ownCommands.MatchString(command) {
		return nil
	}
	found := [][]string{}
	for _, one := range strings.Split(command, ";") {
		words := strings.Fields(one)
		for words[0] != "quidtill" {
			words = words[1:]
		}
		found = append(found, words[1:])
	}
	return found
}

func terminalLines(command string) []string {
	if own := ownWords(command); own != nil {
		lines := []string{}
		for _, words := range own {
			lines = append(lines, syscall.EscapeArg(filepath.Join(programs(), "quidtill.exe"))+" "+strings.Join(words, " "))
		}
		return lines
	}
	shell := "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass "
	if command == "" {
		shell += "-NoExit "
	}
	return []string{shell + "-Command " + syscall.EscapeArg(asLinux+command)}
}

// helpCommand: the till's own commands as they are (a photo is not text);
// anything else is for PowerShell, where `sudo` and `quidtill` mean the same as on Linux.
func helpCommand(command string, channel ssh.Channel) int {
	if own := ownWords(command); own != nil {
		code := 0
		for _, words := range own {
			code = helpRun(exec.Command(filepath.Join(programs(), "quidtill.exe"), words...), channel)
		}
		return code
	}
	arguments := []string{"-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command"}
	if command == "" {
		arguments = append(arguments, "-") // lines as they come
	} else {
		arguments = append(arguments, asLinux+command)
	}
	return helpRun(exec.Command("powershell.exe", arguments...), channel)
}

func helpEnvironment() []string {
	env := []string{}
	for _, one := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(one), "PATH=") {
			env = append(env, one)
		}
	}
	return append(env, "PATH="+programs()+";"+os.Getenv("PATH"))
}

func helpRun(run *exec.Cmd, channel ssh.Channel) int {
	run.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	run.Dir = programs()
	run.Env = helpEnvironment()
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
