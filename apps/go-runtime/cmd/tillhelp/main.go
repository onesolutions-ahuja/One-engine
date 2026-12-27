// Command tillhelp is the helper's side, on your own computer: it opens any
// till from anywhere. It needs the private half of a key in
// tillline/support.keys and the ssh program (Windows, macOS and Linux have it).
//
// It takes the private network when that works and the platform's help line
// when it does not. With the platform down it still finds the tills it has
// listed before, on the private network.
package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
)

const usage = `tillhelp list                     every till, and whether it can be reached
tillhelp check <till>             check everything on it
tillhelp logs <till>              the last lines of its programs
tillhelp photo <till> [file.png]  a picture of its screen
tillhelp tap <till> <x> <y>       a tap on it, as a finger: the place in the photo, in dots
tillhelp view <till>              its screen, live (open the address shown in a VNC viewer)
tillhelp open <till>              a terminal on it, with all rights
tillhelp run <till> <command>     one command on it
tillhelp restart <till>           open the till again (a sale may be open)
tillhelp reboot <till>            restart the computer
tillhelp update <till> <file>     put a new till file on it (Linux: quidtill.deb, Windows: Quidtill-Setup.exe)

The till may be Linux or Windows: all of this is the same. In a terminal, and with run, Windows understands PowerShell.
<till> is its name, or company/name when two have the same.
With a help code (Named Devices, Get help) in TILLHELP_CODE only that till is there, for a day, and no key is needed.
Else the key is ~/.ssh/quidtill (or TILLHELP_KEY). The platform is https://unesolutions.co.uk (or TILLHELP_PLATFORM).`

// codeKey: the key in a help code (TILLHELP_CODE). Only the ssh program needs it
// as a file; that file goes when this program ends.
var codeKey ed25519.PrivateKey

func useCode() {
	code := os.Getenv("TILLHELP_CODE")
	if code == "" {
		return
	}
	key, err := tillline.ParseCode(code)
	if err != nil {
		fail("%v", err)
	}
	codeKey = key
}

func codeFile() string {
	dir, err := os.MkdirTemp("", "tillhelp")
	if err != nil {
		fail("%v", err)
	}
	done = func() { os.RemoveAll(dir) }
	file := filepath.Join(dir, "key")
	if err := os.WriteFile(file, tillline.PrivateKeyFile(codeKey), 0o600); err != nil {
		fail("%v", err)
	}
	return file
}

// done: the program's end, whichever way.
var done = func() {}

type till struct {
	Till    string     `json:"till"`
	Company string     `json:"company"`
	Name    string     `json:"name"`
	Network string     `json:"network"`
	Online  bool       `json:"online"`
	Blocked bool       `json:"blocked"`
	Seen    *time.Time `json:"seen,omitempty"`
}

var client = &http.Client{Transport: tillline.Transport()}

func fail(format string, values ...any) {
	fmt.Fprintf(os.Stderr, "tillhelp: "+format+"\n", values...)
	done()
	os.Exit(1)
}

func platform() string {
	if address := os.Getenv("TILLHELP_PLATFORM"); address != "" {
		return strings.TrimRight(address, "/")
	}
	return "https://unesolutions.co.uk"
}

func keyFile() string {
	if codeKey != nil {
		return codeFile()
	}
	if file := os.Getenv("TILLHELP_KEY"); file != "" {
		return file
	}
	home, err := os.UserHomeDir()
	if err != nil {
		fail("%v", err)
	}
	return filepath.Join(home, ".ssh", "quidtill")
}

func folder() string {
	base, err := os.UserConfigDir()
	if err != nil {
		fail("%v", err)
	}
	dir := filepath.Join(base, "tillhelp")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		fail("%v", err)
	}
	return dir
}

func ask(action, id string, answer any) error {
	key := codeKey
	if key == nil {
		content, err := os.ReadFile(keyFile())
		if err != nil {
			return fmt.Errorf("no key: %w", err)
		}
		if key, err = tillline.ParsePrivateKey(content); err != nil {
			return err
		}
	}
	address, err := url.Parse(platform())
	if err != nil {
		return err
	}
	nonce := make([]byte, 24)
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	question := tillline.Signed{Action: action, Host: strings.ToLower(address.Hostname()), Till: id, At: time.Now().Unix(), Nonce: hex.EncodeToString(nonce)}
	question.SignWith(key)
	body, _ := json.Marshal(question)
	ctx, stop := context.WithTimeout(context.Background(), 20*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, platform()+tillline.Path+"/"+action, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		words, _ := io.ReadAll(io.LimitReader(response.Body, 500))
		return fmt.Errorf("the platform says %d: %s", response.StatusCode, strings.TrimSpace(string(words)))
	}
	return json.NewDecoder(response.Body).Decode(answer)
}

// tills: from the platform, or as it was last seen when the platform is down.
func tills() []till {
	kept := filepath.Join(folder(), "tills.json")
	var answer struct {
		Tills []till `json:"tills"`
	}
	if err := ask("list", "", &answer); err != nil {
		fmt.Fprintf(os.Stderr, "tillhelp: %v\n", err)
		content, readErr := os.ReadFile(kept)
		if codeKey != nil || readErr != nil || json.Unmarshal(content, &answer.Tills) != nil {
			done()
			os.Exit(1)
		}
		fmt.Fprintln(os.Stderr, "tillhelp: using the list from last time")
		for index := range answer.Tills {
			answer.Tills[index].Online = false
		}
		return answer.Tills
	}
	if content, err := json.Marshal(answer.Tills); err == nil && codeKey == nil {
		_ = os.WriteFile(kept, content, 0o600)
	}
	return answer.Tills
}

func choose(name string) till {
	found := []till{}
	for _, item := range tills() {
		if strings.EqualFold(name, item.Name) || strings.EqualFold(name, item.Company+"/"+item.Name) || name == item.Network || name == item.Till {
			found = append(found, item)
		}
	}
	switch len(found) {
	case 0:
		fail("no till is called %q; see: tillhelp list", name)
	case 1:
		return found[0]
	}
	names := []string{}
	for _, item := range found {
		names = append(names, item.Company+"/"+item.Name+" ("+item.Network+")")
	}
	fail("more than one: %s", strings.Join(names, ", "))
	return till{}
}

// answersSSH: the till itself on the private network, not just something at that name.
func answersSSH(address string) bool {
	conn, err := net.DialTimeout("tcp", address, 3*time.Second)
	if err != nil {
		return false
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	hello := make([]byte, 4)
	_, err = io.ReadFull(conn, hello)
	return err == nil && string(hello) == "SSH-"
}

func ssh(item till, extra []string, command ...string) *exec.Cmd {
	arguments := []string{"-i", keyFile(), "-p", "2222", "-o", "IdentitiesOnly=yes", "-o", "PasswordAuthentication=no",
		"-o", "StrictHostKeyChecking=accept-new", "-o", "HostKeyAlias=" + item.Network,
		"-o", `UserKnownHostsFile="` + filepath.ToSlash(filepath.Join(folder(), "known_hosts")) + `"`,
		"-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3"}
	if answersSSH(net.JoinHostPort(item.Network, "2222")) {
		fmt.Fprintf(os.Stderr, "tillhelp: %s, on the private network\n", item.Name)
	} else {
		self, err := os.Executable()
		if err != nil {
			fail("%v", err)
		}
		fmt.Fprintf(os.Stderr, "tillhelp: %s, through the platform\n", item.Name)
		arguments = append(arguments, "-o", `ProxyCommand="`+self+`" line `+item.Till)
	}
	arguments = append(append(arguments, extra...), "tillhelp@"+item.Network)
	program := exec.Command("ssh", append(arguments, command...)...)
	program.Stdin, program.Stdout, program.Stderr = os.Stdin, os.Stdout, os.Stderr
	return program
}

func finish(program *exec.Cmd) {
	if err := program.Run(); err != nil {
		if ended, ok := err.(*exec.ExitError); ok {
			done()
			os.Exit(ended.ExitCode())
		}
		fail("%v", err)
	}
}

type standard struct{}

func (standard) Read(buffer []byte) (int, error)  { return os.Stdin.Read(buffer) }
func (standard) Write(buffer []byte) (int, error) { return os.Stdout.Write(buffer) }
func (standard) Close() error                     { return os.Stdout.Close() }

func main() {
	arguments := os.Args[1:]
	if len(arguments) == 0 || arguments[0] == "help" || arguments[0] == "-h" || arguments[0] == "--help" {
		fmt.Println(usage)
		return
	}
	useCode()
	defer func() { done() }()
	what := arguments[0]
	if what == "list" {
		for _, item := range tills() {
			state := "not reachable"
			if item.Online {
				state = "ready"
			}
			if item.Blocked {
				state = "blocked"
			}
			seen := ""
			if item.Seen != nil {
				seen = "last sync " + item.Seen.Local().Format("2 Jan 15:04")
			}
			fmt.Printf("%-14s %s/%s  %s  %s\n", state, item.Company, item.Name, item.Network, seen)
		}
		return
	}
	if len(arguments) < 2 {
		fail("which till? See: tillhelp help")
	}
	if what == "line" { // for ssh itself
		var call tillline.Call
		if err := ask("open", arguments[1], &call); err != nil {
			fail("%v", err)
		}
		if err := tillline.Pump(context.Background(), client, platform(), call, standard{}); err != nil {
			fail("%v", err)
		}
		return
	}
	switch what {
	case "check":
		finish(ssh(choose(arguments[1]), nil, "sudo quidtill status; sudo quidtill doctor"))
	case "logs", "restart", "reboot":
		finish(ssh(choose(arguments[1]), nil, "sudo quidtill "+what))
	case "open":
		finish(ssh(choose(arguments[1]), []string{"-t"}))
	case "run":
		if len(arguments) < 3 {
			fail("run what?")
		}
		finish(ssh(choose(arguments[1]), nil, arguments[2:]...))
	case "view":
		fmt.Fprintln(os.Stderr, "tillhelp: open 127.0.0.1:5901 in a VNC viewer. Closing it, or Ctrl+C here, ends it.")
		finish(ssh(choose(arguments[1]), []string{"-tt", "-L", "127.0.0.1:5901:127.0.0.1:5900", "-o", "ExitOnForwardFailure=yes"}, "sudo quidtill view"))
	case "photo":
		target := "till.png"
		if len(arguments) > 2 {
			target = arguments[2]
		}
		var picture bytes.Buffer
		program := ssh(choose(arguments[1]), nil, "sudo quidtill photo")
		program.Stdout = &picture
		finish(program)
		if !bytes.HasPrefix(picture.Bytes(), []byte("\x89PNG")) {
			fail("the till sent no picture")
		}
		if err := os.WriteFile(target, picture.Bytes(), 0o600); err != nil {
			fail("%v", err)
		}
		fmt.Println(target)
	case "tap":
		if len(arguments) < 4 {
			fail("where? tillhelp tap <till> <x> <y>")
		}
		x, errX := strconv.Atoi(arguments[2])
		y, errY := strconv.Atoi(arguments[3])
		if errX != nil || errY != nil || x < 0 || y < 0 {
			fail("two numbers, as in the photo")
		}
		finish(ssh(choose(arguments[1]), nil, fmt.Sprintf("sudo quidtill tap %d %d", x, y)))
	case "update":
		if len(arguments) < 3 {
			fail("which file?")
		}
		file, err := os.Open(arguments[2])
		if err != nil {
			fail("%v", err)
		}
		defer file.Close()
		program := ssh(choose(arguments[1]), nil, "sudo quidtill take-update")
		program.Stdin = file
		finish(program)
	default:
		fmt.Println(usage)
		done()
		os.Exit(1)
	}
}
