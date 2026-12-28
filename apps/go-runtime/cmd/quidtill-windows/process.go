//go:build windows

package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	advapi32      = windows.NewLazySystemDLL("advapi32.dll")
	procLogonUser = advapi32.NewProc("LogonUserW")
)

// localService: the till's server and database run as this built-in account.
// It has no more rights on the computer than an ordinary person.
func localService() (windows.Token, error) {
	var token windows.Token
	name, _ := windows.UTF16PtrFromString("LocalService")
	domain, _ := windows.UTF16PtrFromString("NT AUTHORITY")
	empty, _ := windows.UTF16PtrFromString("")
	const logonService, providerDefault = 5, 0
	ok, _, err := procLogonUser.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(domain)), uintptr(unsafe.Pointer(empty)),
		logonService, providerDefault, uintptr(unsafe.Pointer(&token)))
	if ok == 0 {
		return 0, fmt.Errorf("the LocalService account: %w", err)
	}
	return token, nil
}

// program is one that was started with another account's rights, or in
// another session, which os/exec cannot do.
type program struct {
	handle windows.Handle
	pid    uint32
	stdin  *os.File // this side's end; nil when none was asked for
	ended  chan struct{}
	code   uint32
}

type start struct {
	token   windows.Token
	desktop string // "" gives it one of its own
	path    string
	args    []string
	env     []string
	dir     string
	stdin   bool
	out     *os.File
	hidden  bool
}

func (what start) run() (*program, error) {
	info := windows.StartupInfoEx{StartupInfo: windows.StartupInfo{Flags: windows.STARTF_USESTDHANDLES}}
	info.Cb = uint32(unsafe.Sizeof(info))
	theirs := []windows.Handle{} // the only ones it gets
	info.Desktop, _ = windows.UTF16PtrFromString(what.desktop)
	if what.hidden {
		info.Flags |= windows.STARTF_USESHOWWINDOW
		info.ShowWindow = windows.SW_HIDE
	}
	give := func(file *os.File) (windows.Handle, error) {
		var given windows.Handle
		self := windows.CurrentProcess()
		err := windows.DuplicateHandle(self, windows.Handle(file.Fd()), self, &given, 0, true, windows.DUPLICATE_SAME_ACCESS)
		if err == nil {
			theirs = append(theirs, given)
		}
		return given, err
	}
	var err error
	made := &program{ended: make(chan struct{})}
	if what.stdin {
		from, ours, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		defer from.Close()
		if info.StdInput, err = give(from); err != nil {
			ours.Close()
			return nil, err
		}
		defer windows.CloseHandle(info.StdInput)
		made.stdin = ours
	}
	if what.out != nil {
		if info.StdOutput, err = give(what.out); err != nil {
			return nil, err
		}
		defer windows.CloseHandle(info.StdOutput)
		info.StdErr = info.StdOutput
	}
	line := syscall.EscapeArg(what.path)
	for _, argument := range what.args {
		line += " " + syscall.EscapeArg(argument)
	}
	command, err := windows.UTF16PtrFromString(line)
	if err != nil {
		return nil, err
	}
	path, _ := windows.UTF16PtrFromString(what.path)
	dir, _ := windows.UTF16PtrFromString(what.dir)
	var process windows.ProcessInformation
	flags := uint32(windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_NEW_PROCESS_GROUP | windows.EXTENDED_STARTUPINFO_PRESENT)
	list, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return nil, err
	}
	defer list.Delete()
	if len(theirs) > 0 {
		// Without this it would get every open end of this service, and the end of its own input would never be seen.
		if err := list.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&theirs[0]), uintptr(len(theirs))*unsafe.Sizeof(theirs[0])); err != nil {
			return nil, err
		}
	}
	info.ProcThreadAttributeList = list.List()
	if what.desktop == "" {
		flags |= windows.CREATE_NO_WINDOW
	}
	if err := windows.CreateProcessAsUser(what.token, path, command, nil, nil, len(theirs) > 0, flags, environment(what.env), dir, &info.StartupInfo, &process); err != nil {
		if made.stdin != nil {
			made.stdin.Close()
		}
		return nil, fmt.Errorf("%s did not start: %w", filepath.Base(what.path), err)
	}
	windows.CloseHandle(process.Thread)
	made.handle, made.pid = process.Process, process.ProcessId
	go func() {
		_, _ = windows.WaitForSingleObject(made.handle, windows.INFINITE)
		_ = windows.GetExitCodeProcess(made.handle, &made.code)
		close(made.ended)
	}()
	return made, nil
}

func (made *program) end() { _ = windows.TerminateProcess(made.handle, 1) }

// environment: a list of NAME=value as Windows wants it.
func environment(values []string) *uint16 {
	block := []uint16{}
	for _, value := range values {
		one, err := windows.UTF16FromString(value)
		if err != nil {
			continue
		}
		block = append(block, one...)
	}
	block = append(block, 0)
	if len(values) == 0 {
		block = append(block, 0)
	}
	return &block[0]
}

// plainEnvironment: what every Windows program needs, and nothing of the service's own.
func plainEnvironment(more ...string) []string {
	kept := []string{}
	for _, name := range []string{"SystemRoot", "SystemDrive", "windir", "ProgramData", "ProgramFiles", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "ComSpec", "PATHEXT"} {
		if value := os.Getenv(name); value != "" {
			kept = append(kept, name+"="+value)
		}
	}
	root := os.Getenv("SystemRoot")
	temp := state("temp")
	return append(append(kept, "PATH="+root+`\System32;`+root+`;`+root+`\System32\Wbem;`+root+`\System32\WindowsPowerShell\v1.0`,
		"TEMP="+temp, "TMP="+temp), more...)
}

// ---- one job for all: when the service goes, however it goes, they go too ----

var together = sync.OnceValue(func() windows.Handle {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		log.Printf("job: %v", err)
		return 0
	}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		log.Printf("job: %v", err)
	}
	return job
})

func (made *program) stayTogether() {
	if job := together(); job != 0 {
		if err := windows.AssignProcessToJobObject(job, made.handle); err != nil {
			log.Printf("job: %v", err)
		}
	}
}

// ---- logs: a file each, and the one before ----

type logFile struct {
	mu   sync.Mutex
	path string
	file *os.File
	size int64
}

const logLimit = 4 << 20

func openLog(name string) *logFile {
	_ = os.MkdirAll(state("logs"), 0o700)
	return &logFile{path: state("logs", name)}
}

func (out *logFile) Write(data []byte) (int, error) {
	out.mu.Lock()
	defer out.mu.Unlock()
	if out.file != nil && out.size > logLimit {
		out.file.Close()
		out.file = nil
		_ = os.Remove(out.path + ".1")
		_ = os.Rename(out.path, out.path+".1")
	}
	if out.file == nil {
		file, err := os.OpenFile(out.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return len(data), nil // a full disk must not stop the till
		}
		out.file, out.size = file, 0
		if info, err := file.Stat(); err == nil {
			out.size = info.Size()
		}
	}
	count, _ := out.file.Write(data)
	out.size += int64(count)
	return len(data), nil
}

func keepLogs(name string) { log.SetOutput(openLog(name)) }

// follow copies what a program says into its log until it ends.
func (out *logFile) follow() (*os.File, error) {
	from, to, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	go func() {
		_, _ = io.Copy(out, from)
		from.Close()
	}()
	return to, nil
}

// ---- programs by the file they run from ----

func eachProgram(folder string, do func(pid uint32, path string)) {
	shot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer windows.CloseHandle(shot)
	entry := windows.ProcessEntry32{}
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(shot, &entry); err == nil; err = windows.Process32Next(shot, &entry) {
		process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, entry.ProcessID)
		if err != nil {
			continue
		}
		name := make([]uint16, 1024)
		size := uint32(len(name))
		if windows.QueryFullProcessImageName(process, 0, &name[0], &size) == nil {
			if path := windows.UTF16ToString(name[:size]); strings.HasPrefix(strings.ToLower(path), strings.ToLower(folder)) {
				do(entry.ProcessID, path)
			}
		}
		windows.CloseHandle(process)
	}
}

// closeProgramsIn ends every program that runs from this folder, but not this one.
func closeProgramsIn(folder string) {
	eachProgram(folder, func(pid uint32, _ string) {
		if pid == uint32(os.Getpid()) || pid == uint32(os.Getppid()) {
			return
		}
		if process, err := windows.OpenProcess(windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, pid); err == nil {
			_ = windows.TerminateProcess(process, 0)
			_, _ = windows.WaitForSingleObject(process, 5000)
			windows.CloseHandle(process)
		}
	})
}

// ---- the person at the screen ----

var errNobody = errors.New("nobody is signed in on this computer")

// atTheScreen: the account and session of who uses the computer now.
func atTheScreen() (windows.Token, uint32, error) {
	sessions := []uint32{}
	if console := windows.WTSGetActiveConsoleSessionId(); console != 0xffffffff {
		sessions = append(sessions, console)
	}
	var list *windows.WTS_SESSION_INFO
	var count uint32
	if windows.WTSEnumerateSessions(0, 0, 1, &list, &count) == nil {
		for _, one := range unsafe.Slice(list, count) {
			if one.State == windows.WTSActive {
				sessions = append(sessions, one.SessionID)
			}
		}
		windows.WTSFreeMemory(uintptr(unsafe.Pointer(list)))
	}
	for _, session := range sessions {
		var token windows.Token
		if windows.WTSQueryUserToken(session, &token) == nil {
			return token, session, nil
		}
	}
	return 0, 0, errNobody
}

// inTheirSession runs this program as the person at the screen.
func inTheirSession(out *os.File, in bool, desktop string, arguments ...string) (*program, error) {
	token, _, err := atTheScreen()
	if err != nil {
		return nil, err
	}
	defer token.Close()
	var block *uint16
	if err := windows.CreateEnvironmentBlock(&block, token, false); err != nil {
		return nil, err
	}
	defer windows.DestroyEnvironmentBlock(block)
	env := []string{}
	for at := unsafe.Pointer(block); ; {
		one := windows.UTF16PtrToString((*uint16)(at))
		if one == "" {
			break
		}
		env = append(env, one)
		at = unsafe.Add(at, 2*(len(windows.StringToUTF16(one))))
	}
	return start{token: token, desktop: desktop, path: filepath.Join(programs(), "QuidtillService.exe"), args: arguments,
		env: env, dir: programs(), stdin: in, out: out}.run()
}

// askTheirSession: the same, and what it answers.
func askTheirSession(within time.Duration, arguments ...string) ([]byte, error) {
	from, to, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer from.Close()
	made, err := inTheirSession(to, false, `winsta0\default`, append([]string{"here"}, arguments...)...)
	to.Close()
	if err != nil {
		return nil, err
	}
	said := make(chan []byte, 1)
	go func() { content, _ := io.ReadAll(from); said <- content }()
	select {
	case content := <-said:
		<-made.ended
		if made.code != 0 {
			return nil, errors.New(strings.TrimPrefix(strings.TrimSpace(string(content)), "Stopped: "))
		}
		return content, nil
	case <-time.After(within):
		made.end()
		return nil, errors.New("the screen did not answer")
	}
}
