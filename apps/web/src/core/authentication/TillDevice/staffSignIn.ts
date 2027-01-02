import {apiRequest,ApiRequestError,currentSessionUserId,setAccessToken,setSessionUserId} from '../Client/authClient';
import {getAuthenticatedFormulaBindingContext} from '../../components/RegisteredComponent/fieldExpressionRuntime';
import {refreshPermissions} from '../../pages/PageRuntime/permissionRefresh';
import {forgetLockedScreen} from '../../pages/PageRuntime/screenFormula';
import {noteSignIn} from '../../pages/PageRuntime/readyScreens';
import {restoreTillWork,setActiveTillUser,setTillLocked,stashTillWork} from './tillDevice';

/**
 * SIGNIN(UserId, PinOrPassword): another person of the same shop takes over this device
 * (a Page Builder lock page). The server checks the PIN or password (lockout after wrong
 * tries) and starts that person's own session; nothing secret is kept here. The open sale
 * of the person before is put aside for them, the new person's own work comes back, and the
 * page reloads so everything runs with the new person's permissions.
 */
/**
 * next: where a reload would land (SIGNIN's Page, page-encoded by the caller:
 * /quidtill?page=<page>, never bare /quidtill, which reopens the start/login page
 * and loops the PIN prompt); else this page reloads.
 * opensNext: the caller opens SIGNIN's Page itself, in-app by page identity (no
 * reload). That holds for both paths: a Staff Member PIN (same session, only who
 * is working changes) returns 'staff', and a full sign-in (new token) returns
 * 'user' after the signed-in details (@ThisTenant.User.*) are read again with the
 * new token. If that read fails, it falls back to reloading `next`.
 */
export async function staffSignIn(userId:string,secret:string,next?:string,opensNext=false):Promise<'staff'|'user'|'reloading'>{
 if(!userId)throw Error('Pick a person first');
 if(!secret)throw Error('Enter the PIN or password');
 let session:{access_token?:string;staff?:{id:string;name:string;userId?:string}};
 try{
  session=await apiRequest<{access_token?:string;staff?:{id:string;name:string;userId?:string}}>('/me/staff-signin',
   {method:'POST',body:JSON.stringify({userId,secret})});
 }catch(error){
  if(error instanceof ApiRequestError&&error.status===401)throw Error('Wrong PIN or password');
  if(error instanceof ApiRequestError&&error.status===423)throw Error('Too many wrong tries. Try again in 15 minutes');
  if(error instanceof ApiRequestError&&error.status===403)throw Error(error.message||'This person cannot sign in here');
  throw error;
 }
 noteSignIn();
 // A Staff Member: the same token goes on, but they work as their own user, whoever is signed in.
 if(session.staff){
  if(session.staff.userId)setSessionUserId(session.staff.userId);
  setTillLocked(false);forgetLockedScreen();
  if(opensNext){
   // The same person unlocking: the page has their details already, so it opens at once. They are
   // read again behind it, and a right changed meanwhile redraws the page (the server checks each save).
   if(samePerson(session.staff)){void refreshPermissions();return 'staff';}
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
 if(opensNext){
  // Open SIGNIN's Page in-app with the new token: read the signed-in details again
  // so formulas run as this person; the page itself loads its data fresh. A reload
  // to bare /quidtill would drop the page and loop back to the PIN prompt.
  try{await apiRequest('/auth/me');return 'user';}catch{/* reload below */}
 }
 // No page to open in-app (or the read above failed): reload, landing on `next`.
 openAfterSignIn(next);
 return 'reloading';
}

/** Are the signed-in details here (the last /auth/me) those of this Staff Member? */
function samePerson(staff:{id:string;userId?:string}):boolean{
 const user=getAuthenticatedFormulaBindingContext()?.user;
 return Boolean(staff.id&&staff.userId&&user?.StaffId===staff.id&&user.Id===staff.userId);
}

/** Only a path on this site (/…): never another site. */
function openAfterSignIn(next?:string):void{
 if(next&&next.startsWith('/')&&!next.startsWith('//'))window.location.assign(next);
 else window.location.reload();
}
