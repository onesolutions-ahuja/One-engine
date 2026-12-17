import {useEffect,useState} from 'react';

/** App Manager: "Must pass the landing page first". The server checks these facts itself for every
 * login; until they are true only the landing page opens and the protected Objects cannot be saved. */
export type LandingGate={enabled:boolean;needTill:boolean;needStaff:boolean;recordObject:string;
  recordConditions:{field:string;value:string}[];openPages:string[];protectedObjects:string[]};
export const landingGatePath=(appApiName:string)=>'/metadata/apps/'+encodeURIComponent(appApiName)+'/landing-gate';
const EMPTY:LandingGate={enabled:false,needTill:false,needStaff:false,recordObject:'',recordConditions:[],openPages:[],protectedObjects:[]};
/** "Field = value", one per line. */
export const conditionsText=(list:LandingGate['recordConditions'])=>list.map(item=>item.field+' = '+item.value).join('\n');
export const readConditions=(text:string)=>text.split('\n').map(line=>line.trim()).filter(Boolean).map(line=>{
  const at=line.indexOf('=');
  return {field:(at<0?line:line.slice(0,at)).trim(),value:at<0?'':line.slice(at+1).trim()};
});
const readNames=(text:string)=>text.split(/[\s,]+/).filter(Boolean);

export default function AppLandingGate({appApiName,homePage,pages,request}:{appApiName:string;homePage:string;
  pages:{apiName:string;label:string}[];request:<T>(path:string,init?:RequestInit)=>Promise<T>}){
  const [gate,setGate]=useState<LandingGate|null>(null);
  const [conditions,setConditions]=useState('');
  const [objects,setObjects]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const show=(value:LandingGate)=>{
    setGate({...EMPTY,...value});setConditions(conditionsText(value.recordConditions??[]));setObjects((value.protectedObjects??[]).join(', '));
  };
  useEffect(()=>{
    let active=true;
    setGate(null);setMessage('');setError('');
    request<LandingGate>(landingGatePath(appApiName)).then(result=>{if(active)show(result);})
      .catch(()=>{if(active)setError('Could not load the landing page setting.');});
    return ()=>{active=false;};
  },[appApiName,request]);
  const change=(part:Partial<LandingGate>)=>{setGate(current=>current&&{...current,...part});setMessage('');setError('');};
  const save=async()=>{
    if(!gate)return;
    setBusy(true);setError('');setMessage('');
    try{
      const result=await request<LandingGate&{buildError?:string|null}>(landingGatePath(appApiName),{method:'PUT',
        body:JSON.stringify({...gate,recordConditions:readConditions(conditions),protectedObjects:readNames(objects)})});
      show(result);
      if(result.buildError)setError('Saved, but the start page could not be built: '+result.buildError);
      else setMessage('Saved.');
    }catch(failure){setError(failure instanceof Error?failure.message:'Could not save the landing page setting.');}
    finally{setBusy(false);}
  };
  const off=!gate||busy||!gate.enabled;
  return <section className="app-settings-col" aria-labelledby="app-set-gate">
    <h3 id="app-set-gate">Landing page first</h3>
    <label className="form-label app-settings-check"><input type="checkbox" checked={gate?.enabled??false} disabled={!gate||busy}
      onChange={event=>change({enabled:event.target.checked})}/> Must pass the landing page first</label>
    <label className="form-label app-settings-check"><input type="checkbox" checked={gate?.needTill??false} disabled={off}
      onChange={event=>change({needTill:event.target.checked})}/> This device is a till</label>
    <label className="form-label app-settings-check"><input type="checkbox" checked={gate?.needStaff??false} disabled={off}
      onChange={event=>change({needStaff:event.target.checked})}/> Staff signed in with a PIN</label>
    <label className="form-label" htmlFor="app-gate-object">This record exists (Object)
      <input id="app-gate-object" className="form-control" value={gate?.recordObject??''} disabled={off} placeholder="cash_count__c"
        onChange={event=>change({recordObject:event.target.value})}/>
    </label>
    <label className="form-label" htmlFor="app-gate-conditions">Where (one per line)
      <textarea id="app-gate-conditions" className="form-control" rows={3} value={conditions} disabled={off}
        placeholder={'count_type__c = Opening\nName = Open\ntill_device__c = {Till.Id}'}
        onChange={event=>{setConditions(event.target.value);setMessage('');}}/>
    </label>
    <label className="form-label" htmlFor="app-gate-objects">Cannot be saved before passing (Objects)
      <input id="app-gate-objects" className="form-control" value={objects} disabled={off} placeholder="Invoice, InvoiceLine, CashLedger"
        onChange={event=>{setObjects(event.target.value);setMessage('');}}/>
    </label>
    <fieldset className="form-label" disabled={off}><legend>Pages open before passing</legend>
      {pages.filter(page=>page.apiName!==homePage).map(page=><label key={page.apiName} className="app-settings-check">
        <input type="checkbox" checked={gate?.openPages.includes(page.apiName)??false}
          onChange={event=>change({openPages:event.target.checked?[...(gate?.openPages??[]),page.apiName]
            :(gate?.openPages??[]).filter(name=>name!==page.apiName)})}/> {page.label}</label>)}
    </fieldset>
    <p className="permission-help">The server checks this, so it cannot be skipped in the browser. Tick the popups the landing page opens and the customer display.</p>
    <button className="btn" type="button" disabled={!gate||busy} onClick={()=>void save()}>{busy?'Saving…':'Save landing page setting'}</button>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {message&&<p className="form-success" role="status">{message}</p>}
  </section>;
}
