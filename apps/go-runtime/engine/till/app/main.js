// Quidtill till window, on Linux and on Windows. It shows the app from the till's own server
// (http://127.0.0.1:<port>/<app>_go/), full screen, with nothing else on the
// screen. Printers, drawers and scales on USB, serial or Bluetooth are allowed
// for the app without asking. The settings come from /etc/quidtill/till.env.
'use strict';
const {app, BrowserWindow, Menu, session, powerSaveBlocker, screen} = require('electron');
const crypto = require('node:crypto');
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
const port = env.PORT || process.env.QUIDTILL_PORT || '8090';
const own = 'http://127.0.0.1:' + port;
const appPage = (name) => own + '/' + String(name || env.TILL_APP || 'quidtill').toLowerCase() + '_go/';
const pairPage = own + '/till-pair';
const settingsPage = own + '/till-device';
// The normal PC app (Windows): on a computer that is used for other things too. It opens full
// screen like a till, but F11 (or Device settings) makes it a window, and it can be closed.
// Everything below that takes the screen over for good is for a till only.
const leavePage = own + '/till-leave';
const windowPage = own + '/till-window';
const asApp = process.platform === 'win32' && process.env.QUIDTILL_LEAVE === '1';
// Which till window this is. The till's program brings its own window files:
// after an update the files here change, and the window opens again when it is quiet.
const stamp = () => {
  const hash = crypto.createHash('sha256');
  try { for (const name of ['main.js', 'keyboard.js', 'package.json']) hash.update(fs.readFileSync(path.join(__dirname, name))); }
  catch { return ''; }
  return hash.digest('hex');
};
const started = stamp();
// Device settings (Wi-Fi, printer, updates...) open with the app's own gear button. Nothing of ours
// is on the screen, except while someone is connected from afar: then it says so in the middle of
// the top edge. An app without a gear is never stuck: holding that same place for two seconds opens
// them too (Linux itself is closed to the shop).
const handle = `(() => {
  if (window.__tillRemote) return;
  const tab = document.createElement('button');
  tab.type = 'button'; tab.setAttribute('data-till-handle', '');
  const open = () => window.open('/till-device');
  const draw = (seen) => {
    tab.textContent = seen ? 'Remote help is connected' : '';
    tab.setAttribute('aria-label', seen ? 'Remote help is connected. Device settings' : 'Device settings');
    tab.tabIndex = seen ? 0 : -1;
    tab.style.cssText = 'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483646;margin:0;border:0;border-radius:0 0 10px 10px;' +
      'touch-action:manipulation;' + (seen ? 'cursor:pointer;padding:4px 18px;background:#b45309;color:#fff;font:600 14px system-ui,sans-serif' :
      'cursor:default;padding:0;width:120px;height:10px;background:transparent;outline:none');
  };
  let last = false, held = 0; draw(false);
  tab.addEventListener('click', () => { if (last) open(); });
  tab.addEventListener('contextmenu', (event) => event.preventDefault());
  tab.addEventListener('pointerdown', () => { clearTimeout(held); held = setTimeout(open, 2000); });
  for (const name of ['pointerup', 'pointerleave', 'pointercancel']) tab.addEventListener(name, () => clearTimeout(held));
  window.__tillRemote = (seen) => { if (seen !== last) { last = seen; draw(seen); } if (!tab.isConnected && document.body) document.body.appendChild(tab); };
  window.__tillRemote(false);
})()`;

if (!asApp) app.commandLine.appendSwitch('kiosk-printing'); // print straight to the printer, no dialog
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-pinch');
app.commandLine.appendSwitch('touch-events', 'enabled');
app.commandLine.appendSwitch('enable-experimental-web-platform-features'); // Web Serial and Web USB on every version
// The graphics chip draws the screen: without it the processor paints every picture, and a tap
// shows several times later. A computer whose chip fails goes back to that by itself, for good.
const noChip = path.join(app.getPath('userData'), 'no-graphics-chip');
if (fs.existsSync(noChip)) app.disableHardwareAcceleration();
else app.commandLine.appendSwitch('ignore-gpu-blocklist');
let chipFailed = 0;
app.on('child-process-gone', (_event, gone) => {
  if (gone.type !== 'GPU' || gone.reason === 'clean-exit' || gone.reason === 'killed') return;
  console.error('quidtill: the graphics chip stopped:', gone.reason, gone.exitCode);
  if (++chipFailed < 2 || fs.existsSync(noChip)) return;
  try { fs.writeFileSync(noChip, new Date().toISOString() + ' ' + gone.reason + '\n'); } catch { return; }
  app.quit(); // the session opens it again, without the chip
});
if (!app.requestSingleInstanceLock()) app.quit();
// Alt+F4 closes nothing: only the till itself ends the till window.
let ending = false;
app.on('before-quit', () => { ending = true; });
const stays = (win) => win.on('close', (event) => { if (!ending && process.platform === 'win32') event.preventDefault(); });
const leave = () => { ending = true; app.exit(7); }; // closed by the person: it is not opened again

const mine = (url) => { try { return new URL(url).origin === own; } catch { return false; } };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const status = async () => {
  try { return await (await fetch(own + '/api/go/till-sync/status', {signal: AbortSignal.timeout(3000)})).json(); }
  catch { return null; }
};

// A window of this size, or as large as the screen lets it be.
const appWindow = (wide, high) => {
  const {workArea} = screen.getPrimaryDisplay();
  return {width: Math.min(wide, workArea.width), height: Math.min(high, workArea.height), center: true, title: 'Quidtill'};
};

async function open() {
  if (!asApp) powerSaveBlocker.start('prevent-display-sleep');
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
    ...(asApp ? appWindow(1280, 860) : {...primary.bounds, frame: false, autoHideMenuBar: true}), backgroundColor: '#ffffff', show: false,
    webPreferences: {contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, spellcheck: false},
  });
  if (asApp) window.on('close', () => { if (!ending) leave(); });
  else stays(window);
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
  window.once('ready-to-show', () => {
    if (asApp) window.maximize(); // what F11 goes back to
    window.show();
    if (asApp) window.setFullScreen(true); else fill(window, primary);
  });
  if (asApp) {
    // The menu is there in a window only: full screen is all app.
    const menu = (shown) => { window.setAutoHideMenuBar(!shown); window.setMenuBarVisibility(shown); };
    window.on('enter-full-screen', () => menu(false));
    window.on('leave-full-screen', () => menu(true));
    menu(false);
    app.on('second-instance', () => { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }); // its icon again
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {label: 'Quidtill', submenu: [
        {label: 'Device settings', click: () => openSettings()},
        {label: 'Customer screen', click: () => openCustomer?.()},
        {type: 'separator'}, {label: 'Close', click: leave}]},
      {label: 'Edit', submenu: [{role: 'undo'}, {role: 'redo'}, {type: 'separator'}, {role: 'cut'}, {role: 'copy'}, {role: 'paste'}, {role: 'selectAll'}]},
      {label: 'View', submenu: [{label: 'Open the page again', accelerator: 'F5', click: () => window.webContents.reload()}, {role: 'togglefullscreen'}]}]));
  }
  // Only the app: a link elsewhere does nothing, and no other windows open.
  window.webContents.on('will-navigate', (event, url) => { if (!mine(url)) event.preventDefault(); });
  window.webContents.setWindowOpenHandler(({url}) => { if (url === settingsPage) openSettings(); return {action: 'deny'}; });
  let openCustomer = null; // once the app itself is there
  // The app's first page again, which asks for the PIN: never straight back into an open screen.
  let home = own;
  window.webContents.on('render-process-gone', () => { window.loadURL(home).catch(() => {}); });
  // Device settings: over the till, which stays as it is (an open sale too).
  let settings = null;
  const openSettings = () => {
    if (settings && !settings.isDestroyed()) { settings.focus(); return; }
    const display = screen.getPrimaryDisplay();
    settings = new BrowserWindow({
      ...(asApp ? {...appWindow(1000, 740), parent: window} : {...display.bounds, frame: false}), autoHideMenuBar: true, backgroundColor: '#f3f4f6', show: false,
      webPreferences: {contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, spellcheck: false},
    });
    settings.webContents.on('will-navigate', (event, url) => { if (url !== settingsPage) event.preventDefault(); });
    settings.webContents.setWindowOpenHandler(({url}) => {
      if (url === leavePage && asApp) leave();
      if (url === windowPage && asApp) { window.setFullScreen(!window.isFullScreen()); settings.close(); }
      return {action: 'deny'};
    });
    settings.webContents.on('render-process-gone', () => settings.destroy());
    settings.webContents.on('did-fail-load', () => settings.destroy()); // never a blank screen over the till
    if (!asApp) settings.webContents.on('dom-ready', () => { settings.webContents.executeJavaScript(keyboard).catch(() => {}); });
    settings.once('ready-to-show', () => { settings.show(); if (!asApp) fill(settings, display); settings.focus(); });
    settings.once('closed', () => { settings = null; if (!window.isDestroyed()) window.focus(); });
    settings.loadURL(settingsPage).catch(() => {});
  };
  // Started while the last window was still closing: this must not stop the till from opening.
  window.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  window.webContents.on('dom-ready', () => {
    try {
      if (!asApp) window.webContents.executeJavaScript(keyboard).catch(() => {}); // a PC has a keyboard
      if (window.webContents.getURL() !== pairPage) window.webContents.executeJavaScript(handle).catch(() => {});
    } catch { /* the page went away */ }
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
  home = appPage(now.app);
  await window.loadURL(home).catch(() => {});
  // A till with a second screen: the customer display opens there. It shows a
  // code the first time; the app pairs it (PAIRDISPLAY), as any customer screen.
  const displayPage = appPage(now.app) + 'display';
  let customer = null;
  openCustomer = () => {
    if (asApp && customer && !customer.isDestroyed()) { customer.focus(); return; }
    const main = screen.getPrimaryDisplay();
    const other = asApp ? main : screen.getAllDisplays().find((display) => display.id !== main.id);
    if (!other || (customer && !customer.isDestroyed())) return;
    customer = new BrowserWindow({
      ...(asApp ? appWindow(900, 640) : {...other.bounds, frame: false, focusable: false}), autoHideMenuBar: true, backgroundColor: '#ffffff', show: false,
      webPreferences: {contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false},
    });
    customer.webContents.on('will-navigate', (event, url) => { if (!mine(url)) event.preventDefault(); });
    customer.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    customer.webContents.on('render-process-gone', () => customer.reload());
    customer.once('ready-to-show', () => {
      if (asApp) { customer.show(); return; }
      customer.showInactive();
      fill(customer, other);
      window.focus(); // the cashier's screen keeps the keyboard and the touches
    });
    customer.loadURL(displayPage).catch(() => {});
  };
  // A PC's second screen is the person's own: there it opens only from the menu.
  if (!asApp) { openCustomer(); screen.on('display-added', openCustomer); }
  if (!asApp) screen.on('display-removed', () => { if (customer && !customer.isDestroyed() && screen.getAllDisplays().length < 2) customer.close(); });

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
    if (!now || now.restarting) continue;
    await window.webContents.executeJavaScript('window.__uneOffline=' + (now.online ? 'false' : 'true') +
      ';window.__tillRemote?.(' + (now.remote === true) + ')').catch(() => {});
    // The till's program was updated and brought another window: open again as that one.
    if (now.window && started && now.window !== started && now.window === stamp() && !settings && Date.now() - lastTouch > 60_000) {
      app.quit(); // the session opens it again
      return;
    }
    // Another version runs now: show it when nobody is touching the screen; at once when
    // the page could not open (its server was just starting).
    const runs = now.stamp ?? now.switched;
    if (seen === null) seen = runs;
    else if (runs !== seen) {
      const stuck = await window.webContents.executeJavaScript("location.pathname.endsWith('/login')").catch(() => true);
      // By itself, on the page and the sale it is on: once nobody has touched it for a moment
      // and no popup (a payment, a question) is open.
      const free = Date.now() - lastTouch > 5_000 &&
        !(await window.webContents.executeJavaScript("!!document.querySelector('dialog[open]')").catch(() => false));
      if (stuck || free) {
        seen = runs;
        if (stuck) await window.loadURL(appPage(now.app)).catch(() => {});
        else window.webContents.reload();
        if (customer && !customer.isDestroyed()) customer.loadURL(displayPage).catch(() => {});
      }
    }
  }
}

app.whenReady().then(open);
app.on('window-all-closed', () => app.quit()); // systemd opens it again
