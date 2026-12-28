package tillline

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"time"
)

// The till's end of the help line: it waits for a call and joins it to the
// till's own SSH.

// Till is what the help line needs to know of the till it runs on.
type Till struct {
	Platform string // its address, without a slash at the end
	KeyFile  string // the till's key; until it is paired there is no line
	SSH      string // where the till's own SSH answers
}

// Allowed asks the platform whether this key (as SSH writes it) is a help
// code of this till that still counts: "" when not, else the key's line.
// Asked each time, so a code that ended opens nothing.
func (till Till) Allowed(kindAndKey string) (string, error) {
	keys := ParseKeys(kindAndKey)
	if len(keys) != 1 {
		return "", nil
	}
	line := KeyLine(keys[0])
	body, _ := json.Marshal(map[string]string{"key": line})
	var answer struct {
		Allowed bool `json:"allowed"`
	}
	if err := till.ask(&http.Client{Transport: Transport()}, "/key", body, 15*time.Second, &answer); err != nil || !answer.Allowed {
		return "", err
	}
	return line, nil
}

// Answer keeps the line until ctx ends.
func (till Till) Answer(ctx context.Context) {
	client := &http.Client{Transport: Transport()}
	said := ""
	for ctx.Err() == nil {
		var call Call
		if err := till.ask(client, "/wait", []byte("{}"), 45*time.Second, &call); err != nil {
			if err.Error() != said { // once, not all night
				said = err.Error()
				log.Printf("help line: %s", said)
			}
			select {
			case <-ctx.Done():
			case <-time.After(10 * time.Second):
			}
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
			local, err := net.DialTimeout("tcp", till.SSH, 5*time.Second)
			if err != nil {
				log.Printf("help line: SSH does not answer: %v", err)
				return
			}
			log.Printf("help line: someone is connected")
			err = Pump(ctx, client, till.Platform, call, local)
			log.Printf("help line: ended (%v)", err)
		}()
	}
}

func (till Till) ask(client *http.Client, path string, body []byte, within time.Duration, answer any) error {
	var key struct {
		Token string `json:"token"`
	}
	content, err := os.ReadFile(till.KeyFile) // each time: pairing again gives a new one
	if err != nil || json.Unmarshal(content, &key) != nil || key.Token == "" {
		return fmt.Errorf("waits until this till is linked")
	}
	ctx, stop := context.WithTimeout(context.Background(), within)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, till.Platform+Path+path, bytes.NewReader(body))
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
