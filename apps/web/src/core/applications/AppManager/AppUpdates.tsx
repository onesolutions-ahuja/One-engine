import {useEffect,useState} from 'react';

/** App Studio "Updates" for one app: whether a till (or other device running the app on its own)
 * takes a newly published version by itself, and at what time of day on its own clock.
 * Off: it keeps the version it has until this is turned on again. */
type Settings={autoUpdate:boolean;at:string};
const updatesPath=(appApiName:string)=>'/metadata/apps/'+encodeURIComponent(appApiName)+'/update-settings';

export default function AppUpdates({appApiName,request}:{appApiName:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>}){
  const [saved,setSaved]=useState<Settings|null>(null);
  const [value,setValue]=useState<Settings>({autoUpdate:true,at:'03:00'});
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    setSaved(null);setMessage('');setError('');
    request<Settings>(updatesPath(appApiName))
      .then(result=>{if(active){const next={autoUpdate:result.autoUpdate,at:result.at};setSaved(next);setValue(next);}})
      .catch(()=>{if(active)setError('Could not load the update setting.');});
    return ()=>{active=false;};
  },[appApiName,request]);
  const save=async()=>{
    setBusy(true);setError('');setMessage('');
    try{
      const result=await request<Settings>(updatesPath(appApiName),{method:'PUT',body:JSON.stringify(value)});
      const next={autoUpdate:result.autoUpdate,at:result.at};setSaved(next);setValue(next);setMessage('Saved.');
    }catch(failure){setError(failure instanceof Error?failure.message:'Could not save the update setting.');}
    finally{setBusy(false);}
  };
  const changed=Boolean(saved)&&(saved!.autoUpdate!==value.autoUpdate||saved!.at!==value.at);
  return <section className="app-settings-col" aria-labelledby="app-set-updates">
    <h3 id="app-set-updates">Updates</h3>
    <label className="form-label"><input type="checkbox" checked={value.autoUpdate} disabled={busy||!saved}
      onChange={event=>{setValue({...value,autoUpdate:event.target.checked});setMessage('');}}/> Update by itself</label>
    <label className="form-label" htmlFor="app-update-at">At
      <input id="app-update-at" type="time" className="form-control app-settings-narrow" value={value.at} disabled={busy||!saved||!value.autoUpdate}
        onChange={event=>{setValue({...value,at:event.target.value});setMessage('');}}/>
    </label>
    <p className="permission-help">For tills and other devices that run this app on their own. A new version is downloaded when it is published and used from this time. Off: they keep the version they have.</p>
    <button className="btn" type="button" disabled={busy||!changed} onClick={()=>void save()}>{busy?'Saving…':'Save update setting'}</button>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {message&&<p className="form-success" role="status">{message}</p>}
  </section>;
}
