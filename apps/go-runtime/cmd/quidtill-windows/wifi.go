//go:build windows

package main

import (
	"encoding/xml"
	"errors"
	"fmt"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Wi-Fi by Windows' own WLAN service (not netsh, whose words are in the language of the computer).

var (
	wlanapi          = windows.NewLazySystemDLL("wlanapi.dll")
	wlanOpen         = wlanapi.NewProc("WlanOpenHandle")
	wlanClose        = wlanapi.NewProc("WlanCloseHandle")
	wlanInterfaces   = wlanapi.NewProc("WlanEnumInterfaces")
	wlanNetworks     = wlanapi.NewProc("WlanGetAvailableNetworkList")
	wlanProfiles     = wlanapi.NewProc("WlanGetProfileList")
	wlanScan         = wlanapi.NewProc("WlanScan")
	wlanSetProfile   = wlanapi.NewProc("WlanSetProfile")
	wlanConnect      = wlanapi.NewProc("WlanConnect")
	wlanDelete       = wlanapi.NewProc("WlanDeleteProfile")
	wlanSetInterface = wlanapi.NewProc("WlanSetInterface")
	wlanQuery        = wlanapi.NewProc("WlanQueryInterface")
	wlanFree         = wlanapi.NewProc("WlanFreeMemory")
)

type wlanCard struct { // WLAN_INTERFACE_INFO
	id    windows.GUID
	name  [256]uint16
	state uint32
}

type wlanNetwork struct { // WLAN_AVAILABLE_NETWORK
	profile     [256]uint16
	nameLength  uint32
	name        [32]byte
	kind        uint32
	stations    uint32
	connectable int32
	why         uint32
	phyCount    uint32
	phys        [8]uint32
	morePhys    int32
	signal      uint32
	secured     int32
	auth        uint32
	cipher      uint32
	flags       uint32
	reserved    uint32
}

type wlan struct {
	handle windows.Handle
	card   wlanCard
}

var errNoWifi = errors.New("This till has no Wi-Fi")

func openWlan() (*wlan, error) {
	if wlanapi.Load() != nil || wlanOpen.Find() != nil {
		return nil, errNoWifi
	}
	line := &wlan{}
	var version uint32
	if code, _, _ := wlanOpen.Call(2, 0, uintptr(unsafe.Pointer(&version)), uintptr(unsafe.Pointer(&line.handle))); code != 0 {
		return nil, errNoWifi
	}
	var list *struct{ count, index uint32 }
	if code, _, _ := wlanInterfaces.Call(uintptr(line.handle), 0, uintptr(unsafe.Pointer(&list))); code != 0 || list == nil || list.count == 0 {
		line.close()
		return nil, errNoWifi
	}
	line.card = *(*wlanCard)(unsafe.Add(unsafe.Pointer(list), 8))
	wlanFree.Call(uintptr(unsafe.Pointer(list)))
	return line, nil
}

func (line *wlan) close() { _, _, _ = wlanClose.Call(uintptr(line.handle), 0) }

func (line *wlan) guid() uintptr { return uintptr(unsafe.Pointer(&line.card.id)) }

const radioState = 4 // wlan_intf_opcode_radio_state

type wlanRadios struct {
	count uint32
	each  [64]struct{ phy, software, hardware uint32 }
}

func (line *wlan) radio() bool {
	var size uint32
	var radios *wlanRadios
	if code, _, _ := wlanQuery.Call(uintptr(line.handle), line.guid(), radioState, 0, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&radios)), 0); code != 0 || radios == nil {
		return true
	}
	defer wlanFree.Call(uintptr(unsafe.Pointer(radios)))
	for _, one := range radios.each[:min(radios.count, 64)] {
		if one.software == 1 && one.hardware == 1 {
			return true
		}
	}
	return false
}

func (line *wlan) networks() []wlanNetwork {
	var list *struct{ count, index uint32 }
	if code, _, _ := wlanNetworks.Call(uintptr(line.handle), line.guid(), 0, 0, uintptr(unsafe.Pointer(&list))); code != 0 || list == nil {
		return nil
	}
	defer wlanFree.Call(uintptr(unsafe.Pointer(list)))
	return append([]wlanNetwork{}, unsafe.Slice((*wlanNetwork)(unsafe.Add(unsafe.Pointer(list), 8)), list.count)...)
}

func (line *wlan) saved() []string {
	var list *struct{ count, index uint32 }
	if code, _, _ := wlanProfiles.Call(uintptr(line.handle), line.guid(), 0, uintptr(unsafe.Pointer(&list))); code != 0 || list == nil {
		return nil
	}
	defer wlanFree.Call(uintptr(unsafe.Pointer(list)))
	type profile struct {
		name  [256]uint16
		flags uint32
	}
	names := []string{}
	for _, one := range unsafe.Slice((*profile)(unsafe.Add(unsafe.Pointer(list), 8)), list.count) {
		names = append(names, windows.UTF16ToString(one.name[:]))
	}
	return names
}

func (one wlanNetwork) ssid() string { return string(one.name[:min(one.nameLength, 32)]) }

// escaped as nmcli -t writes it.
func escaped(text string) string {
	return strings.NewReplacer(`\`, `\\`, `:`, `\:`, "\n", " ").Replace(text)
}

func wifiList(scan bool) string {
	out := strings.Builder{}
	line, err := openWlan()
	if err == nil {
		defer line.close()
		if line.radio() {
			out.WriteString("[radio]\nenabled\n")
			if scan {
				_, _, _ = wlanScan.Call(uintptr(line.handle), line.guid(), 0, 0, 0)
				time.Sleep(4 * time.Second)
			}
		} else {
			out.WriteString("[radio]\ndisabled\n")
		}
	}
	out.WriteString("[cards]\n")
	if err == nil {
		out.WriteString("wifi:wifi:there\n")
	}
	if cablePlugged() {
		out.WriteString("cable:ethernet:connected\n")
	}
	if err != nil {
		return out.String()
	}
	out.WriteString("[saved]\n")
	for _, name := range line.saved() {
		out.WriteString("802-11-wireless:" + escaped(name) + "\n")
	}
	out.WriteString("[networks]\n")
	for _, one := range line.networks() {
		used, lock := " ", "--"
		if one.flags&1 != 0 {
			used = "*"
		}
		if one.secured != 0 {
			lock = "WPA"
		}
		fmt.Fprintf(&out, "%s:%d:%s:%s\n", used, one.signal, lock, escaped(one.ssid()))
	}
	return out.String()
}

func cablePlugged() bool {
	size := uint32(32 << 10)
	buffer := make([]byte, size)
	first := (*windows.IpAdapterAddresses)(unsafe.Pointer(&buffer[0]))
	if windows.GetAdaptersAddresses(windows.AF_INET, windows.GAA_FLAG_INCLUDE_GATEWAYS, 0, first, &size) != nil {
		return false
	}
	for one := first; one != nil; one = one.Next {
		if one.IfType == windows.IF_TYPE_ETHERNET_CSMACD && one.OperStatus == windows.IfOperStatusUp && one.FirstGatewayAddress != nil {
			return true
		}
	}
	return false
}

func wifiPower(on bool) error {
	line, err := openWlan()
	if err != nil {
		return err
	}
	defer line.close()
	state := uint32(2)
	if on {
		state = 1
	}
	var size uint32
	var radios *wlanRadios
	count := uint32(1)
	if code, _, _ := wlanQuery.Call(uintptr(line.handle), line.guid(), radioState, 0, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&radios)), 0); code == 0 && radios != nil {
		count = min(radios.count, 64)
		wlanFree.Call(uintptr(unsafe.Pointer(radios)))
	}
	for phy := range count {
		change := struct{ phy, software, hardware uint32 }{phy, state, 0}
		if code, _, _ := wlanSetInterface.Call(uintptr(line.handle), line.guid(), radioState, unsafe.Sizeof(change), uintptr(unsafe.Pointer(&change)), 0); code != 0 {
			return errors.New("Windows did not change the Wi-Fi. Is it switched off on the computer itself?")
		}
	}
	return nil
}

func inXML(text string) string {
	out := strings.Builder{}
	_ = xml.EscapeText(&out, []byte(text))
	return out.String()
}

// wifiProfile: a network as Windows keeps it.
func wifiProfile(name, password, auth string, hidden bool) string {
	security := `<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>`
	if password != "" {
		security = `<authEncryption><authentication>` + auth + `</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption>` +
			`<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>` + inXML(password) + `</keyMaterial></sharedKey>`
	}
	return `<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>` + inXML(name) +
		`</name><SSIDConfig><SSID><hex>` + fmt.Sprintf("%X", name) + `</hex></SSID><nonBroadcast>` + fmt.Sprint(hidden) + `</nonBroadcast></SSIDConfig>` +
		`<connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>` + security + `</security></MSM></WLANProfile>`
}

func wifiJoin(name, password string) error {
	line, err := openWlan()
	if err != nil {
		return err
	}
	defer line.close()
	saved, seen, auths := false, false, []string{"WPA2PSK", "WPA3SAE"}
	for _, one := range line.saved() {
		saved = saved || one == name
	}
	for _, one := range line.networks() {
		if one.ssid() == name {
			seen = true
			if one.auth == 9 || one.auth == 10 { // only WPA3
				auths = []string{"WPA3SAE", "WPA2PSK"}
			}
		}
	}
	profile, _ := windows.UTF16PtrFromString(name)
	forget := func() {
		_, _, _ = wlanDelete.Call(uintptr(line.handle), line.guid(), uintptr(unsafe.Pointer(profile)), 0)
	}
	if password == "" && saved {
		return line.connect(name)
	}
	if password == "" {
		auths = []string{""}
	}
	// A new password replaces the saved one; when it is wrong nothing half-made stays.
	last := errors.New("It did not connect. Is the network near?")
	for _, auth := range auths {
		text, err := windows.UTF16PtrFromString(wifiProfile(name, password, auth, !seen))
		if err != nil {
			return err
		}
		var reason uint32
		if code, _, _ := wlanSetProfile.Call(uintptr(line.handle), line.guid(), 0, uintptr(unsafe.Pointer(text)), 0, 1, 0, uintptr(unsafe.Pointer(&reason))); code != 0 {
			continue // this computer does not know that kind
		}
		if last = line.connect(name); last == nil {
			return nil
		}
		forget()
	}
	if password != "" {
		return errors.New("The Wi-Fi password is not right, or the network is too far")
	}
	return last
}

func (line *wlan) connect(name string) error {
	profile, _ := windows.UTF16PtrFromString(name)
	order := struct { // WLAN_CONNECTION_PARAMETERS
		mode     uint32
		profile  *uint16
		ssid     uintptr
		stations uintptr
		kind     uint32
		flags    uint32
	}{0, profile, 0, 0, 1, 0}
	if code, _, _ := wlanConnect.Call(uintptr(line.handle), line.guid(), uintptr(unsafe.Pointer(&order)), 0); code != 0 {
		return errors.New("It did not connect. Is the network near?")
	}
	if waitFor(25*time.Second, func() bool {
		for _, one := range line.networks() {
			if one.ssid() == name && one.flags&1 != 0 {
				return true
			}
		}
		return false
	}) {
		return nil
	}
	return errors.New("It did not connect. Is the network near?")
}

func wifiForget(name string) error {
	line, err := openWlan()
	if err != nil {
		return err
	}
	defer line.close()
	profile, err := windows.UTF16PtrFromString(name)
	if err != nil || name == "" {
		return errors.New("choose a network")
	}
	if code, _, _ := wlanDelete.Call(uintptr(line.handle), line.guid(), uintptr(unsafe.Pointer(profile)), 0); code != 0 {
		return errors.New("that network is not saved")
	}
	return nil
}
