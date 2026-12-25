// Quidtill till window. It shows the app from the till's own server
// (http://127.0.0.1:<port>/<app>_go/), full screen, with nothing else on the
// screen. Printers, drawers and scales on USB, serial or Bluetooth are allowed
// for the app without asking. The settings come from /etc/quidtill/till.env.
'use strict';
const {app, BrowserWindow, session, powerSaveBlocker, screen} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
// The touch screen's keyboard, put into every page of the till window.
const keyboard = fs.readFileSync(path.join(__dirname, 'keyboard.js'), 'utf8');

const env = {};
try {
  for (const line of fs.readFileSync('/etc/quidtill/till.env', 'utf8').split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) env[match[1]] = match[2].replace(/^'(.*)'$/, '$1');
  }
} catch { /* the defaults below */ }
const port = env.PORT || '8090';
const own = 'http://127.0.0.1:' + port;
const appPage = (name) => own + '/' + String(name || env.TILL_APP || 'quidtill').toLowerCase() + '_go/';
const pairPage = own + '/till-pair';

app.commandLine.appendSwitch('kiosk-printing'); // print straight to the printer, no dialog
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-pinch');
app.commandLine.appendSwitch('touch-events', 'enabled');
app.commandLine.appendSwitch('enable-experimental-web-platform-features'); // Web Serial and Web USB on every version
app.disableHardwareAcceleration(); // till screens: steadier, and fast enough
if (!app.requestSingleInstanceLock()) app.quit();

const mine = (url) => { try { return new URL(url).origin === own; } catch { return false; } };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const status = async () => {
  try { return await (await fetch(own + '/api/go/till-sync/status', {signal: AbortSignal.timeout(3000)})).json(); }
  catch { return null; }
};

async function open() {
  powerSaveBlocker.start('prevent-display-sleep');
  const devices = session.defaultSession;
  // The app's own pages may use the till's hardware; nothing else may.
  devices.setPermissionCheckHandler((_contents, _permission, origin) => mine(origin));
  devices.setPermissionRequestHandler((contents, _permission, allow) => allow(mine(contents.getURL())));
  devices.setDevicePermissionHandler((details) => mine(details.origin));
  devices.on('select-serial-port', (event, ports, _contents, choose) => {
    event.preventDefault();
    choose(ports[0]?.portId ?? '');
  });
  devices.on('select-usb-device', (event, details, choose) => {
    event.preventDefault();
    choose(details.deviceList[0]?.deviceId);
  });
  devices.on('select-hid-device', (event, details, choose) => {
    event.preventDefault();
    choose(details.deviceList[0]?.deviceId);
  });

  // The main screen is the one the system calls primary; the customer display goes on another.
  const primary = screen.getPrimaryDisplay();
  const window = new BrowserWindow({
    ...primary.bounds, frame: false, autoHideMenuBar: true, backgroundColor: '#ffffff', show: false,
    webPreferences: {contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, spellcheck: false},
  });
  window.webContents.on('select-bluetooth-device', (event, list, choose) => {
    event.preventDefault();
    if (list.length) choose(list[0].deviceId);
  });
  // A window is put on its screen first and made full screen there afterwards:
  // a window made full screen before it is shown opens on whichever screen the system picks.
  const fill = (win, display) => {
    win.setBounds(display.bounds);
    win.setFullScreen(true);
    win.setKiosk(true);
  };
  window.once('ready-to-show', () => { window.show(); fill(window, primary); });
  // Only the app: a link elsewhere does nothing, and no other windows open.
  window.webContents.on('will-navigate', (event, url) => { if (!mine(url)) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  window.webContents.on('render-process-gone', () => window.reload());
  // Started while the last window was still closing: this must not stop the till from opening.
  window.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  window.webContents.on('dom-ready', () => {
    try { window.webContents.executeJavaScript(keyboard).catch(() => {}); } catch { /* the page went away */ }
  });
  // The cashier's sign-in, as the till window sends it: used to pair the till's own second screen.
  let bearer = '';
  devices.webRequest.onBeforeSendHeaders({urls: [own + '/api/*']}, (details, done) => {
    const auth = details.requestHeaders.Authorization || details.requestHeaders.authorization;
    if (details.webContentsId === window.webContents.id && /^Bearer [A-Za-z0-9_-]+$/.test(auth || '')) bearer = auth;
    done({requestHeaders: details.requestHeaders});
  });

  // The till's server starts at the same time; wait for it. A new till shows
  // its pairing code first, and the app once it is linked and has the shop.
  let now = null;
  while (!(now = await status())) await wait(300);
  if (now.paired === false) {
    await window.loadURL(pairPage).catch(() => {});
    while (!(now = await status()) || !now.paired || !now.ready) await wait(1000);
  }
  // A new till downloads the app after the first copy: wait until its page is there.
  const appReady = async () => {
    try { return (await fetch(appPage(now.app), {method: 'HEAD', signal: AbortSignal.timeout(3000)})).ok; }
    catch { return false; }
  };
  if (!(await appReady())) {
    await window.loadURL(pairPage).catch(() => {});
    while (!(await appReady())) await wait(2000);
  }
  await window.loadURL(appPage(now.app)).catch(() => {});
  // A till with a second screen: the customer display opens there. It shows a
  // code the first time; the app pairs it (PAIRDISPLAY), as any customer screen.
  const displayPage = appPage(now.app) + 'display';
  let customer = null;
  const openCustomer = () => {
    const main = screen.getPrimaryDisplay();
    const other = screen.getAllDisplays().find((display) => display.id !== main.id);
    if (!other || (customer && !customer.isDestroyed())) return;
    customer = new BrowserWindow({
      ...other.bounds, frame: false, autoHideMenuBar: true, backgroundColor: '#ffffff', focusable: false, show: false,
      webPreferences: {contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false},
    });
    customer.webContents.on('will-navigate', (event, url) => { if (!mine(url)) event.preventDefault(); });
    customer.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    customer.webContents.on('render-process-gone', () => customer.reload());
    customer.once('ready-to-show', () => {
      customer.showInactive();
      fill(customer, other);
      window.focus(); // the cashier's screen keeps the keyboard and the touches
    });
    customer.loadURL(displayPage).catch(() => {});
  };
  openCustomer();
  screen.on('display-added', openCustomer);
  screen.on('display-removed', () => { if (customer && !customer.isDestroyed() && screen.getAllDisplays().length < 2) customer.close(); });

  // Internet on or off, as the till's server knows it (offline permissions use it),
  // and a newly switched version of the app, taken when nobody is touching the screen.
  let lastTouch = Date.now(), seen = null;
  window.webContents.on('input-event', () => { lastTouch = Date.now(); });
  // The second screen shows a pairing code the first time: the till pairs it
  // with itself once the cashier has signed in. It stays paired after that.
  let triedCode = '';
  const pairCustomer = async () => {
    if (!customer || customer.isDestroyed() || !bearer || !/\/display$/.test(new URL(customer.webContents.getURL() || own).pathname)) return;
    let code = '';
    try { code = await customer.webContents.executeJavaScript("document.querySelector('.paired-screen-code')?.textContent||''"); } catch { return; }
    if (!/^\d{4}$/.test(code) || code === triedCode) return;
    triedCode = code;
    try {
      const answer = await fetch(own + '/api/go/till-sync/pair-display', {method: 'POST', signal: AbortSignal.timeout(15000),
        headers: {'Content-Type': 'application/json', Authorization: bearer}, body: JSON.stringify({code, app: now.app})});
      if (!answer.ok) {
        console.error('quidtill: the customer screen was not paired:', answer.status, (await answer.text()).slice(0, 300));
        setTimeout(() => { if (triedCode === code) triedCode = ''; }, 30000); // tried again later
      }
    } catch (error) {
      console.error('quidtill: the customer screen was not paired:', error?.message || error);
      triedCode = '';
    }
  };
  for (;;) {
    await wait(3000);
    await pairCustomer();
    now = await status();
    if (!now) continue;
    await window.webContents.executeJavaScript('window.__uneOffline=' + (now.online ? 'false' : 'true')).catch(() => {});
    if (seen !== null && now.switched !== seen && Date.now() - lastTouch > 60_000) {
      seen = now.switched;
      window.reload();
    } else if (seen === null) {
      seen = now.switched;
    }
  }
}

app.whenReady().then(open);
app.on('window-all-closed', () => app.quit()); // systemd opens it again
