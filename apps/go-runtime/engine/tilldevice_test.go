package engine

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestTillReadsWifi(t *testing.T) {
	answer := readWifi("[radio]\nenabled\n[cards]\nwlp2s0:wifi:connected\nenp1s0:ethernet:unavailable\n" +
		"[saved]\n802-11-wireless:Shop\\: back\n802-3-ethernet:Wired connection 1\n" +
		"[networks]\n:40:WPA2:Cafe\n*:71:WPA2 WPA3:Shop\\: back\n:80:WPA2:Shop\\: back\n:90::Free\n:55:WPA2:\n")
	networks := answer["networks"].([]*wifiNetwork)
	if answer["present"] != true || answer["on"] != true || answer["cable"] != false || len(networks) != 3 {
		t.Fatalf("read as %+v", answer)
	}
	// In use first, once, with its best signal and its real name; hidden ones have no name to choose.
	if first := *networks[0]; first != (wifiNetwork{Name: "Shop: back", Signal: 80, Locked: true, Used: true, Saved: true}) {
		t.Errorf("first network %+v", first)
	}
	if second := *networks[1]; second != (wifiNetwork{Name: "Free", Signal: 90}) {
		t.Errorf("second network %+v", second)
	}
}

func TestTillReadsBluetooth(t *testing.T) {
	answer := readBluetooth("[show]\nController 00:11:22:33:44:55 (public)\n\tPowered: yes\n[all]\nDevice AA:BB:CC:DD:EE:01 5A-0F-11-22-33-44\n" +
		"Device AA:BB:CC:DD:EE:02 New printer\nDevice AA:BB:CC:DD:EE:03 TM-m30\n[paired]\nDevice AA:BB:CC:DD:EE:03 TM-m30\n[connected]\nDevice AA:BB:CC:DD:EE:03 TM-m30\n")
	devices := answer["devices"].([]*bluetoothDevice)
	if answer["present"] != true || answer["on"] != true || len(devices) != 2 || !devices[0].Connected || !devices[0].Paired || devices[1].Name != "New printer" || devices[1].Paired {
		t.Fatalf("read as %+v", answer)
	}
}

// Another kind of computer than this one gets the program built for it, or none.
func TestTillProgramForItsOwnComputer(t *testing.T) {
	_, path := ownRuntime()
	if own, _ := runtimeFor(runtime.GOOS, runtime.GOARCH); own.SHA256 == "" {
		t.Fatal("the same kind of computer gets this program")
	}
	other := map[string]string{"amd64": "arm64", "arm64": "amd64"}[runtime.GOARCH]
	if sum, _ := runtimeFor("linux", other); sum.SHA256 != "" {
		t.Fatal("nothing was built for the other kind")
	}
	built := path + "-linux-" + other
	if err := os.WriteFile(built, []byte("a till's program"), 0o755); err != nil {
		t.Skip(err)
	}
	defer os.Remove(built)
	if sum, file := runtimeFor("linux", other); sum.Size != 16 || file != built {
		t.Fatalf("got %+v %s", sum, file)
	}
	if sum, _ := runtimeFor("linux", "../../etc/passwd"); sum.SHA256 != "" {
		t.Fatal("only known kinds")
	}
}

func TestTillWindowFilesFollowTheProgram(t *testing.T) {
	_, path := ownRuntime()
	directory := filepath.Join(filepath.Dir(path), "electron", "resources", "app")
	if err := os.MkdirAll(directory, 0o755); err != nil {
		t.Skip(err)
	}
	defer os.RemoveAll(filepath.Join(filepath.Dir(path), "electron"))
	if err := os.WriteFile(filepath.Join(directory, "main.js"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	PutTillWindow()
	for _, name := range tillWindowFiles {
		wanted, _ := tillInstallFiles.ReadFile("till/app/" + name)
		if held, err := os.ReadFile(filepath.Join(directory, name)); err != nil || string(held) != string(wanted) {
			t.Errorf("%s is not the program's own", name)
		}
	}
}

// Device settings answer this computer only.
func TestTillDeviceSettingsAreLocal(t *testing.T) {
	handler := tillLocal(func(*http.Request, string) (any, error) { return map[string]any{"ok": true}, nil })
	for name, want := range map[string]int{"127.0.0.1:5000": 200, "[::1]:5000": 200, "192.168.1.20:5000": 404} {
		request := httptest.NewRequest("GET", "http://127.0.0.1:8090/till-local/about", nil)
		request.RemoteAddr = name
		request.Header.Set("X-Till", "1")
		recorder := httptest.NewRecorder()
		handler(recorder, request)
		if recorder.Code != want {
			t.Errorf("%s: %d, want %d", name, recorder.Code, want)
		}
	}
}
