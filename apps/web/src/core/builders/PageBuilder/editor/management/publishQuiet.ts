/** While Publish runs (and a few seconds after), "someone else saved this page" notices are not
 * shown: Publish itself saves the app's pages, and those notices would hide Publish's own result. */
let running=false;
let quietUntil=0;
export function startPublishQuiet(){running=true;}
export function endPublishQuiet(){running=false;quietUntil=Date.now()+5000;}
export const publishQuiet=()=>running||Date.now()<quietUntil;

/** A plain message for a Publish that failed. */
export function publishErrorText(error:unknown):string{
  const text=error instanceof Error?error.message:String(error??'');
  if(/failed to fetch|networkerror|load failed|network request failed|timed? ?out|502|503|504/i.test(text))
    return 'The server did not answer (it may be offline or restarting). Nothing more was made live. Check the server is running, then click Publish again.';
  return text||'Unknown error.';
}
