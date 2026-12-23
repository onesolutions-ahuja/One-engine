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
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

export async function loadDevices(request:Request):Promise<NamedDevice[]>{
 const result=await request<{records?:NamedDevice[]}>('/records/NamedDevice?limit=200');
 return Array.isArray(result.records)?result.records:[];
}
/** Only one default per device type (and per connector for card readers). */
export async function makeDefault(request:Request,devices:readonly NamedDevice[],chosen:NamedDevice){
 for(const other of devices){
  if(!other.Id||other.Id===chosen.Id||!other.IsDefault||other.DeviceType!==chosen.DeviceType)continue;
  await request('/records/NamedDevice/'+encodeURIComponent(other.Id),{method:'PUT',body:JSON.stringify({IsDefault:false})});
 }
 if(chosen.Id)await request('/records/NamedDevice/'+encodeURIComponent(chosen.Id),{method:'PUT',body:JSON.stringify({IsDefault:true})});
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
 const reload=useCallback(async()=>{
  try{setDevices(await loadDevices(request));setError('');}catch(e){setError(message(e));}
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
   const values=namedDeviceSaveValues(draft);
   const saved=Id
    ?await request<{record:NamedDevice}>('/records/NamedDevice/'+encodeURIComponent(Id),{method:'PUT',body:JSON.stringify(values)})
    :await request<{record:NamedDevice}>('/records/NamedDevice',{method:'POST',body:JSON.stringify(values)});
   const record={...draft,...(saved.record??{})};
   // Terminals have no Default tick and saving one clears IsDefault; never
   // un-default other devices on a terminal's behalf.
   if(record.IsDefault&&!isTerminalDeviceType(record.DeviceType))
    await makeDefault(request,devices,record);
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
    <p>Card readers, printers, cash drawers, scanners and customer screens. Card readers use an installed connector. USB, Bluetooth and serial devices: Find device once on each till (Chrome or Edge). Network printers: Star CloudPRNT link. Actions use DEVICE("Receipt Printer","Print",text) or DEVICE("Cash Drawer","Open").</p></div>
   {canManage&&<button type="button" className="btn btn-brand" onClick={()=>{setDraft({...blank});setPairing(null);setStatus('');setError('');}}>New device</button>}
  </header>
  {error&&<p role="alert" className="md-named-devices-error">{error}</p>}
  {status&&!error&&<p role="status" className="md-named-devices-status">{status}</p>}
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
     ?<label>CloudPRNT server URL (paste into the printer's CloudPRNT settings)
      <input readOnly value={draft.DeviceId?location.origin+'/api/cloudprnt/'+draft.DeviceId:''} placeholder="Press Create printer link"/></label>
     :<label>Address<input value={draft.Address} onChange={e=>edit({Address:e.target.value})} placeholder="Use Find device"/></label>}
   {!terminal&&draft.Connection==='Serial'&&<label>Baud rate<select value={draft.BaudRate||'9600'} onChange={e=>edit({BaudRate:e.target.value})}>
    {SERIAL_BAUD_RATES.map(item=><option key={item}>{item}</option>)}</select></label>}
   {!terminal&&<label className="md-named-devices-check"><input type="checkbox" checked={draft.IsDefault} onChange={e=>edit({IsDefault:e.target.checked})}/>Default {draft.DeviceType.toLowerCase()}</label>}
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
   <thead><tr><th>Name</th><th>Type</th><th>Connection</th><th>Connector / address</th><th>Default</th><th>Active</th><th/></tr></thead>
   <tbody>{devices.length===0&&<tr><td colSpan={7}>No devices yet.</td></tr>}
    {devices.map(device=><tr key={device.Id}>
     <td>{device.Name}</td><td>{device.DeviceType}</td><td>{device.Connection}</td>
     <td>{isTerminalDeviceType(device.DeviceType)?(device.Code||''):device.Connection==='Cloud API'?String(device.Connector??'').replace(/Connector$/,'')+' · '+(device.DeviceId??''):device.Connection==='Network'?'CloudPRNT':device.Address}</td>
     <td>{device.IsDefault?'Yes':''}</td><td>{device.Active?'Yes':'No'}</td>
     <td className="md-named-devices-row-actions">{canManage&&<>
      <button type="button" className="btn btn-small" onClick={()=>{setDraft({...blank,...device,Code:String(device.Code??''),Location:String(device.Location??'')});setPairing(null);}}>Edit</button>
      <button type="button" className="btn btn-small" onClick={()=>void remove(device)}>Remove</button></>}</td>
    </tr>)}</tbody>
  </table>
 </section>;
}
