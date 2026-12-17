import {useEffect,useState} from 'react';

/** Platform owner: how many tills this tenant paid for. Blank = no limit. */
export default function TenantTillLimit({tenantSlug,request}:{tenantSlug:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>}){
  const path='/platform/tenants/'+encodeURIComponent(tenantSlug)+'/tills';
  const [saved,setSaved]=useState<{maxTills:number|null;activeTills:number}|null>(null);
  const [value,setValue]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    setSaved(null);setValue('');setMessage('');
    request<{maxTills:number|null;activeTills:number}>(path)
      .then(result=>{if(active){setSaved(result);setValue(result.maxTills===null?'':String(result.maxTills));}})
      .catch(()=>{if(active)setMessage('Could not load the number of tills.');});
    return ()=>{active=false;};
  },[path,request]);
  const save=async()=>{
    setBusy(true);setMessage('');
    try{
      const result=await request<{maxTills:number|null;activeTills:number}>(path,{method:'PUT',
        body:JSON.stringify({maxTills:value.trim()===''?null:Number(value)})});
      setSaved(result);setValue(result.maxTills===null?'':String(result.maxTills));setMessage('Saved.');
    }catch(failure){setMessage(failure instanceof Error?failure.message:'Could not save the number of tills.');}
    finally{setBusy(false);}
  };
  return <section className="tenant-card tenant-card-wide" aria-label="Paid tills">
    <div className="tenant-card-heading"><h3>Paid tills</h3></div>
    <div className="tenant-retention-row">
      <label>Tills allowed (blank = no limit)<input type="number" min={0} max={10000} step={1} value={value} disabled={!saved||busy}
        onChange={event=>{setValue(event.target.value);setMessage('');}}/></label>
      <button type="button" className="tenant-button" disabled={!saved||busy||value===(saved.maxTills===null?'':String(saved.maxTills))}
        onClick={()=>void save()}>Save tills</button>
    </div>
    <p className="tenant-help" role="status">{saved?'In use now: '+saved.activeTills+'. ':''}{message}</p>
  </section>;
}
