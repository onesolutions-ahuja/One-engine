/** DEVICE(Device, Command, Text): send a command to a Named Device (its Id or name: the one
 * chosen in the app settings, never a hidden default).
 * Runs in the browser. USB, Serial and Bluetooth use the browser's device APIs (Chrome/Edge,
 * permission given once in Setup → Named Devices). Network printers use Star CloudPRNT: the job
 * is queued on our server and the printer collects it. Commands: Print, Open (cash drawer), Cut.
 * DEVICE("This device", "Settings") opens the settings of the till app the page runs in. */
type Request=<T>(path:string,init?:{method:string;body?:string})=>Promise<T>;
export type Device={Name?:string;DeviceType?:string;Connection?:string;DeviceId?:string;Address?:string;IsDefault?:boolean;Active?:boolean;BaudRate?:string|number};
/** Common serial (COM) printer speeds. 9600 when not set (the old default). */
export const SERIAL_BAUD_RATES=['9600','19200','38400','57600','115200'] as const;
export function baudRate(device:Pick<Device,'BaudRate'>):number{
 const value=Number(device.BaudRate);
 return Number.isInteger(value)&&value>=1200&&value<=921600?value:9600;
}
/** Pick the allowed serial port saved as serial:<vendor>:<product>[:<n>]. Built-in COM ports
 * have no USB ids (0000:0000), so n tells several of them apart. */
export function pickSerialPort<T extends {getInfo():{usbVendorId?:number;usbProductId?:number}}>(ports:readonly T[],address:string):T|undefined{
 const [,vendor,product,index]=address.split(':');
 const matches=ports.filter(item=>hex(item.getInfo().usbVendorId)===vendor&&hex(item.getInfo().usbProductId)===product);
 return matches[Number(index)||0]??matches[0];
}
const ESC=0x1b,GS=0x1d;
const COMMANDS=['PRINT','OPEN','CUT'];

/** ESC/POS bytes. Text uses code page 437 (the common receipt printer default; £ is 0x9C). */
export function escPos(command:string,text=''):Uint8Array{
 const upper=command.toUpperCase();
 const out:number[]=[ESC,0x40];
 if(upper==='OPEN')out.push(ESC,0x70,0x00,0x19,0xfa);
 if(upper==='PRINT'){
  for(const char of text.replace(/\r\n?/g,'\n')){
   const code=char.codePointAt(0)!;
   out.push(char==='£'?0x9c:char==='€'?0xd5:code<128?code:0x3f);
  }
  out.push(0x0a,0x0a,0x0a,0x0a);
 }
 if(upper==='PRINT'||upper==='CUT')out.push(GS,0x56,0x01);
 return new Uint8Array(out);
}

/** Most 80 mm receipt printers are 203 dpi and print 72 mm: 576 dots across. */
export const PRINTER_DPI=203;
export const MAX_RECEIPT_DOTS=576;
/** Printer dots for a width designed in CSS pixels (96 per inch), printed at the designed size. */
export function designedWidthToDots(cssPixels:number):number{
 const dots=Math.round(Math.max(8,cssPixels)*PRINTER_DPI/96);
 return Math.min(MAX_RECEIPT_DOTS,Math.ceil(dots/8)*8);
}
/** Black-and-white printer bits (1 = black) from RGBA pixels; dark pixels print. */
export function rasterBits(rgba:ArrayLike<number>,width:number,height:number,threshold=160):Uint8Array{
 const bytesPerRow=Math.ceil(width/8);
 const bits=new Uint8Array(bytesPerRow*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=(y*width+x)*4,alpha=rgba[i+3]/255;
  // Transparent pixels are paper (white).
  const light=(0.299*rgba[i]+0.587*rgba[i+1]+0.114*rgba[i+2])*alpha+255*(1-alpha);
  if(light<threshold)bits[y*bytesPerRow+(x>>3)]|=0x80>>(x&7);
 }
 return bits;
}
/** ESC/POS raster image (GS v 0) in bands of rows, so small printer buffers keep up; then feed and cut. */
export function escPosRaster(bits:Uint8Array,bytesPerRow:number,height:number,band=128):Uint8Array{
 if(bytesPerRow<1||height<1||bits.length<bytesPerRow*height)throw Error('Invalid receipt image');
 const out:number[]=[ESC,0x40];
 for(let top=0;top<height;top+=band){
  const rows=Math.min(band,height-top);
  out.push(GS,0x76,0x30,0x00,bytesPerRow&255,bytesPerRow>>8,rows&255,rows>>8);
  const slice=bits.subarray(top*bytesPerRow,(top+rows)*bytesPerRow);
  for(const byte of slice)out.push(byte);
 }
 out.push(0x0a,0x0a,0x0a,0x0a,GS,0x56,0x01);
 return new Uint8Array(out);
}

const recordId=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** A lookup field may arrive as the whole record: its Id is meant. */
const deviceRef=(value:unknown):string=>value&&typeof value==='object'?String((value as {Id?:unknown}).Id??'').trim()
 :value===null||value===undefined?'':String(value).trim();
// Devices change rarely: one read per device per 30 s, not one per print (a till prints a lot).
const deviceCache=new Map<string,{at:number;device:Promise<Device|undefined>}>();
export function clearDeviceCache(){deviceCache.clear();}
/** The active Named Device with this Id or name. */
export async function findNamedDevice(request:Request,chosen:unknown):Promise<Device>{
 const ref=deviceRef(chosen);
 if(!ref)throw Error('No device chosen. Pick one in the app settings.');
 const now=Date.now();
 let held=deviceCache.get(ref);
 if(!held||now-held.at>30_000){
  const filters=[{field:recordId.test(ref)?'Id':'Name',operator:'eq',value:ref},{field:'Active',operator:'eq',value:'true'}];
  const device=request<{records?:Device[]}>('/records/NamedDevice?limit=2&filters='+encodeURIComponent(JSON.stringify(filters)))
   .then(result=>{
    const found=result.records??[];
    if(found.length>1)throw Error('Several Named Devices are called '+ref+'. Give each its own name.');
    return found[0];
   });
  held={at:now,device};
  deviceCache.set(ref,held);
  device.then(found=>{if(!found)deviceCache.delete(ref);},()=>deviceCache.delete(ref));
 }
 const device=await held.device;
 if(!device)throw Error((recordId.test(ref)?'The chosen device':'Named Device '+ref)+' was not found or is not active. Check Setup → Named Devices.');
 return device;
}

type UsbDevice={vendorId:number;productId:number;serialNumber?:string;opened:boolean;configuration:null|{interfaces:Array<{interfaceNumber:number;alternate:{endpoints:Array<{direction:string;type:string;endpointNumber:number}>}}>};
 open():Promise<void>;selectConfiguration(n:number):Promise<void>;claimInterface(n:number):Promise<void>;transferOut(e:number,d:Uint8Array):Promise<unknown>};
type SerialPort={getInfo():{usbVendorId?:number;usbProductId?:number};open(o:{baudRate:number}):Promise<void>;close():Promise<void>;
 writable:{getWriter():{write(d:Uint8Array):Promise<void>;releaseLock():void}}};
type BtCharacteristic={properties:{write:boolean;writeWithoutResponse:boolean};writeValueWithoutResponse?(d:Uint8Array):Promise<void>;writeValue(d:Uint8Array):Promise<void>};
type BtDevice={id:string;gatt?:{connected:boolean;connect():Promise<{getPrimaryServices():Promise<Array<{getCharacteristics():Promise<BtCharacteristic[]>}>>}>}};
const nav=()=>(globalThis as {navigator?:{usb?:{getDevices():Promise<UsbDevice[]>};serial?:{getPorts():Promise<SerialPort[]>};bluetooth?:{getDevices?():Promise<BtDevice[]>}}}).navigator;
const hex=(value:number|undefined)=>(value??0).toString(16).padStart(4,'0');

function withTimeout<T>(work:Promise<T>,ms:number,message:string):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 return Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms);})])
  .finally(()=>clearTimeout(timer));
}
/** One job at a time per device: two prints at once used to collide on the same port. */
const deviceQueues=new Map<string,Promise<unknown>>();
function oneAtATime<T>(address:string,job:()=>Promise<T>):Promise<T>{
 const before=deviceQueues.get(address)??Promise.resolve();
 const next=before.catch(()=>undefined).then(job);
 deviceQueues.set(address,next);
 void next.catch(()=>undefined).finally(()=>{if(deviceQueues.get(address)===next)deviceQueues.delete(address);});
 return next;
}
async function sendUsb(address:string,bytes:Uint8Array){return oneAtATime(address,()=>sendUsbNow(address,bytes));}
async function sendUsbNow(address:string,bytes:Uint8Array){
 const usb=nav()?.usb;
 if(!usb)throw Error('This browser cannot reach USB devices. Use Chrome or Edge.');
 const [,vendor,product]=address.split(':');
 const device=(await usb.getDevices()).find(item=>hex(item.vendorId)===vendor&&hex(item.productId)===product);
 if(!device)throw Error('Printer not allowed in this browser. Open Setup → Named Devices → Find device once on this till.');
 if(!device.opened)await device.open();
 if(!device.configuration)await device.selectConfiguration(1);
 const iface=device.configuration!.interfaces.find(item=>item.alternate.endpoints.some(e=>e.direction==='out'&&e.type==='bulk'));
 if(!iface)throw Error('This USB device has no printer output');
 // Already claimed by this page: fine. Claimed by another program (or the OS printer driver): say so.
 await device.claimInterface(iface.interfaceNumber).catch((error:unknown)=>{
  if((error as {name?:string})?.name==='InvalidStateError')return;
  throw Error('The USB printer is in use by another program (or its Windows driver). Close it, or use the printer as Serial/Network.');
 });
 const endpoint=iface.alternate.endpoints.find(e=>e.direction==='out'&&e.type==='bulk')!;
 // Receipt images are large: send them in pieces the printer's USB buffer accepts.
 for(let i=0;i<bytes.length;i+=16384)
  await withTimeout(device.transferOut(endpoint.endpointNumber,bytes.subarray(i,i+16384)),15000,
   'The USB printer did not answer. Check it is on, has paper and is plugged in.');
}
async function sendSerial(address:string,bytes:Uint8Array,baud=9600){return oneAtATime(address,()=>sendSerialNow(address,bytes,baud));}
async function sendSerialNow(address:string,bytes:Uint8Array,baud=9600){
 const serial=nav()?.serial;
 if(!serial)throw Error('This browser cannot reach serial devices. Use Chrome or Edge.');
 const port=pickSerialPort(await serial.getPorts(),address);
 if(!port)throw Error('Device not allowed in this browser. Open Setup → Named Devices → Find device once on this till.');
 // Already open (InvalidStateError) is fine; anything else is a real failure.
 await port.open({baudRate:baud}).catch((error:unknown)=>{
  if((error as {name?:string})?.name==='InvalidStateError')return;
  throw Error('The serial port could not be opened (in use by another program, or unplugged).');
 });
 const writer=port.writable.getWriter();
 try{await withTimeout(writer.write(bytes),15000,'The serial printer did not answer. Check it is on and the speed (baud rate) is right.');}
 finally{writer.releaseLock();await port.close().catch(()=>undefined);}
}
async function sendBluetooth(address:string,bytes:Uint8Array){
 const bt=nav()?.bluetooth;
 if(!bt?.getDevices)throw Error('This browser cannot reconnect Bluetooth devices. Use Chrome or Edge.');
 const id=address.replace(/^bluetooth:/,'');
 const device=(await bt.getDevices()).find(item=>item.id===id);
 if(!device?.gatt)throw Error('Bluetooth device not allowed in this browser. Find it again in Setup → Named Devices.');
 const server=await device.gatt.connect();
 for(const service of await server.getPrimaryServices()){
  for(const characteristic of await service.getCharacteristics()){
   if(!characteristic.properties.write&&!characteristic.properties.writeWithoutResponse)continue;
   for(let i=0;i<bytes.length;i+=100){
    const chunk=bytes.slice(i,i+100);
    if(characteristic.properties.writeWithoutResponse&&characteristic.writeValueWithoutResponse)
     await characteristic.writeValueWithoutResponse(chunk);
    else await characteristic.writeValue(chunk);
   }
   return;
  }
 }
 throw Error('No writable printer service found on this Bluetooth device');
}

/** Wi-Fi, printers, updates...: each till app (Windows, Linux) has its own window for them and opens
 * it at this address, so a page never needs to know the system. A browser has none. */
function openDeviceSettings(){
 const page=globalThis as unknown as {__tillRemote?:unknown;open(url:string):unknown};
 if(typeof page.__tillRemote!=='function')throw Error('Device settings open in the till app only, not in a browser');
 page.open('/till-device');
}
export async function runDeviceCommand(request:Request,chosen:unknown,command:unknown,text:unknown):Promise<{Device:string;Connection:string}>{
 if(typeof command==='string'&&command.toUpperCase()==='SETTINGS'){openDeviceSettings();return {Device:'This device',Connection:''};}
 if(typeof command!=='string'||!COMMANDS.includes(command.toUpperCase()))throw Error('DEVICE command must be Print, Open, Cut or Settings');
 const body=text===undefined||text===null?'':String(text);
 if(body.length>20000)throw Error('DEVICE text is limited to 20,000 characters');
 const device=await findNamedDevice(request,chosen);
 const connection=String(device.Connection??'');
 const address=String(device.Address??'');
 if(connection==='Network'){
  await request('/action-formulas/device-job',{method:'POST',
   body:JSON.stringify({key:device.DeviceId,command:command.toUpperCase(),text:body})});
 }else{
  const bytes=escPos(command,body);
  if(connection==='USB')await sendUsb(address,bytes);
  else if(connection==='Serial')await sendSerial(address,bytes,baudRate(device));
  else if(connection==='Bluetooth')await sendBluetooth(address,bytes);
  else throw Error(String(device.Name??'Device')+' is a '+connection+' device; DEVICE works with USB, Serial, Bluetooth or Network devices');
 }
 return {Device:String(device.Name??''),Connection:connection};
}

/** Connections a Print Template can be sent to without the browser's print window. */
export const DIRECT_PRINT_CONNECTIONS=['USB','Serial','Bluetooth','Network'];
/** Print a rendered Print Template image on a Named Device: ESC/POS raster for USB, Serial and
 * Bluetooth; a PNG job for Network (Star CloudPRNT) printers. */
export async function printImageOnDevice(request:Request,device:Device,image:{
 bits:Uint8Array;bytesPerRow:number;height:number;png:()=>Promise<string>}){
 const connection=String(device.Connection??'');
 const address=String(device.Address??'');
 if(connection==='Network'){
  await request('/action-formulas/device-job',{method:'POST',
   body:JSON.stringify({key:device.DeviceId,command:'PRINT',image:await image.png()})});
  return;
 }
 const bytes=escPosRaster(image.bits,image.bytesPerRow,image.height);
 if(connection==='USB')await sendUsb(address,bytes);
 else if(connection==='Serial')await sendSerial(address,bytes,baudRate(device));
 else if(connection==='Bluetooth')await sendBluetooth(address,bytes);
 else throw Error(String(device.Name??'Printer')+' is a '+connection+' device and cannot print templates');
}

/** Setup → Named Devices "Test print": a short receipt on this device, so the right
 * baud rate (serial) can be found by trying each one. */
export async function testPrint(device:Device):Promise<void>{
 const connection=String(device.Connection??'');
 const address=String(device.Address??'');
 const text='Test print\n'+String(device.Name??'')+'\n'+connection+(connection==='Serial'?' '+baudRate(device)+' baud':'')+'\n£1.23';
 const bytes=escPos('PRINT',text);
 if(connection==='USB')await sendUsb(address,bytes);
 else if(connection==='Serial')await sendSerial(address,bytes,baudRate(device));
 else if(connection==='Bluetooth')await sendBluetooth(address,bytes);
 else throw Error('Test print works with USB, Serial or Bluetooth devices');
}
