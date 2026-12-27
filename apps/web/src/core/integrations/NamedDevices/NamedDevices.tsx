import {useCallback,useEffect,useMemo,useState} from 'react';
import {browserSupports,findLocalDevice,newCloudPrntKey} from './deviceAccess';
import {SERIAL_BAUD_RATES,testPrint} from '../../../../../server/src/expression-engine/ActionDevices.js';
import {NAMED_DEVICE_TYPES,NAMED_DEVICE_CONNECTIONS,isTerminalDeviceType,needsTillSetup,namedDeviceDraftError,namedDeviceSaveValues,connectorHasOperation,type NamedDeviceDraft} from './namedDeviceTypes';
import './NamedDevices.css';

/** Setup → Named Devices. One list for card readers reached through a connector (Cloud API)
 * and local devices on USB, Bluetooth, serial or the network. Uses the normal Record API,
 * so Profiles and Permission Sets decide who can see or change devices. */
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>;
export type NamedDevice=NamedDeviceDraft;
type Callout={apiName:string;label:string;fields?:string[];outputs?:string[]};
const blank:NamedDevice={Name:'',DeviceType:'Card Reader',Connection:'Cloud API',Connector:'',DeviceId:'',
 Address:'',BaudRate:'9600',Code:'',Location:'',IsDefault:false,Active:true,Notes:''};
type LocationOption={Id:string;Name:string;Code?:string};
/** A till with the till app (the GO server's till sync). */
type TillApp={tillId:string;lastSync:string|null;waiting:number;attention:number;blocked:boolean;
 /** Remote help (RustDesk) of this till: its number; the password is asked for one till at a time. */
 remoteId?:string;remotePassword?:boolean;program?:string;
 /** A help code for this till counts until then. */
 helpUntil?:string|null};
/** "123456789" as RustDesk shows it. */
const remoteNumber=(id:string)=>/^\d+$/.test(id)?id.replace(/(\d{3})(?=\d)/g,'$1 '):id;
const ago=(at:string|null)=>{
 if(!at)return 'never synced';
 const minutes=Math.round((Date.now()-Date.parse(at))/60000);
 return minutes<1?'synced just now':minutes<60?'synced '+minutes+' min ago':minutes<2880?'synced '+Math.round(minutes/60)+' h ago':'synced '+Math.round(minutes/1440)+' days ago';
};
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

export async function loadDevices(request:Request):Promise<NamedDevice[]>{
 const result=await request<{records?:NamedDevice[]}>('/records/NamedDevice?limit=200');
 return Array.isArray(result.records)?result.records:[];
}

export default function NamedDevices({request,canManage=true}:{request:Request;canManage?:boolean}){
 const [devices,setDevices]=useState<NamedDevice[]>([]);
 const [locations,setLocations]=useState<LocationOption[]>([]);
 const [locationsError,setLocationsError]=useState(false);
 const [callouts,setCallouts]=useState<Callout[]>([]);
 const [draft,setDraft]=useState<NamedDevice|null>(null);
 const [status,setStatus]=useState('');
 const [error,setError]=useState('');
 const [pairing,setPairing]=useState<{code:string;id:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const [tillApps,setTillApps]=useState<Record<string,TillApp>>({});
 const [remote,setRemote]=useState<{device:string;id:string;password:string}|null>(null);
 const [help,setHelp]=useState<{device:string;code:string;until:string}|null>(null);
 const [setup,setSetup]=useState<{device:string;command:string;expiresAt:string}|null>(null);
 const reload=useCallback(async()=>{
  try{setDevices(await loadDevices(request));setError('');}catch(e){setError(message(e));}
  // No till app yet, or no GO server: nothing is shown for it.
  try{const {tills}=await request<{tills:TillApp[]}>('/go/till-sync/tills');setTillApps(Object.fromEntries(tills.map(till=>[till.tillId,till])));}
  catch{setTillApps({});}
 },[request]);
 const loadLocations=useCallback(async()=>{
  try{
   const result=await request<{records?:LocationOption[]}>('/records/Location?limit=200');
   setLocations(Array.isArray(result.records)?result.records:[]);setLocationsError(false);
  }catch{setLocations([]);setLocationsError(true);}
 },[request]);
 useEffect(()=>{
  void reload();
  void loadLocations();
  void request<Callout[]>('/action-formulas/callouts').then(items=>setCallouts(Array.isArray(items)?items:[])).catch(()=>setCallouts([]));
 },[reload,loadLocations,request]);
 const connectors=useMemo(()=>[...new Set(callouts.map(item=>item.apiName.split('.')[0]))].sort(),[callouts]);
 const has=(connector:string,operation:string)=>connectorHasOperation(callouts,connector,operation);
 const callout=(operation:string,values:Record<string,unknown>)=>request<Record<string,unknown>>('/action-formulas/callout',
  {method:'POST',body:JSON.stringify({operation,values})});
 const edit=(patch:Partial<NamedDevice>)=>setDraft(current=>current?{...current,...patch}:current);

 async function find(){
  if(!draft)return;
  setBusy(true);setError('');setStatus('');
  try{
   if(draft.Connection==='Cloud API'){
    const c=draft.Connector;
    if(!c)throw Error('Choose the connector first');
    if(pairing&&has(c,'GetPairing')){
     // Square-style: the code was typed on the terminal; now read the device ID.
     const result=await callout(c+'.GetPairing',{PairingId:pairing.id});
     if(!result.DeviceId)throw Error('Not paired yet. Enter code '+pairing.code+' on the terminal, then try again.');
     edit({DeviceId:String(result.DeviceId)});setPairing(null);setStatus('Paired.');
    }else if(has(c,'PairReader')){
     const code=has(c,'GetPairing')?'':window.prompt('Enter the pairing code shown on the reader')??'';
     if(!has(c,'GetPairing')&&!code)return;
     const result=await callout(c+'.PairReader',{PairingCode:code,Name:draft.Name||'Till reader'});
     if(result.DeviceId){edit({DeviceId:String(result.DeviceId)});setStatus('Paired.');}
     else if(result.PairingCode){
      setPairing({code:String(result.PairingCode),id:String(result.PairingId??'')});
      setStatus('Enter code '+String(result.PairingCode)+' on the terminal, then press Find / pair again.');
     }
    }else{
     const list=['ListTerminals','ListReaders'].find(operation=>has(c,operation));
     if(!list)throw Error(c+' has no pairing or terminal list yet. Type the Device ID.');
     const result=await callout(c+'.'+list,{});
     if(!result.DeviceId)throw Error('No terminal found. Check the terminal is on and linked to this account.');
     edit({DeviceId:String(result.DeviceId),Name:draft.Name||String(result.Name??'')});setStatus('Found '+String(result.Name??result.DeviceId)+'.');
    }
   }else{
    const found=await findLocalDevice(draft.Connection);
    edit({Address:found.address,Name:draft.Name||found.name});setStatus('Found '+found.name+'.');
   }
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function save(){
  if(!draft)return;
  // A failed Location fetch must not block editing a till: it keeps its
  // current Location (namedDeviceDraftError knows the rules).
  const draftError=namedDeviceDraftError(draft,{locationsUnavailable:locationsError});
  if(draftError){setError(draftError);return;}
  setBusy(true);setError('');
  try{
   const Id=draft.Id;
   // The app names a network printer by its key, also one that has only an address.
   const values=namedDeviceSaveValues(draft.Connection==='Network'&&!draft.DeviceId?{...draft,DeviceId:newCloudPrntKey()}:draft);
   if(Id)await request('/records/NamedDevice/'+encodeURIComponent(Id),{method:'PUT',body:JSON.stringify(values)});
   else await request('/records/NamedDevice',{method:'POST',body:JSON.stringify(values)});
   setDraft(null);setPairing(null);setStatus('Saved.');
   await reload();
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function test(){
  if(!draft)return;
  setBusy(true);setError('');setStatus('');
  try{await testPrint(draft);setStatus('Test sent. Nothing or rubbish printed? Try another baud rate.');}
  catch(e){setError(message(e));}finally{setBusy(false);}
 }
 /** The till app (installed from quidtill.deb) shows a 4-character code on its screen: link it to this till. */
 async function linkTillApp(device:NamedDevice){
  const code=window.prompt('Type the code shown on the till\'s screen');
  if(!code)return;
  setBusy(true);setError('');setStatus('');setSetup(null);
  try{
   const {apps}=await request<{apps:Array<{AppAPI?:string;Go?:boolean}>}>('/go/apps');
   const names=apps.filter(app=>app.Go!==false).map(app=>String(app.AppAPI??'')).filter(Boolean);
   if(!names.length)throw new Error('Publish GO the till app first: the till runs its GO version.');
   const chosen=names.length===1?names[0]:window.prompt('Which app does this till run? '+names.join(', '),names[0]);
   if(!chosen)return;
   await request('/go/till-sync/pair',{method:'POST',body:JSON.stringify({code:code.trim(),tillId:device.Id,app:chosen})});
   setStatus(device.Name+' is linked. It copies the shop and opens the app by itself.');
   await reload();
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 /** The till app without the .deb: a one-time command to run on the till (it works for 30 minutes). */
 async function setUpTillApp(device:NamedDevice){
  setBusy(true);setError('');setStatus('');setSetup(null);
  try{
   const {apps}=await request<{apps:Array<{AppAPI?:string;Go?:boolean}>}>('/go/apps');
   const names=apps.filter(app=>app.Go!==false).map(app=>String(app.AppAPI??'')).filter(Boolean);
   if(!names.length)throw new Error('Publish GO the till app first: the till runs its GO version.');
   const chosen=names.length===1?names[0]:window.prompt('Which app does this till run? '+names.join(', '),names[0]);
   if(!chosen)return;
   const link=await request<{command:string;expiresAt:string}>('/go/till-sync/install-link',{method:'POST',body:JSON.stringify({tillId:device.Id,app:chosen})});
   setSetup({device:device.Name,command:link.command,expiresAt:link.expiresAt});
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function block(device:NamedDevice,blocked:boolean){
  setBusy(true);setError('');setStatus('');
  try{
   await request('/go/till-sync/block',{method:'POST',body:JSON.stringify({tillId:device.Id,blocked})});
   setStatus(blocked?device.Name+' is blocked: it syncs nothing until you unblock it.':device.Name+' is unblocked: what waits on it is sent now.');
   await reload();
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 /** The number and password for RustDesk on this computer; each look is written in the security log. */
 async function showRemote(device:NamedDevice){
  setBusy(true);setError('');setStatus('');setRemote(null);
  try{
   const seen=await request<{id:string;password:string}>('/go/till-sync/remote',{method:'POST',body:JSON.stringify({tillId:device.Id})});
   setRemote({device:device.Name,...seen});
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 /** A help code: whoever has it can see and control this one till until it ends. Shown once. */
 async function getHelp(device:NamedDevice,stop=false){
  setBusy(true);setError('');setStatus('');setHelp(null);
  try{
   const made=await request<{code?:string;until?:string}>('/go/till-sync/help',{method:'POST',body:JSON.stringify({tillId:device.Id,stop})});
   if(made.code&&made.until)setHelp({device:device.Name,code:made.code,until:made.until});
   else setStatus('Help is stopped on '+device.Name+'. The code no longer works.');
   await reload();
  }catch(e){setError(message(e));}finally{setBusy(false);}
 }
 async function remove(device:NamedDevice){
  if(!device.Id||!window.confirm('Remove '+device.Name+'?'))return;
  try{await request('/records/NamedDevice/'+encodeURIComponent(device.Id),{method:'DELETE'});await reload();}
  catch(e){setError(message(e));}
 }
 const terminal=!!draft&&isTerminalDeviceType(draft.DeviceType);
 const cloud=!terminal&&draft?.Connection==='Cloud API';
 return <section className="setup-card md-named-devices" aria-label="Named Devices">
  <header className="md-named-devices-head">
   <div><h1>Named Devices</h1>
    <p>Card readers, printers, cash drawers, scanners and customer screens. Card readers use an installed connector. USB, Bluetooth and serial devices: Find device once on each till (Chrome or Edge). Network printers: their address (a till prints straight to it, also without internet) or a Star CloudPRNT link. Apps use the device picked in their own settings.</p></div>
   {canManage&&<button type="button" className="btn btn-brand" onClick={()=>{setDraft({...blank});setPairing(null);setStatus('');setError('');}}>New device</button>}
  </header>
  {error&&<p role="alert" className="md-named-devices-error">{error}</p>}
  {status&&!error&&<p role="status" className="md-named-devices-status">{status}</p>}
  {setup&&<div className="md-named-devices-form" role="group" aria-label="Till app set-up">
   <p>On {setup.device}, open a terminal and run this once. It works one time, until {new Date(setup.expiresAt).toLocaleTimeString()}. Setting up again gives the till a new key.</p>
   <input readOnly value={setup.command} onFocus={e=>e.target.select()} aria-label="Command for the till"/>
   <div className="md-named-devices-actions">
    <button type="button" className="btn" onClick={()=>void navigator.clipboard?.writeText(setup.command)}>Copy</button>
    <button type="button" className="btn" onClick={()=>setSetup(null)}>Close</button>
   </div>
  </div>}
  {help&&<div className="md-named-devices-form" role="group" aria-label="Help code">
   <p>Help code for {help.device}. Whoever has it can see and control this till until {new Date(help.until).toLocaleString()}. Give it only to the person who helps you. It is shown once.</p>
   <input readOnly value={help.code} onFocus={e=>e.target.select()} aria-label="Help code"/>
   <div className="md-named-devices-actions">
    <button type="button" className="btn" onClick={()=>void navigator.clipboard?.writeText(help.code)}>Copy</button>
    <button type="button" className="btn" onClick={()=>setHelp(null)}>Close</button>
   </div>
  </div>}
  {remote&&<div className="md-named-devices-form" role="group" aria-label="Remote help">
   <p>Remote help for {remote.device}: open RustDesk on your computer, type the ID, then the password. It also works when this platform is down: keep both in RustDesk's address book.</p>
   <label>ID<input readOnly value={remoteNumber(remote.id)} onFocus={e=>e.target.select()}/></label>
   <label>Password<input readOnly value={remote.password||'Shown on the till only'} onFocus={e=>e.target.select()}/></label>
   <div className="md-named-devices-actions"><button type="button" className="btn" onClick={()=>setRemote(null)}>Close</button></div>
  </div>}
  {draft&&<div className="md-named-devices-form" role="group" aria-label="Device details">
   <label>Name<input value={draft.Name} onChange={e=>edit({Name:e.target.value})} placeholder="Front till reader"/></label>
   <label>Device type<select value={draft.DeviceType} onChange={e=>edit({DeviceType:e.target.value,
     ...(isTerminalDeviceType(e.target.value)?{IsDefault:false}:{})})}>{NAMED_DEVICE_TYPES.map(item=><option key={item}>{item}</option>)}</select></label>
   {terminal?<>
    <label>Code<input value={draft.Code} onChange={e=>edit({Code:e.target.value})} placeholder="TILL2"/></label>
    <label>Store / Location<select value={draft.Location} onChange={e=>edit({Location:e.target.value})}>
     <option value="">Choose…</option>
     {draft.Location&&!locations.some(item=>item.Id===draft.Location)&&<option value={draft.Location}>Current location</option>}
     {locations.map(item=><option key={item.Id} value={item.Id}>{item.Name}{item.Code?' ('+item.Code+')':''}</option>)}</select></label>
    {locationsError&&<p>Locations could not be loaded. {draft.Id?'Saving keeps the current location.':''}
     <button type="button" className="btn btn-small" onClick={()=>void loadLocations()}>Try again</button></p>}
    {needsTillSetup(draft.DeviceType)
     ?<p>Save, then set this device up once on the till itself (Which till is this?).</p>
     :<p>A kiosk is not set up as a till (Which till is this? lists POS Terminals only), so Code and Location are optional.</p>}
   </>:<label>Connection<select value={draft.Connection} onChange={e=>edit({Connection:e.target.value})}>{NAMED_DEVICE_CONNECTIONS.map(item=><option key={item}>{item}</option>)}</select></label>}
   {cloud&&<label>Connector<select value={draft.Connector} onChange={e=>edit({Connector:e.target.value})}>
    <option value="">Choose…</option>{connectors.map(item=><option key={item} value={item+'Connector'}>{item}</option>)}</select></label>}
   {terminal?null:cloud?<label>Device / Reader ID<input value={draft.DeviceId} onChange={e=>edit({DeviceId:e.target.value})}/></label>
    :draft.Connection==='Network'
     ?<><label>Printer address on your network (printed on its self-test page)
      <input value={draft.Address} onChange={e=>edit({Address:e.target.value})} placeholder="192.168.1.50"/></label>
     <label>Without the till app: CloudPRNT server URL (paste into the printer's CloudPRNT settings)
      <input readOnly value={draft.DeviceId?location.origin+'/api/cloudprnt/'+draft.DeviceId:''} placeholder="Press Create printer link"/></label></>
     :<label>Address<input value={draft.Address} onChange={e=>edit({Address:e.target.value})} placeholder="Use Find device"/></label>}
   {!terminal&&draft.Connection==='Serial'&&<label>Baud rate<select value={draft.BaudRate||'9600'} onChange={e=>edit({BaudRate:e.target.value})}>
    {SERIAL_BAUD_RATES.map(item=><option key={item}>{item}</option>)}</select></label>}
   <label className="md-named-devices-check"><input type="checkbox" checked={draft.Active} onChange={e=>edit({Active:e.target.checked})}/>Active</label>
   <div className="md-named-devices-actions">
    {!terminal&&draft.Connection==='Network'&&<button type="button" className="btn" onClick={()=>{edit({DeviceId:newCloudPrntKey()});
     setStatus('Copy the URL into the printer (Star CloudPRNT, poll every 5 seconds), then Save.');}}>
     {draft.DeviceId?'New printer link':'Create printer link'}</button>}
    {(!terminal&&(cloud||browserSupports(draft.Connection)))&&<button type="button" className="btn" disabled={busy} onClick={()=>void find()}>
     {cloud?(pairing?'Check pairing':'Find / pair'):'Find device'}</button>}
    {!terminal&&['USB','Serial','Bluetooth'].includes(draft.Connection)&&draft.Address&&
     <button type="button" className="btn" disabled={busy} onClick={()=>void test()}>Test print</button>}
    <button type="button" className="btn btn-brand" disabled={busy} onClick={()=>void save()}>Save</button>
    <button type="button" className="btn" onClick={()=>{setDraft(null);setPairing(null);}}>Cancel</button>
   </div>
  </div>}
  <table className="slds-table md-named-devices-table">
   <thead><tr><th>Name</th><th>Type</th><th>Connection</th><th>Connector / address</th><th>Active</th><th>Till app</th><th/></tr></thead>
   <tbody>{devices.length===0&&<tr><td colSpan={7}>No devices yet.</td></tr>}
    {devices.map(device=><tr key={device.Id}>
     <td>{device.Name}</td><td>{device.DeviceType}</td><td>{device.Connection}</td>
     <td>{isTerminalDeviceType(device.DeviceType)?(device.Code||''):device.Connection==='Cloud API'?String(device.Connector??'').replace(/Connector$/,'')+' · '+(device.DeviceId??''):device.Connection==='Network'?device.Address||'CloudPRNT':device.Address}</td>
     <td>{device.Active?'Yes':'No'}</td>
     <td>{(()=>{const app=device.Id?tillApps[device.Id]:undefined;
      const setUp=canManage&&device.Active&&device.DeviceType==='POS Terminal'
       ?<><button type="button" className="btn btn-small" disabled={busy} onClick={()=>void linkTillApp(device)}>{app?'Link again':'Link till app'}</button>
        <button type="button" className="btn btn-small" disabled={busy} onClick={()=>void setUpTillApp(device)}>Install link</button></>:null;
      if(!app)return setUp;
      return <>{app.blocked?<strong>Blocked</strong>:ago(app.lastSync)}{app.waiting>0&&<> · {app.waiting} waiting</>}{app.attention>0&&<> · <strong>{app.attention} need a look</strong></>}
       {app.program&&<> · {app.program}</>}
       {app.remoteId&&<> · Remote {remoteNumber(app.remoteId)}{canManage&&<> <button type="button" className="btn btn-small" disabled={busy} onClick={()=>void showRemote(device)}>Remote help</button></>}</>}
       {canManage&&!app.blocked&&<> <button type="button" className="btn btn-small" disabled={busy} onClick={()=>void getHelp(device)}>{app.helpUntil?'New help code':'Get help'}</button></>}
       {canManage&&app.helpUntil&&<> <button type="button" className="btn btn-small" disabled={busy} onClick={()=>void getHelp(device,true)}>Stop help</button></>}
       {canManage&&<> <button type="button" className="btn btn-small" disabled={busy} onClick={()=>void block(device,!app.blocked)}>{app.blocked?'Unblock':'Block'}</button></>} {setUp}</>;})()}</td>
     <td className="md-named-devices-row-actions">{canManage&&<>
      <button type="button" className="btn btn-small" onClick={()=>{setDraft({...blank,...device,Code:String(device.Code??''),Location:String(device.Location??'')});setPairing(null);}}>Edit</button>
      <button type="button" className="btn btn-small" onClick={()=>void remove(device)}>Remove</button></>}</td>
    </tr>)}</tbody>
  </table>
 </section>;
}
