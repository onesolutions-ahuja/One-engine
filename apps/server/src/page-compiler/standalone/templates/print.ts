/**
 * print.tsx of a converted app: PRINT renders its template at the width of a receipt roll and
 * prints it on the till's own printer (device job / CloudPRNT, USB, Serial, Bluetooth), and only
 * falls back to the browser's print window when the till has no printer set up. The record of
 * PRINT(template, record) travels to the page, so a receipt prints the invoice it was given.
 */
/** The converted app's own data module (kept out of this repo's import check: it is app code). */
const DATA_MODULE = './data';

export const PRINT_SOURCE = String.raw`
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { savedTill, send } from '${DATA_MODULE}';

/** The pages this app can print, by page API name (a PRINT template names one of them). */
const PAGES: Record<string, () => Promise<{ default: () => ReactElement }>> = {
__PAGES__
};

/** A Named Device of the till (Setup → Named Devices). */
type Printer = {
  Name?: string;
  Connection?: string;
  DeviceId?: string;
  Address?: string;
  IsDefault?: boolean;
  AttachedTill?: string;
  BaudRate?: string | number;
};

/** PRINT(template, record): the record a print page reads, never the till's own address. */
const PRINT_RECORD = '__appPrintRecordId';
const recordIdOf = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const row = value as { Id?: unknown; id?: unknown; recordId?: unknown };
    const id = row.Id ?? row.id ?? row.recordId;
    return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
  }
  return String(value);
};

/** The till's set-up Receipt Printer: the one attached here, else the default, else the only one. */
async function receiptPrinter(): Promise<Printer | undefined> {
  try {
    const filters = [
      { field: 'DeviceType', operator: 'eq', value: 'Receipt Printer' },
      { field: 'Active', operator: 'eq', value: 'true' },
    ];
    const found = (await send(
      'GET',
      '/records/NamedDevice?limit=100&filters=' + encodeURIComponent(JSON.stringify(filters)),
    )) as { records?: Printer[] } | undefined;
    const devices = Array.isArray(found?.records) ? found.records : [];
    const till = savedTill();
    const own = till
      ? devices.filter((device) => (device as { AttachedTill?: unknown }).AttachedTill === till)
      : [];
    if (own.length) return own.find((device) => device.IsDefault === true) ?? own[0];
    return devices.find((device) => device.IsDefault === true) ?? (devices.length === 1 ? devices[0] : undefined);
  } catch {
    return undefined;
  }
}

const CONNECTIONS = ['USB', 'Serial', 'Bluetooth', 'Network'];
/** Most 80 mm printers are 203 dpi and print 576 dots across. */
const DPI = 203;
const MAX_DOTS = 576;
const dotsFor = (cssPixels: number): number =>
  Math.min(MAX_DOTS, Math.ceil((Math.max(8, cssPixels) * DPI) / 96 / 8) * 8);
const baudOf = (device: Printer): number => {
  const value = Number(device.BaudRate);
  return Number.isInteger(value) && value >= 1200 && value <= 921600 ? value : 9600;
};
const hex = (value: number | undefined): string => (value ?? 0).toString(16).padStart(4, '0');

/** The printed page as a bitmap: its boxes, pictures and words, at the printer's dots. */
function paint(doc: Document, width: number): HTMLCanvasElement {
  const view = doc.defaultView;
  const body = doc.body;
  const origin = body.getBoundingClientRect();
  const scale = width / Math.max(1, origin.width);
  const height = Math.max(1, Math.ceil(Math.max(body.scrollHeight, origin.height) * scale));
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  const number = (value: string): number => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const walk = (element: Element): void => {
    if (!view) return;
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return;
    const box = element.getBoundingClientRect();
    const left = (box.left - origin.left) * scale;
    const top = (box.top - origin.top) * scale;
    const wide = box.width * scale;
    const high = box.height * scale;
    const background = style.backgroundColor;
    if (background && background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') {
      ctx.fillStyle = background;
      ctx.fillRect(left, top, wide, high);
    }
    const border = number(style.borderTopWidth);
    if (border > 0 && style.borderTopStyle !== 'none') {
      ctx.strokeStyle = style.borderTopColor || '#000000';
      ctx.lineWidth = Math.max(1, border * scale);
      ctx.strokeRect(
        left + ctx.lineWidth / 2,
        top + ctx.lineWidth / 2,
        Math.max(0, wide - ctx.lineWidth),
        Math.max(0, high - ctx.lineWidth),
      );
    }
    if (element.tagName === 'IMG') {
      const image = element as HTMLImageElement;
      try {
        if (image.complete && image.naturalWidth) ctx.drawImage(image, left, top, wide, high);
      } catch {
        // A picture from somewhere else cannot be read into the receipt.
      }
      return;
    }
    // A print template writes a line of the receipt as an element: its own words print.
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType !== 3) continue;
      const words = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!words) continue;
      const size = Math.max(1, number(style.fontSize) * scale);
      ctx.font = [style.fontStyle, style.fontWeight, size + 'px', style.fontFamily].filter(Boolean).join(' ');
      ctx.fillStyle = style.color || '#111111';
      ctx.textBaseline = 'top';
      const align = style.textAlign;
      const room = Math.max(1, wide);
      if (align === 'center' || align === 'right') {
        ctx.textAlign = align;
        ctx.fillText(words, align === 'center' ? left + wide / 2 : left + wide, top, room);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(words, left + number(style.paddingLeft) * scale, top + number(style.paddingTop) * scale, room);
      }
    }
    for (const child of Array.from(element.children)) walk(child);
  };
  walk(body);
  return canvas;
}

const ESC = 0x1b;
const GS = 0x1d;
/** ESC/POS: the bitmap in bands of rows, then feed and cut. */
function escPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const bytesPerRow = Math.ceil(canvas.width / 8);
  const height = canvas.height;
  const bits = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const at = (y * canvas.width + x) * 4;
      const alpha = (pixels[at + 3] ?? 255) / 255;
      const light =
        (0.299 * (pixels[at] ?? 0) + 0.587 * (pixels[at + 1] ?? 0) + 0.114 * (pixels[at + 2] ?? 0)) * alpha +
        255 * (1 - alpha);
      if (light < 160) bits[y * bytesPerRow + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  const out: number[] = [ESC, 0x40];
  for (let top = 0; top < height; top += 128) {
    const rows = Math.min(128, height - top);
    out.push(GS, 0x76, 0x30, 0x00, bytesPerRow & 255, bytesPerRow >> 8, rows & 255, rows >> 8);
    for (const byte of bits.subarray(top * bytesPerRow, (top + rows) * bytesPerRow)) out.push(byte);
  }
  out.push(0x0a, 0x0a, 0x0a, 0x0a, GS, 0x56, 0x01);
  return new Uint8Array(out);
}

type UsbDevice = {
  vendorId: number;
  productId: number;
  opened?: boolean;
  open(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<unknown>;
  configuration: null | {
    interfaces: Array<{ interfaceNumber: number; alternate: { endpoints: Array<{ direction: string; type: string; endpointNumber: number }> } }>;
  };
};
type SerialPort = {
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: { getWriter(): { write(data: Uint8Array): Promise<void>; releaseLock(): void } };
};
type BtServer = {
  getPrimaryServices(): Promise<Array<{ getCharacteristics(): Promise<BtCharacteristic[]> }>>;
};
type BtDevice = {
  gatt?: {
    connected: boolean;
    connect(): Promise<BtServer>;
    getPrimaryServices(): Promise<Array<{ getCharacteristics(): Promise<BtCharacteristic[]> }>>;
  };
};
type BtCharacteristic = {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithoutResponse?(data: Uint8Array): Promise<void>;
  writeValue(data: Uint8Array): Promise<void>;
};
const usb = () => (navigator as { usb?: { getDevices(): Promise<UsbDevice[]> } }).usb;
const serial = () => (navigator as { serial?: { getPorts(): Promise<SerialPort[]> } }).serial;
const bluetooth = () => (navigator as { bluetooth?: { getDevices?(): Promise<BtDevice[]> } }).bluetooth;

async function sendUsb(address: string, bytes: Uint8Array): Promise<void> {
  const [, vendor, product] = address.split(':');
  const devices = (await usb()?.getDevices()) ?? [];
  const device = devices.find((item) => hex(item.vendorId) === vendor && hex(item.productId) === product);
  if (!device) throw new Error('The printer is not connected to this till: plug it in and open the till again');
  if (!device.opened) await device.open();
  if (!device.configuration) await device.selectConfiguration(1);
  const claimed = device.configuration?.interfaces[0];
  if (!claimed) throw new Error('The printer has no interface this browser can write to');
  await device.claimInterface(claimed.interfaceNumber);
  const out = claimed.alternate.endpoints.find((item) => item.direction === 'out');
  if (!out) throw new Error('The printer has no output endpoint');
  await device.transferOut(out.endpointNumber, bytes);
}

async function sendSerial(address: string, bytes: Uint8Array, baudRate: number): Promise<void> {
  const [, vendor, product, index] = address.split(':');
  const ports = (await serial()?.getPorts()) ?? [];
  const matching = ports.filter(
    (port) => hex(port.getInfo().usbVendorId) === vendor && hex(port.getInfo().usbProductId) === product,
  );
  const port = matching[Number(index) || 0] ?? matching[0];
  if (!port) throw new Error('The printer is not connected to this till: plug it in and open the till again');
  await port.open({ baudRate });
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
    await port.close().catch(() => undefined);
  }
}

async function sendBluetooth(address: string, bytes: Uint8Array): Promise<void> {
  const devices = (await bluetooth()?.getDevices?.()) ?? [];
  const device = devices.find((item) => (item as { id?: string }).id === address) ?? devices[0];
  if (!device?.gatt) throw new Error('The printer is not paired with this till');
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  for (const service of await server.getPrimaryServices()) {
    for (const characteristic of await service.getCharacteristics()) {
      if (!characteristic.properties.write && !characteristic.properties.writeWithoutResponse) continue;
      for (let at = 0; at < bytes.length; at += 100) {
        const chunk = bytes.slice(at, at + 100);
        if (characteristic.properties.writeWithoutResponse && characteristic.writeValueWithoutResponse)
          await characteristic.writeValueWithoutResponse(chunk);
        else await characteristic.writeValue(chunk);
      }
      return;
    }
  }
  throw new Error('The printer has no writable service');
}

const pngOf = (canvas: HTMLCanvasElement): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Unable to capture the receipt'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Unable to encode the receipt'));
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.readAsDataURL(blob);
    }, 'image/png');
  });

/** Print the rendered page on the till's printer. FALSE when there is no printer to print on. */
async function printOnPrinter(doc: Document): Promise<boolean> {
  const device = await receiptPrinter();
  if (!device || !CONNECTIONS.includes(String(device.Connection ?? ''))) return false;
  const body = doc.body;
  const width = Math.max(1, Math.round(body.getBoundingClientRect().width || 400));
  const canvas = paint(doc, dotsFor(Math.min(width, 400)));
  const connection = String(device.Connection);
  try {
    if (connection === 'Network') {
      // A network printer (Star CloudPRNT) collects the receipt as a PNG job.
      await send('POST', '/action-formulas/device-job', {
        key: String(device.DeviceId ?? ''),
        command: 'PRINT',
        image: await pngOf(canvas),
      });
    } else if (connection === 'USB') {
      await sendUsb(String(device.Address ?? ''), escPosRaster(canvas));
    } else if (connection === 'Serial') {
      await sendSerial(String(device.Address ?? ''), escPosRaster(canvas), baudOf(device));
    } else if (connection === 'Bluetooth') {
      await sendBluetooth(String(device.Address ?? ''), escPosRaster(canvas));
    } else return false;
    return true;
  } catch (error) {
    // The printer could not be reached: the receipt is printed in the browser instead of lost.
    console.warn('Receipt printer failed; opening the print window instead', error);
    return false;
  }
}

/** PRINT(template, record): render the print page, print it on the till's printer, else here. */
export async function printPage(template: string, value: unknown): Promise<void> {
  const load = PAGES[template];
  if (!load) throw new Error('This app has no page "' + template + '" to print');
  const record = recordIdOf(value);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  // The page is laid out at the width of a receipt roll, where it is measured and drawn.
  frame.style.cssText =
    'position:fixed;left:-10000px;top:0;width:400px;height:1200px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  const win = frame.contentWindow,
    doc = frame.contentDocument;
  if (!win || !doc) {
    frame.remove();
    throw new Error('Unable to open the print window');
  }
  doc.open();
  doc.write(
    '<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>',
  );
  doc.close();
  doc.title = template.replace(/[_-]+/g, ' ');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  // The page's own code and styles are loaded now, so its CSS can be copied with the rest.
  const Page = (await load()).default;
  for (const sheet of document.querySelectorAll('link[rel="stylesheet"],style'))
    doc.head.appendChild(doc.importNode(sheet, true));
  const style = doc.createElement('style');
  style.textContent =
    '@page{margin:0}body{margin:0}' +
    '@media print{button,input[type="checkbox"],.data-row-actions{display:none!important}}';
  doc.head.appendChild(style);
  // The record the page prints (PRINT's second argument): the page reads it as its recordId.
  (window as { [PRINT_RECORD]?: string })[PRINT_RECORD] = record;
  const root = createRoot(host);
  root.render(
    <MemoryRouter initialEntries={['/print' + (record ? '?recordId=' + encodeURIComponent(record) : '')]}>
      <Page />
    </MemoryRouter>,
  );
  // Its rows come from the server: give them a moment to arrive before printing.
  await new Promise<void>((resolve) => setTimeout(resolve, 900));
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    delete (window as { [PRINT_RECORD]?: string })[PRINT_RECORD];
    try {
      root.unmount();
    } catch {
      // already gone
    }
    frame.remove();
  };
  try {
    if (await printOnPrinter(doc)) {
      setTimeout(remove, 500);
      return;
    }
  } catch (error) {
    console.warn('The receipt could not be printed on the till printer', error);
  }
  win.addEventListener('afterprint', () => setTimeout(remove, 500), { once: true });
  win.focus();
  win.print();
  setTimeout(remove, 60000);
}
`;
