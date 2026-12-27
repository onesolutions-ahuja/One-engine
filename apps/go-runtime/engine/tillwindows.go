package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// A till on Windows. The till's server is the same program as on Linux; what
// needs the computer itself (Wi-Fi, the clock, printers, restart) is done by
// the Quidtill service (cmd/quidtill-windows), by the same fixed list of
// commands as `quidtill device` on Linux. The service starts this program and
// tells it where to ask (TILL_DEVICE) and with which key (TILL_DEVICE_KEY),
// new at every start and known to nobody else.

var tillOnWindows = runtime.GOOS == "windows"

const tillPrintLimit = 4 << 20

// Windows says itself what a .js is, and any program may have changed it: a
// till that calls its app's code plain text shows nothing. So they are fixed here.
func init() {
	if !tillOnWindows {
		return
	}
	for extension, kind := range map[string]string{
		".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
		".html": "text/html; charset=utf-8", ".json": "application/json", ".map": "application/json", ".webmanifest": "application/manifest+json",
		".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
		".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf",
		".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".xml": "text/xml; charset=utf-8", ".wasm": "application/wasm",
		".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4",
	} {
		_ = mime.AddExtensionType(extension, kind)
	}
}

// windowsHelper asks the service for one command of the list.
func windowsHelper(ctx context.Context, input []byte, arguments ...string) (string, error) {
	body, _ := json.Marshal(map[string]any{"arguments": arguments, "input": input})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, os.Getenv("TILL_DEVICE"), bytes.NewReader(body))
	if err != nil {
		return "", &Error{Code: CodeUnavailable, Message: "This cannot be changed here"}
	}
	request.Header.Set("Authorization", "Bearer "+os.Getenv("TILL_DEVICE_KEY"))
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		log.Printf("till: device %s: %v", arguments[0], err)
		return "", &Error{Code: CodeUnavailable, Message: "That did not work. Try again."}
	}
	defer response.Body.Close()
	var answer struct {
		Out   string `json:"out"`
		Error string `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(&answer); err != nil {
		return "", &Error{Code: CodeUnavailable, Message: "That did not work. Try again."}
	}
	if answer.Error != "" {
		log.Printf("till: device %s: %s", arguments[0], limitText(answer.Error, 300))
		return answer.Out, &Error{Code: CodeUnavailable, Message: tillHelperWords(answer.Error)}
	}
	return answer.Out, nil
}

// windowsPrinters: what the service sees on this computer.
func windowsPrinters(ctx context.Context) []tillPrinter {
	found := []tillPrinter{}
	if text, err := windowsHelper(ctx, nil, "printers"); err == nil {
		_ = json.Unmarshal([]byte(text), &found)
	}
	return found
}

// tillPrintUSB: the bytes a page sends to a USB printer. Windows keeps USB
// printers for itself, so the page cannot reach them as it does on Linux.
func tillPrintUSB(writer http.ResponseWriter, request *http.Request) {
	tillLocal(func(request *http.Request, _ string) (any, error) {
		if !tillOnWindows {
			return nil, &Error{Code: CodeNotFound, Message: "Unknown setting"}
		}
		content, err := io.ReadAll(io.LimitReader(request.Body, tillPrintLimit+1))
		if err != nil || len(content) == 0 || len(content) > tillPrintLimit {
			return nil, uiInvalid("Nothing to print")
		}
		ctx, stop := context.WithTimeout(request.Context(), 40*time.Second)
		defer stop()
		_, err = windowsHelper(ctx, content, "usb-print", request.URL.Query().Get("printer"))
		return map[string]any{"ok": err == nil}, err
	})(writer, request)
}

// tillUSBScript gives the app's pages the USB printers of a Windows till the
// way a browser gives a USB device, so the live app prints as it does elsewhere.
const tillUSBScript = `<script>(()=>{
const usb=navigator.usb;if(!usb)return;
const real={get:usb.getDevices.bind(usb),ask:usb.requestDevice.bind(usb)},known=new Map();
const made=p=>{let d=known.get(p.id);if(d)return d;
 d={vendorId:p.vendor,productId:p.product,serialNumber:p.serial||undefined,productName:p.name,opened:false,configuration:null,
  async open(){this.opened=true;},async close(){this.opened=false;},
  async selectConfiguration(){this.configuration={configurationValue:1,interfaces:[{interfaceNumber:0,claimed:false,alternate:{interfaceClass:7,endpoints:[{direction:'out',type:'bulk',endpointNumber:1,packetSize:64}]}}]};},
  async claimInterface(){},async releaseInterface(){},
  async transferOut(_,data){
   const bytes=ArrayBuffer.isView(data)?data.slice():data;
   const answer=await fetch('/till-local/usb-print?printer='+encodeURIComponent(p.id),{method:'POST',headers:{'X-Till':'1','Content-Type':'application/octet-stream'},body:bytes});
   if(!answer.ok)throw Error((await answer.json().catch(()=>({}))).error||'The USB printer did not answer. Check it is on, has paper and is plugged in.');
   return {status:'ok',bytesWritten:bytes.byteLength};}};
 known.set(p.id,d);return d;};
const printers=async()=>{try{const answer=await fetch('/till-local/printers',{headers:{'X-Till':'1'},cache:'no-store'});
 return (await answer.json()).printers.filter(p=>p.vendor).map(made);}catch{return [];}};
const same=(a,b)=>a.vendorId===b.vendorId&&a.productId===b.productId;
Object.defineProperty(usb,'getDevices',{configurable:true,value:async()=>{const [mine,others]=await Promise.all([printers(),real.get()]);return [...mine,...others.filter(o=>!mine.some(m=>same(m,o)))];}});
Object.defineProperty(usb,'requestDevice',{configurable:true,value:async options=>(await printers())[0]??real.ask(options)});
})()</script>`

// tillScripts goes into every page of the app on a till.
func (server *Server) tillScripts(ctx context.Context) string {
	scripts := server.tillKeyScript(ctx) + tillPictureScript
	if tillOnWindows {
		scripts += tillUSBScript
	}
	return scripts
}

// windowsHelpConnected: the service writes down that someone from help is on.
func windowsHelpConnected() bool {
	content, err := os.ReadFile(filepath.Join(os.Getenv("TILL_STATE"), "help-connected"))
	return err == nil && strings.TrimSpace(string(content)) == "yes"
}

// renameFile: os.Rename, but on Windows a file that somebody just reads (this
// program itself, or the virus scanner) cannot be moved that moment: it waits a little.
func renameFile(from, to string) error {
	err := os.Rename(from, to)
	for try := 0; err != nil && tillOnWindows && try < 40; try++ {
		if _, missing := os.Stat(from); missing != nil {
			return err
		}
		time.Sleep(50 * time.Millisecond)
		err = os.Rename(from, to)
	}
	return err
}

// putProgram puts the new program in the place of this one. Windows does not
// let go of a program that runs, but it may be given another name.
func putProgram(next, path string) error {
	if !tillOnWindows {
		return renameFile(next, path)
	}
	old := path + ".old"
	_ = os.Remove(old)
	if err := renameFile(path, old); err != nil {
		return err
	}
	if err := renameFile(next, path); err != nil {
		_ = renameFile(old, path)
		return err
	}
	return nil
}

// StopProgram ends this program in good order: what is being answered is
// finished first. Set by the program itself; Windows has no signal for it.
var StopProgram func()
