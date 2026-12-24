// The browser's part of printers, cash drawers, the second screen and
// location for the GO web app. Same rules as the published web app
// (ActionDevices.ts, printPaper.ts, screenFormula.ts). Copied as it is
// into every generated web app; nothing about one app is written here.
(function () {
  'use strict';
  const fail = (message) => { throw new Error(message); };
  const hex = (value) => (value || 0).toString(16).padStart(4, '0');
  const bytesOf = (base64) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

  const within = (work, ms, message) => {
    let timer;
    return Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    })]).finally(() => clearTimeout(timer));
  };
  // One job at a time per device: two prints at once collide on the port.
  const queues = new Map();
  const oneAtATime = (address, job) => {
    const next = (queues.get(address) || Promise.resolve()).catch(() => undefined).then(job);
    queues.set(address, next);
    const done = () => { if (queues.get(address) === next) queues.delete(address); };
    next.then(done, done);
    return next;
  };

  async function sendUsb(address, bytes) {
    if (!navigator.usb) fail('This browser cannot reach USB devices. Use Chrome or Edge.');
    const [, vendor, product] = address.split(':');
    const device = (await navigator.usb.getDevices())
      .find((item) => hex(item.vendorId) === vendor && hex(item.productId) === product);
    if (!device) fail('Printer not allowed in this browser. Open Setup → Named Devices → Find device once on this till.');
    if (!device.opened) await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const isOut = (end) => end.direction === 'out' && end.type === 'bulk';
    const part = device.configuration.interfaces.find((item) => item.alternate.endpoints.some(isOut));
    if (!part) fail('This USB device has no printer output');
    await device.claimInterface(part.interfaceNumber).catch((error) => {
      if (error && error.name === 'InvalidStateError') return;
      fail('The USB printer is in use by another program (or its Windows driver). Close it, or use the printer as Serial/Network.');
    });
    const end = part.alternate.endpoints.find(isOut);
    for (let at = 0; at < bytes.length; at += 16384) {
      await within(device.transferOut(end.endpointNumber, bytes.subarray(at, at + 16384)), 15000,
        'The USB printer did not answer. Check it is on, has paper and is plugged in.');
    }
  }

  async function sendSerial(address, bytes, baud) {
    if (!navigator.serial) fail('This browser cannot reach serial devices. Use Chrome or Edge.');
    const [, vendor, product, index] = address.split(':');
    const matches = (await navigator.serial.getPorts()).filter((item) => {
      const info = item.getInfo();
      return hex(info.usbVendorId) === vendor && hex(info.usbProductId) === product;
    });
    const port = matches[Number(index) || 0] || matches[0];
    if (!port) fail('Device not allowed in this browser. Open Setup → Named Devices → Find device once on this till.');
    await port.open({ baudRate: baud }).catch((error) => {
      if (error && error.name === 'InvalidStateError') return;
      fail('The serial port could not be opened (in use by another program, or unplugged).');
    });
    const writer = port.writable.getWriter();
    try {
      await within(writer.write(bytes), 15000,
        'The serial printer did not answer. Check it is on and the speed (baud rate) is right.');
    } finally {
      writer.releaseLock();
      await port.close().catch(() => undefined);
    }
  }

  async function sendBluetooth(address, bytes) {
    const bluetooth = navigator.bluetooth;
    if (!bluetooth || !bluetooth.getDevices) {
      fail('This browser cannot reconnect Bluetooth devices. Use Chrome or Edge.');
    }
    const id = address.replace(/^bluetooth:/, '');
    const device = (await bluetooth.getDevices()).find((item) => item.id === id);
    if (!device || !device.gatt) {
      fail('Bluetooth device not allowed in this browser. Find it again in Setup → Named Devices.');
    }
    const server = await device.gatt.connect();
    for (const service of await server.getPrimaryServices()) {
      for (const point of await service.getCharacteristics()) {
        const quick = point.properties.writeWithoutResponse && point.writeValueWithoutResponse;
        if (!quick && !point.properties.write) continue;
        for (let at = 0; at < bytes.length; at += 100) {
          const piece = bytes.slice(at, at + 100);
          if (quick) await point.writeValueWithoutResponse(piece);
          else await point.writeValue(piece);
        }
        return;
      }
    }
    fail('No writable printer service found on this Bluetooth device');
  }

  // {connection, address, baud, name, bytes}
  async function send(job) {
    const bytes = bytesOf(job.bytes);
    const how = { USB: sendUsb, Serial: sendSerial, Bluetooth: sendBluetooth }[job.connection];
    if (!how) fail(`${job.name || 'Printer'} is a ${job.connection} device; DEVICE works with USB, Serial, Bluetooth or Network devices`);
    await oneAtATime(job.address, () => how(job.address, bytes, job.baud || 9600));
    return {};
  }

  // The browser's own print window, at the designed size.
  // {width, height, pictures: [{png, height}]}
  async function print(job) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
    document.body.appendChild(frame);
    const view = frame.contentWindow;
    const paper = frame.contentDocument;
    if (!view || !paper) { frame.remove(); fail('Unable to open the print window'); }
    paper.open();
    paper.write('<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>');
    paper.close();
    paper.title = document.title;
    const style = paper.createElement('style');
    style.textContent = `@page{size:${job.width}px ${job.height}px;margin:0}
html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{width:${job.width}px}
img{display:block;width:${job.width}px}`;
    paper.head.appendChild(style);
    for (const picture of job.pictures) {
      const image = paper.createElement('img');
      image.style.height = `${picture.height}px`;
      image.src = `data:image/png;base64,${picture.png}`;
      paper.body.appendChild(image);
    }
    await Promise.all([...paper.images].map((image) => (image.complete ? undefined
      : new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; setTimeout(resolve, 4000); }))));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    let gone = false;
    const remove = () => { if (!gone) { gone = true; frame.remove(); } };
    view.addEventListener('afterprint', () => setTimeout(remove, 500), { once: true });
    setTimeout(remove, 60000);
    // The page goes on while the print window is open.
    setTimeout(() => { view.focus(); view.print(); }, 0);
    return {};
  }

  // ---- windows ----
  const address = (page, tab, mirror) => {
    const url = new URL(document.baseURI);
    url.search = '';
    url.hash = '';
    url.searchParams.set('page', page);
    if (tab) url.searchParams.set('tab', tab);
    if (mirror) url.searchParams.set('mirror', mirror);
    return url.href;
  };
  async function otherMonitor() {
    try {
      const details = window.getScreenDetails && await window.getScreenDetails();
      const other = details && details.screens.find((screen) => screen !== details.currentScreen);
      if (other) {
        return `popup=yes,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
      }
    } catch { /* not allowed: a normal window the person drags across */ }
    return 'popup=yes';
  }
  let second = null;
  async function openSecond({ page, tab, mirror }) {
    const href = address(page, tab, mirror);
    const place = await otherMonitor();
    if (second && !second.closed) { second.location.href = href; second.focus(); return { open: true }; }
    second = window.open(href, 'une-second-screen', place);
    if (!second) fail('The browser blocked the second screen. Allow pop-ups for this site.');
    return { open: true };
  }
  function closeSecond() {
    if (second && !second.closed) second.close();
    else { try { const found = window.open('', 'une-second-screen'); if (found) found.close(); } catch { /* blocked */ } }
    second = null;
    return {};
  }
  const openWindow = ({ page, tab }) => { window.open(address(page, tab), '_blank', 'noopener'); return {}; };

  // "Open on this computer's second screen", kept on this device.
  const AUTO = 'md.screen.autoOpen';
  const autoPages = () => {
    try { return JSON.parse(localStorage.getItem(AUTO) || '{}') || {}; } catch { return {}; }
  };
  const autoOpenGet = ({ app }) => ({ page: String(autoPages()[app] || '') });
  function autoOpenSet({ app, page }) {
    const pages = autoPages();
    if (page) pages[app] = page; else delete pages[app];
    try { localStorage.setItem(AUTO, JSON.stringify(pages)); } catch { /* private window */ }
    return {};
  }
  async function autoOpen({ app, mirror }) {
    const page = String(autoPages()[app] || '');
    if (!page) return { open: false };
    const place = await otherMonitor();
    // A till that reloads must not reload its display.
    const found = window.open('', 'une-second-screen', place);
    if (found) {
      let blank = true;
      try { blank = found.location.href === 'about:blank'; } catch { blank = false; }
      if (blank) found.location.href = address(page, '', mirror);
      second = found;
      return { open: true };
    }
    if (document.getElementById('une-open-display')) return { open: false };
    const button = document.createElement('button');
    button.id = 'une-open-display';
    button.type = 'button';
    button.textContent = 'Open customer display';
    button.title = 'Allow pop-ups for this site to open it automatically';
    button.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;padding:10px 14px;border:0;'
      + 'border-radius:10px;background:#007aff;color:#fff;font:600 14px -apple-system,Segoe UI,sans-serif;'
      + 'box-shadow:0 4px 16px rgba(0,0,0,.18);cursor:pointer';
    button.addEventListener('click', () => { void openSecond({ page, mirror }); button.remove(); });
    document.body.appendChild(button);
    return { open: false };
  }

  // What the till tells its second screen, without going over the network.
  const line = typeof BroadcastChannel === 'function' ? new BroadcastChannel('une-go-screens') : null;
  const heard = [];
  let waiting = null;
  if (line) {
    line.onmessage = (event) => {
      if (waiting) { const give = waiting; waiting = null; give(event.data); } else if (heard.length < 200) heard.push(event.data);
    };
  }
  const tell = (message) => { if (line) line.postMessage(message); return {}; };
  const hear = () => (heard.length ? heard.shift() : new Promise((resolve) => { waiting = resolve; }));

  const location = () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser cannot give a location')); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ Latitude: coords.latitude, Longitude: coords.longitude, Accuracy: coords.accuracy }),
      (error) => reject(new Error(error.code === 1 ? 'Location is not allowed in this browser'
        : 'The location could not be read')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  // A finished file into the browser's downloads: {fileName, contentType, base64}
  const save = ({ fileName, contentType, base64 }) => {
    const bytes = Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return {};
  };

  const calls = {
    save, send, print, openSecond, closeSecond, openWindow, autoOpen, autoOpenGet, autoOpenSet, tell, hear, location,
    host: () => ({ host: window.location.host }),
    remember: ({ name, value }) => {
      try {
        if (value !== undefined) localStorage.setItem(name, value);
        return { value: localStorage.getItem(name) || '' };
      } catch { return { value: '' }; }
    },
  };
  // Text in, text out: {ok: ...} or {error: "words for the person"}.
  window.goDevice = {
    call: async (name, input) => {
      try {
        return JSON.stringify({ ok: await calls[name](JSON.parse(input)) });
      } catch (error) {
        return JSON.stringify({ error: (error && error.message) || 'The device did not answer' });
      }
    },
  };
}());
