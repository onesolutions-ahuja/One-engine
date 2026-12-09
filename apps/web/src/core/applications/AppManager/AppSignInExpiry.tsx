import {useEffect,useState} from 'react';

/** App Studio: "Sign-in expires after" for one app. Apps opened on their own sign in by email and password;
 * this is how long that app sign-in lasts. The platform sign-in is not changed. */
export const SIGN_IN_EXPIRY_CHOICES:{value:string;label:string}[]=[
  {value:'5m',label:'5 minutes'},{value:'1d',label:'1 day'},{value:'1w',label:'1 week'},{value:'never',label:'Never'}];
export const signInSettingsPath=(appApiName:string)=>'/metadata/apps/'+encodeURIComponent(appApiName)+'/sign-in-settings';

export default function AppSignInExpiry({appApiName,request}:{appApiName:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>}){
  const [saved,setSaved]=useState('');
  const [value,setValue]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    setSaved('');setValue('');setMessage('');setError('');
    request<{expiresAfter:string}>(signInSettingsPath(appApiName))
      .then(result=>{if(active){setSaved(result.expiresAfter);setValue(result.expiresAfter);}})
      .catch(()=>{if(active)setError('Could not load the sign-in setting.');});
    return ()=>{active=false;};
  },[appApiName,request]);
  const save=async()=>{
    setBusy(true);setError('');setMessage('');
    try{
      const result=await request<{expiresAfter:string}>(signInSettingsPath(appApiName),{method:'PUT',body:JSON.stringify({expiresAfter:value})});
      setSaved(result.expiresAfter);setValue(result.expiresAfter);setMessage('Saved.');
    }catch(failure){setError(failure instanceof Error?failure.message:'Could not save the sign-in setting.');}
    finally{setBusy(false);}
  };
  return <section className="app-settings-col" aria-labelledby="app-set-signin">
    <h3 id="app-set-signin">App sign-in</h3>
    <label className="form-label" htmlFor="app-signin-expiry">Sign-in expires after
      <select id="app-signin-expiry" className="form-control app-settings-narrow" value={value} disabled={busy||!saved}
        onChange={event=>{setValue(event.target.value);setMessage('');}}>
        {!saved&&<option value="">Loading…</option>}
        {SIGN_IN_EXPIRY_CHOICES.map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select>
    </label>
    <p className="permission-help">Used when this app is opened on its own and asks for email and password. Opening it from the platform keeps the platform sign-in.</p>
    <button className="btn" type="button" disabled={busy||!saved||value===saved} onClick={()=>void save()}>{busy?'Saving…':'Save sign-in setting'}</button>
    {error&&<p className="form-error" role="alert">{error}</p>}
    {message&&<p className="form-success" role="status">{message}</p>}
  </section>;
}
