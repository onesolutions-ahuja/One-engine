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
export async function staffSignIn(userId:string,secret:string):Promise<void>{
 if(!userId)throw Error('Pick a person first');
 if(!secret)throw Error('Enter the PIN or password');
 let session:{access_token:string};
 try{
  session=await apiRequest<{access_token:string}>('/me/staff-signin',
   {method:'POST',body:JSON.stringify({userId,secret})});
 }catch(error){
  if(error instanceof ApiRequestError&&error.status===401)throw Error('Wrong PIN or password');
  if(error instanceof ApiRequestError&&error.status===423)throw Error('Too many wrong tries. Try again in 15 minutes');
  if(error instanceof ApiRequestError&&error.status===403)throw Error(error.message||'This person cannot sign in here');
  throw error;
 }
 const before=currentSessionUserId();
 if(before&&before!==userId)stashTillWork(before);
 setAccessToken(session.access_token);setSessionUserId(userId);
 restoreTillWork(userId);setActiveTillUser(userId);setTillLocked(false);
 forgetLockedScreen();
 window.location.reload();
}
