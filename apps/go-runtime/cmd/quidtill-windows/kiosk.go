//go:build windows

package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// A computer that is only a till: when it is switched on Windows signs in by
// itself as `quidtill`, an ordinary account with no rights, whose desktop is
// the till window. The shop's own account stays as it was: Ctrl+Alt+Del,
// Sign out, and it is there. Every setting changed is written down first and
// put back when this is switched off or Quidtill is removed.

const (
	runKey   = `SOFTWARE\Microsoft\Windows\CurrentVersion\Run`
	logonKey = `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon`
)

var (
	netapi32       = windows.NewLazySystemDLL("netapi32.dll")
	netUserAdd     = netapi32.NewProc("NetUserAdd")
	netUserSet     = netapi32.NewProc("NetUserSetInfo")
	netUserDel     = netapi32.NewProc("NetUserDel")
	netGroupAdd    = netapi32.NewProc("NetLocalGroupAddMembers")
	userenv        = windows.NewLazySystemDLL("userenv.dll")
	createProfile  = userenv.NewProc("CreateProfile")
	deleteProfile  = userenv.NewProc("DeleteProfileW")
	lsaOpen        = advapi32.NewProc("LsaOpenPolicy")
	lsaStore       = advapi32.NewProc("LsaStorePrivateData")
	lsaClose       = advapi32.NewProc("LsaClose")
	procRegLoadKey = advapi32.NewProc("RegLoadKeyW")
	procRegUnload  = advapi32.NewProc("RegUnLoadKeyW")
	kioskHive      = "QuidtillKiosk"
	errNoAccount   = errors.New("no such account")
)

type change struct {
	Path string  `json:"path"`
	Name string  `json:"name"`
	Text *string `json:"text,omitempty"`
	Num  *uint32 `json:"num,omitempty"`
	Had  bool    `json:"had"`
}

func changesFile() string { return state("control", "windows-before.json") }

type changes struct{ list []change }

// set changes one of Windows' settings, and writes down what it was.
func (before *changes) set(path, name string, value any) error {
	key, _, err := registry.CreateKey(registry.LOCAL_MACHINE, path, registry.QUERY_VALUE|registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer key.Close()
	was := change{Path: path, Name: name}
	if text, _, err := key.GetStringValue(name); err == nil {
		was.Had, was.Text = true, &text
	} else if number, _, err := key.GetIntegerValue(name); err == nil {
		small := uint32(number)
		was.Had, was.Num = true, &small
	}
	known := false
	for _, one := range before.list {
		known = known || one.Path == path && one.Name == name
	}
	if !known {
		before.list = append(before.list, was)
		content, _ := json.Marshal(before.list)
		if err := os.WriteFile(changesFile(), content, 0o600); err != nil {
			return err
		}
	}
	if number, isNumber := value.(int); isNumber {
		return key.SetDWordValue(name, uint32(number))
	}
	return key.SetStringValue(name, value.(string))
}

func readChanges() *changes {
	before := &changes{}
	if content, err := os.ReadFile(changesFile()); err == nil {
		_ = json.Unmarshal(content, &before.list)
	}
	return before
}

func (before *changes) putBack() {
	for _, was := range before.list {
		key, err := registry.OpenKey(registry.LOCAL_MACHINE, was.Path, registry.SET_VALUE|registry.WOW64_64KEY)
		if err != nil {
			continue
		}
		switch {
		case !was.Had:
			_ = key.DeleteValue(was.Name)
		case was.Text != nil:
			_ = key.SetStringValue(was.Name, *was.Text)
		case was.Num != nil:
			_ = key.SetDWordValue(was.Name, *was.Num)
		}
		key.Close()
	}
	_ = os.Remove(changesFile())
}

func setTillOnly(on bool) error {
	run, _, err := registry.CreateKey(registry.LOCAL_MACHINE, runKey, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer run.Close()
	opens := syscall.EscapeArg(filepath.Join(programs(), "QuidtillService.exe")) + " session"
	if !on {
		if setting("TillOnly") == "1" {
			readChanges().putBack()
			_ = storeSecret("DefaultPassword", "")
			if err := removeKiosk(); err != nil {
				say("  the account %s stays: %v", kioskUser, err)
			}
		}
		if err := run.SetStringValue("Quidtill", opens); err != nil { // beside the desktop, at sign-in
			return err
		}
		return keepSetting("TillOnly", "0")
	}
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return err
	}
	password := "Qt-" + hex.EncodeToString(random)
	id, err := kioskAccount(password)
	if err != nil {
		return err
	}
	if err := kioskDesktop(id, opens); err != nil {
		return err
	}
	if err := storeSecret("DefaultPassword", password); err != nil {
		return err
	}
	computer, _ := windows.ComputerName()
	before := readChanges()
	for _, one := range []struct {
		path, name string
		value      any
	}{
		{logonKey, "AutoAdminLogon", "1"}, {logonKey, "DefaultUserName", kioskUser}, {logonKey, "DefaultDomainName", computer},
		{`SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device`, "DevicePasswordLessBuildVersion", 0},
		{`SOFTWARE\Policies\Microsoft\Windows\OOBE`, "DisablePrivacyExperience", 1}, // no questions at the first sign-in
		{logonKey, "EnableFirstLogonAnimation", 0},
		{`SOFTWARE\Policies\Microsoft\Windows\Personalization`, "NoLockScreen", 1},
		{`SOFTWARE\Policies\Microsoft\Windows\EdgeUI`, "AllowEdgeSwipe", 0},
		{`SOFTWARE\Policies\Microsoft\Windows\System`, "DisableLogonBackgroundImage", 1},
		// Windows updates stay on, at night; the till never restarts by itself while it is used.
		{`SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU`, "NoAutoRebootWithLoggedOnUsers", 1},
		{`SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU`, "AUOptions", 4},
		{`SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU`, "ScheduledInstallDay", 0},
		{`SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU`, "ScheduledInstallTime", 4},
	} {
		if err := before.set(one.path, one.name, one.value); err != nil {
			return err
		}
	}
	// A password in the open would win over the sealed one.
	if key, err := registry.OpenKey(registry.LOCAL_MACHINE, logonKey, registry.SET_VALUE|registry.WOW64_64KEY); err == nil {
		_ = key.DeleteValue("DefaultPassword")
		_ = key.DeleteValue("AutoLogonCount")
		key.Close()
	}
	_ = run.DeleteValue("Quidtill")
	for _, what := range []string{"standby-timeout-ac", "standby-timeout-dc", "hibernate-timeout-ac", "hibernate-timeout-dc", "monitor-timeout-ac", "monitor-timeout-dc"} {
		quiet("powercfg.exe", "/change", what, "0")
	}
	return keepSetting("TillOnly", "1")
}

// kioskHere: the till's own account is the one at the screen.
func kioskHere() bool {
	token, _, err := atTheScreen()
	if err != nil {
		return false
	}
	defer token.Close()
	who, err := token.GetTokenUser()
	if err != nil {
		return false
	}
	name, _, _, err := who.User.Sid.LookupAccount("")
	return err == nil && name == kioskUser
}

func wide(text string) *uint16 { value, _ := windows.UTF16PtrFromString(text); return value }

// kioskAccount makes the account, or gives the one that is there a new password.
func kioskAccount(password string) (*windows.SID, error) {
	const userExists, script, passwordStays, passwordFixed = 2224, 0x1, 0x10000, 0x40
	account := struct { // USER_INFO_1
		name, password *uint16
		age, privilege uint32
		home, comment  *uint16
		flags          uint32
		scriptPath     *uint16
	}{name: wide(kioskUser), password: wide(password), privilege: 1, comment: wide("Quidtill till"), flags: script | passwordStays | passwordFixed}
	code, _, _ := netUserAdd.Call(0, 1, uintptr(unsafe.Pointer(&account)), 0)
	if code == userExists {
		fresh := struct{ password *uint16 }{wide(password)}
		code, _, _ = netUserSet.Call(0, uintptr(unsafe.Pointer(wide(kioskUser))), 1003, uintptr(unsafe.Pointer(&fresh)), 0)
	}
	if code != 0 {
		return nil, fmt.Errorf("the till's account was not made (%d)", code)
	}
	computer, _ := windows.ComputerName()
	id, _, _, err := windows.LookupSID("", computer+`\`+kioskUser)
	if err != nil {
		return nil, err
	}
	users, err := windows.CreateWellKnownSid(windows.WinBuiltinUsersSid)
	if err != nil {
		return nil, err
	}
	group, _, _, err := users.LookupAccount("")
	if err != nil {
		return nil, err
	}
	member := struct{ id *windows.SID }{id}
	_, _, _ = netGroupAdd.Call(0, uintptr(unsafe.Pointer(wide(group))), 0, uintptr(unsafe.Pointer(&member)), 1) // already in it: fine
	return id, nil
}

// kioskDesktop: the account opens the till window where others open the desktop.
func kioskDesktop(id *windows.SID, opens string) error {
	folder := make([]uint16, 260)
	code, _, _ := createProfile.Call(uintptr(unsafe.Pointer(wide(id.String()))), uintptr(unsafe.Pointer(wide(kioskUser))), uintptr(unsafe.Pointer(&folder[0])), uintptr(len(folder)))
	const exists = 0x800700b7
	if uint32(code) != 0 && uint32(code) != exists {
		return fmt.Errorf("the till account's folder was not made (%x)", uint32(code))
	}
	write := func(root string) error {
		shell, _, err := registry.CreateKey(registry.USERS, root+`\Software\Microsoft\Windows\CurrentVersion\Policies\System`, registry.SET_VALUE)
		if err != nil {
			return err
		}
		defer shell.Close()
		for _, name := range []string{"DisableTaskMgr", "DisableLockWorkstation", "DisableChangePassword"} {
			if err := shell.SetDWordValue(name, 1); err != nil {
				return err
			}
		}
		if err := shell.SetStringValue("Shell", opens); err != nil {
			return err
		}
		logon, _, err := registry.CreateKey(registry.USERS, root+`\Software\Microsoft\Windows NT\CurrentVersion\Winlogon`, registry.SET_VALUE)
		if err != nil {
			return err
		}
		defer logon.Close()
		return logon.SetStringValue("Shell", opens)
	}
	// It is signed in now: its settings are open already.
	if key, err := registry.OpenKey(registry.USERS, id.String(), registry.QUERY_VALUE); err == nil {
		key.Close()
		return write(id.String())
	}
	where, err := profileFolder(id)
	if err != nil {
		return err
	}
	for _, right := range []string{"SeRestorePrivilege", "SeBackupPrivilege"} {
		if err := allow(right); err != nil {
			return err
		}
	}
	if code, _, _ := procRegLoadKey.Call(uintptr(registry.USERS), uintptr(unsafe.Pointer(wide(kioskHive))), uintptr(unsafe.Pointer(wide(filepath.Join(where, "NTUSER.DAT"))))); code != 0 {
		return fmt.Errorf("the till account's settings did not open (%d)", code)
	}
	err = write(kioskHive)
	waitFor(5*time.Second, func() bool {
		code, _, _ := procRegUnload.Call(uintptr(registry.USERS), uintptr(unsafe.Pointer(wide(kioskHive))))
		return code == 0
	})
	return err
}

func profileFolder(id *windows.SID) (string, error) {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\`+id.String(), registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return "", errNoAccount
	}
	defer key.Close()
	path, _, err := key.GetStringValue("ProfileImagePath")
	if err != nil {
		return "", err
	}
	return registry.ExpandString(path)
}

func removeKiosk() error {
	if kioskHere() {
		return errors.New("it is signed in now")
	}
	computer, _ := windows.ComputerName()
	id, _, _, err := windows.LookupSID("", computer+`\`+kioskUser)
	if err != nil {
		return nil
	}
	_, _, _ = deleteProfile.Call(uintptr(unsafe.Pointer(wide(id.String()))), 0, 0)
	if code, _, _ := netUserDel.Call(0, uintptr(unsafe.Pointer(wide(kioskUser)))); code != 0 {
		return fmt.Errorf("Windows says %d", code)
	}
	return nil
}

// storeSecret seals a value where Windows' own sign-in looks for it (LSA);
// "" takes it away.
func storeSecret(name, value string) error {
	type text struct { // LSA_UNICODE_STRING
		length, room uint16
		at           *uint16
	}
	of := func(words string) text {
		return text{uint16(2 * len(windows.StringToUTF16(words)[:len(windows.StringToUTF16(words))-1])), uint16(2 * len(windows.StringToUTF16(words))), wide(words)}
	}
	attributes := struct {
		length     uint32
		root       uintptr
		name       uintptr
		attributes uint32
		descriptor uintptr
		quality    uintptr
	}{}
	attributes.length = uint32(unsafe.Sizeof(attributes))
	const createSecret = 0x20
	var policy uintptr
	if code, _, _ := lsaOpen.Call(0, uintptr(unsafe.Pointer(&attributes)), createSecret, uintptr(unsafe.Pointer(&policy))); code != 0 {
		return fmt.Errorf("the till's sign-in was not kept (%x)", uint32(code))
	}
	defer lsaClose.Call(policy)
	key, secret := of(name), of(value)
	data := uintptr(unsafe.Pointer(&secret))
	if value == "" {
		data = 0
	}
	if code, _, _ := lsaStore.Call(policy, uintptr(unsafe.Pointer(&key)), data); code != 0 && value != "" {
		return fmt.Errorf("the till's sign-in was not kept (%x)", uint32(code))
	}
	return nil
}
