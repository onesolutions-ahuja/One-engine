// Command till-line keeps a till's help line (package tillline). It is a
// program and a service of its own: it goes on when the till's server, its
// window or its private network has crashed. It has no rights of its own on
// the till: it only joins a call to the till's own SSH, which asks for the key.
//
//	TILL_PLATFORM    the platform's address
//	TILL_TOKEN_FILE  the till's key; until it is paired there is no line
//	TILL_SSH         where SSH answers, 127.0.0.1:2222
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
)

// allow answers the till's SSH (AuthorizedKeysCommand): the key, when the
// platform says it is a help code of this till that still counts. Asked each
// time, so a code that ended opens nothing. SSH gives no settings: they come
// from the till's own file.
func allow(kind, blob string) {
	settings := map[string]string{"TILL_PLATFORM": os.Getenv("TILL_PLATFORM"), "TILL_TOKEN_FILE": os.Getenv("TILL_TOKEN_FILE")}
	if content, err := os.ReadFile("/etc/quidtill/till.env"); err == nil {
		for _, line := range strings.Split(string(content), "\n") {
			if name, value, ok := strings.Cut(strings.TrimSpace(line), "="); ok && settings[name] == "" {
				settings[name] = strings.Trim(value, "'")
			}
		}
	}
	keys := tillline.ParseKeys(kind + " " + blob)
	if len(keys) != 1 {
		return
	}
	line := tillline.KeyLine(keys[0])
	body, _ := json.Marshal(map[string]string{"key": line})
	var answer struct {
		Allowed bool `json:"allowed"`
	}
	client := &http.Client{Transport: tillline.Transport()}
	if err := ask(client, strings.TrimRight(settings["TILL_PLATFORM"], "/"), settings["TILL_TOKEN_FILE"], "/key", body, 15*time.Second, &answer); err != nil {
		fmt.Fprintf(os.Stderr, "help line: %v\n", err)
		return
	}
	if answer.Allowed {
		fmt.Println(line)
	}
}

func main() {
	if len(os.Args) == 4 && os.Args[1] == "allow" {
		allow(os.Args[2], os.Args[3])
		return
	}
	platform := strings.TrimRight(os.Getenv("TILL_PLATFORM"), "/")
	ssh := os.Getenv("TILL_SSH")
	if ssh == "" {
		ssh = "127.0.0.1:2222"
	}
	client := &http.Client{Transport: tillline.Transport()}
	said := ""
	for {
		call, err := wait(client, platform, os.Getenv("TILL_TOKEN_FILE"))
		if err != nil {
			if err.Error() != said { // once, not all night
				said = err.Error()
				log.Printf("help line: %s", said)
			}
			time.Sleep(10 * time.Second)
			continue
		}
		if said != "" {
			log.Printf("help line: ready again")
			said = ""
		}
		if call.Line == "" {
			continue
		}
		go func() {
			local, err := net.DialTimeout("tcp", ssh, 5*time.Second)
			if err != nil {
				log.Printf("help line: SSH does not answer: %v", err)
				return
			}
			log.Printf("help line: someone is connected")
			err = tillline.Pump(context.Background(), client, platform, call, local)
			log.Printf("help line: ended (%v)", err)
		}()
	}
}

func wait(client *http.Client, platform, keyFile string) (tillline.Call, error) {
	var call tillline.Call
	err := ask(client, platform, keyFile, "/wait", []byte("{}"), 45*time.Second, &call)
	return call, err
}

func ask(client *http.Client, platform, keyFile, path string, body []byte, within time.Duration, answer any) error {
	var key struct {
		Token string `json:"token"`
	}
	content, err := os.ReadFile(keyFile) // each time: pairing again gives a new one
	if err != nil || json.Unmarshal(content, &key) != nil || key.Token == "" {
		return fmt.Errorf("waits until this till is linked")
	}
	ctx, stop := context.WithTimeout(context.Background(), within)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, platform+tillline.Path+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Till "+key.Token)
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("the platform answers HTTP %d", response.StatusCode)
	}
	return json.NewDecoder(response.Body).Decode(answer)
}
