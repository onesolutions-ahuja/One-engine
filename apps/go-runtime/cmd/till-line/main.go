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
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/tillline"
)

// allow answers the till's SSH (AuthorizedKeysCommand). SSH gives no
// settings: they come from the till's own file.
func allow(kind, blob string) {
	settings := map[string]string{"TILL_PLATFORM": os.Getenv("TILL_PLATFORM"), "TILL_TOKEN_FILE": os.Getenv("TILL_TOKEN_FILE")}
	if content, err := os.ReadFile("/etc/quidtill/till.env"); err == nil {
		for _, line := range strings.Split(string(content), "\n") {
			if name, value, ok := strings.Cut(strings.TrimSpace(line), "="); ok && settings[name] == "" {
				settings[name] = strings.Trim(value, "'")
			}
		}
	}
	till := tillline.Till{Platform: strings.TrimRight(settings["TILL_PLATFORM"], "/"), KeyFile: settings["TILL_TOKEN_FILE"]}
	line, err := till.Allowed(kind + " " + blob)
	if err != nil {
		fmt.Fprintf(os.Stderr, "help line: %v\n", err)
	}
	if line != "" {
		fmt.Println(line)
	}
}

func main() {
	if len(os.Args) == 4 && os.Args[1] == "allow" {
		allow(os.Args[2], os.Args[3])
		return
	}
	till := tillline.Till{Platform: strings.TrimRight(os.Getenv("TILL_PLATFORM"), "/"), KeyFile: os.Getenv("TILL_TOKEN_FILE"), SSH: os.Getenv("TILL_SSH")}
	if till.SSH == "" {
		till.SSH = "127.0.0.1:2222"
	}
	till.Answer(context.Background())
}
