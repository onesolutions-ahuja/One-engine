import {apiRequest,ApiRequestError,currentSessionUserId,setAccessToken,setSessionUserId} from '../Client/authClient';
import {forgetLockedScreen} from '../../pages/PageRuntime/screenFormula';
import {restoreTillWork,setActiveTillUser,setTillLocked,stashTillWork} from './tillDevice';

/**
 * SIGNIN(UserId, PinOrPassword): another person of the same shop takes over this device
 * (a Page Builder lock page). The server checks the PIN or password (lockout after wrong
 * tries) and starts that person's own session; nothing secret is kept here. The open sale
 * of the person before is put aside for them, the new person's own work comes back, and the
 * page reloads so everything runs with the new person's permissions.
 */
/**
 * next: the page to open after a correct PIN (SIGNIN's Page); else this page reloads.
 * opensNext: the caller opens `next` itself (in-app, no reload). A Staff Member PIN keeps the same
 * session (only who is working changes), so then nothing reloads: the signed-in details
 * (@ThisTenant.User.StaffName) are read again and 'staff' is returned. Anything else reloads.
 */
export async function staffSignIn(userId:string,secret:string,next?:string,opensNext=false):Promise<'staff'|'reloading'>{
 if(!userId)throw Error('Pick a person first');
 if(!secret)throw Error('Enter the PIN or password');
 let session:{access_token?:string;staff?:{id:string;name:string}};
 try{
  session=await apiRequest<{access_token?:string;staff?:{id:string;name:string}}>('/me/staff-signin',
   {method:'POST',body:JSON.stringify({userId,secret})});
 }catch(error){
  if(error instanceof ApiRequestError&&error.status===401)throw Error('Wrong PIN or password');
  if(error instanceof ApiRequestError&&error.status===423)throw Error('Too many wrong tries. Try again in 15 minutes');
  if(error instanceof ApiRequestError&&error.status===403)throw Error(error.message||'This person cannot sign in here');
  throw error;
 }
 // A Staff Member: the device stays signed in as the same email user; only who is working changes.
 if(session.staff){
  setTillLocked(false);forgetLockedScreen();
  if(opensNext){
   // Same token: a full reload ("Restoring session…") would only re-read what /auth/me gives here.
   try{await apiRequest('/auth/me');return 'staff';}catch{/* reload below */}
  }
  openAfterSignIn(next);return 'reloading';
 }
 if(!session.access_token)throw Error('Sign-in failed');
 const before=currentSessionUserId();
 if(before&&before!==userId)stashTillWork(before);
 setAccessToken(session.access_token);setSessionUserId(userId);
 restoreTillWork(userId);setActiveTillUser(userId);setTillLocked(false);
 forgetLockedScreen();
 // Another person: their permissions, menus and data load fresh.
 openAfterSignIn(next);
 return 'reloading';
}

/** Only a path on this site (/…): never another site. */
function openAfterSignIn(next?:string):void{
 if(next&&next.startsWith('/')&&!next.startsWith('//'))window.location.assign(next);
 else window.location.reload();
}
