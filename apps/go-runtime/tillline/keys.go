// Package tillline is the help line of a till: a line for SSH through the
// platform, for when the till's private network does not work. The till calls
// out over HTTPS, so any shop's network will do and no port is opened there.
//
// The platform only carries it. What goes through is SSH from end to end, and
// only a key in support.keys opens it, here and again on the till itself.
package tillline

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/pem"
	"errors"
	"strconv"
	"strings"
)

//go:embed support.keys
var supportKeys string

const keyKind = "ssh-ed25519"

// testKeys lets a test's own server know a key made for the test. Only a build
// with -ldflags -X can set it: no setting of a running server reaches it.
var testKeys string

// SupportKeys: the public keys in support.keys.
func SupportKeys() []ed25519.PublicKey { return ParseKeys(supportKeys + "\n" + testKeys) }

// ParseKeys reads lines as `ssh-keygen -t ed25519` writes them (.pub).
func ParseKeys(text string) []ed25519.PublicKey {
	keys := []ed25519.PublicKey{}
	for _, line := range strings.Split(text, "\n") {
		words := strings.Fields(line)
		if len(words) < 2 || words[0] != keyKind {
			continue
		}
		blob, err := base64.StdEncoding.DecodeString(words[1])
		if err != nil {
			continue
		}
		kind, rest, ok := cutString(blob)
		key, rest, ok2 := cutString(rest)
		if ok && ok2 && string(kind) == keyKind && len(key) == ed25519.PublicKeySize && len(rest) == 0 {
			keys = append(keys, ed25519.PublicKey(key))
		}
	}
	return keys
}

// cutString takes one length-and-bytes value, as SSH writes them.
func cutString(data []byte) (value, rest []byte, ok bool) {
	if len(data) < 4 {
		return nil, nil, false
	}
	size := binary.BigEndian.Uint32(data)
	if uint64(size) > uint64(len(data)-4) {
		return nil, nil, false
	}
	return data[4 : 4+size], data[4+size:], true
}

// ParsePrivateKey reads the private half, as ssh-keygen writes it with no passphrase.
func ParsePrivateKey(content []byte) (ed25519.PrivateKey, error) {
	wrong := errors.New("this is not a private key made with: ssh-keygen -t ed25519")
	block, _ := pem.Decode(content)
	if block == nil || block.Type != "OPENSSH PRIVATE KEY" {
		return nil, wrong
	}
	rest, isKey := bytes.CutPrefix(block.Bytes, []byte("openssh-key-v1\x00"))
	cipher, rest, ok := cutString(rest)
	if !isKey || !ok {
		return nil, wrong
	}
	if string(cipher) != "none" {
		return nil, errors.New("this key has a passphrase; make one without")
	}
	for range 2 { // how the passphrase is used: not at all
		if _, rest, ok = cutString(rest); !ok {
			return nil, wrong
		}
	}
	if len(rest) < 4 || binary.BigEndian.Uint32(rest) != 1 {
		return nil, wrong
	}
	if _, rest, ok = cutString(rest[4:]); !ok { // the public half
		return nil, wrong
	}
	private, _, ok := cutString(rest)
	if !ok || len(private) < 8 || !bytes.Equal(private[:4], private[4:8]) {
		return nil, wrong
	}
	kind, private, ok := cutString(private[8:])
	if !ok || string(kind) != keyKind {
		return nil, wrong
	}
	if _, private, ok = cutString(private); !ok {
		return nil, wrong
	}
	key, _, ok := cutString(private)
	if !ok || len(key) != ed25519.PrivateKeySize {
		return nil, wrong
	}
	return ed25519.PrivateKey(key), nil
}

// A help code: "UNE-" and the seed of a key pair. The platform keeps only the
// public half; the code is shown once, to the person who asked for it.
const codeStart = "UNE-"

// NewCode makes a help code.
func NewCode() (string, ed25519.PublicKey, error) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return "", nil, err
	}
	return codeStart + base64.RawURLEncoding.EncodeToString(private.Seed()), public, nil
}

// ParseCode: the key in a help code.
func ParseCode(code string) (ed25519.PrivateKey, error) {
	text, isCode := strings.CutPrefix(strings.TrimSpace(code), codeStart)
	seed, err := base64.RawURLEncoding.DecodeString(text)
	if !isCode || err != nil || len(seed) != ed25519.SeedSize {
		return nil, errors.New("this is not a help code from Named Devices")
	}
	return ed25519.NewKeyFromSeed(seed), nil
}

func putString(out []byte, value []byte) []byte {
	return append(binary.BigEndian.AppendUint32(out, uint32(len(value))), value...)
}

// KeyLine: a public key as SSH writes it in a list of keys.
func KeyLine(key ed25519.PublicKey) string {
	return keyKind + " " + base64.StdEncoding.EncodeToString(putString(putString(nil, []byte(keyKind)), key))
}

// PrivateKeyFile: a private key as the ssh program reads it.
func PrivateKeyFile(key ed25519.PrivateKey) []byte {
	public := key.Public().(ed25519.PublicKey)
	blob := putString(putString(nil, []byte(keyKind)), public)
	private := []byte{1, 2, 3, 4, 1, 2, 3, 4} // the same number twice: not encrypted
	private = putString(putString(putString(putString(private, []byte(keyKind)), public), key), nil)
	for pad := byte(1); len(private)%8 != 0; pad++ {
		private = append(private, pad)
	}
	out := putString(putString(putString([]byte("openssh-key-v1\x00"), []byte("none")), []byte("none")), nil)
	out = binary.BigEndian.AppendUint32(out, 1)
	out = putString(putString(out, blob), private)
	return pem.EncodeToMemory(&pem.Block{Type: "OPENSSH PRIVATE KEY", Bytes: out})
}

// Signed is a question to the platform from someone who has a support key.
type Signed struct {
	Action string `json:"action"` // open, list
	Host   string `json:"host"`   // the platform it is for
	Till   string `json:"till,omitempty"`
	At     int64  `json:"at"`
	Nonce  string `json:"nonce"`
	Key    []byte `json:"key"`
	Sign   []byte `json:"sign"`
}

func (question Signed) text() []byte {
	// Each part is quoted, so that no two questions have the same words.
	parts := []string{"quidtill help line 1", question.Action, question.Host, question.Till, strconv.FormatInt(question.At, 10), question.Nonce}
	for index := range parts {
		parts[index] = strconv.Quote(parts[index])
	}
	return []byte(strings.Join(parts, "\n"))
}

// SignWith fills in the key and the signature.
func (question *Signed) SignWith(key ed25519.PrivateKey) {
	question.Key = key.Public().(ed25519.PublicKey)
	question.Sign = ed25519.Sign(key, question.text())
}

// SignedBy: signed with one of these keys.
func (question Signed) SignedBy(keys []ed25519.PublicKey) bool {
	for _, key := range keys {
		if bytes.Equal(key, question.Key) {
			return ed25519.Verify(key, question.text(), question.Sign)
		}
	}
	return false
}
