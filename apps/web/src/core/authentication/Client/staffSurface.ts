import {apiRequest} from './authClient';
import {getAuthenticatedFormulaBindingContext} from '../../components/RegisteredComponent/fieldExpressionRuntime';

/** Moving between Setup and an app without a page load, while somebody works in the app with a PIN:
 * the page is loaded again, so Setup opens as the login and the app as the person of the PIN. */
export function reloadForStaff(fromSetup:boolean,toSetup:boolean):void{
 if(fromSetup===toSetup)return;
 if(toSetup){if(getAuthenticatedFormulaBindingContext()?.user?.StaffId)window.location.reload();return;}
 void apiRequest<{user?:{staffId?:string}}>('/auth/me').then(({user})=>{if(user?.staffId)window.location.reload();}).catch(()=>undefined);
}
