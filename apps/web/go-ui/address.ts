/**
 * A GO app is the live UI at another address: /<app>_go/ (or its own domain) instead of the app's
 * live address. The live UI reads and writes its address in many places. None of them is changed:
 * the GO build (vite.go.config.ts) sends each one here, where the two addresses are exchanged.
 * So the UI always sees the address it knows, and the browser stays on the GO app.
 */
import {appRoutePath} from '../src/core/workspace/Navigation/appRouting';
import {whenQuiet} from './quiet';

/** The real address: the build rewrites the spelled-out form, also in this file. */
const real=window.location;
export const goApp=document.documentElement.dataset.goApp??'';
/** "/<app>_go", or '' when the app has a domain of its own. */
const base=/^\/[A-Za-z][A-Za-z0-9_]*_go(?=\/|$)/.exec(real.pathname)?.[0]??'';
const home=appRoutePath({kind:'app-home',appId:goApp});
/** Addresses that belong to this app: its pages, records, sign-in, paired screens and guests. */
const OWN=new RegExp('^/(?:login|display|privacy|terms|guest/[^/]+|une/apps/'+goApp+'/.*|une/[ro]/.*)/?$','i');

/** The address the live UI would see here. */
export function livePath(path=real.pathname):string{
 const rest=base&&path.startsWith(base)?path.slice(base.length):path;
 return rest===''||rest==='/'||rest==='/index.html'?home:rest;
}
/** Where a live address is in this app; another app's address, or another site's, is left as it is. */
export function goAddress(address:string|URL):string{
 const url=new URL(String(address),real.origin+livePath());
 if(url.origin!==real.origin)return String(address);
 const path=url.pathname.replace(/(.)\/$/,'$1');
 const place=path.toLowerCase()===home.toLowerCase()?base+'/':OWN.test(path)?base+path:url.pathname;
 return place+url.search+url.hash;
}
/** After signing in here the person stays in this app, whatever their usual start page is. */
function leave(address:string|URL):string{
 const target=goAddress(address);
 return /^\/login\/?$/.test(livePath())&&base&&!target.startsWith(base+'/')?base+'/':target;
}

const history=window.history,push=history.pushState.bind(history),replace=history.replaceState.bind(history);
// Addresses given as this page's own (login, dialogs) are already right: they start with the base.
const own=(address:string|URL|null|undefined)=>address===null||address===undefined||(base&&String(address).startsWith(base+'/'))
 ?address:goAddress(address);
history.pushState=(state,title,address)=>push(state,title,own(address));
history.replaceState=(state,title,address)=>replace(state,title,own(address));
const open=window.open.bind(window);
window.open=(address,target,features)=>open(address?goAddress(address):address,target,features);

/** What the GO build writes in place of window.location.pathname, .assign and .replace. */
declare global{interface Window{__go:{readonly path:string;
 /** Where this app's own files are. */
 readonly files:string;
 /** Every page, tab and popup of the app is built, out of sight, once it has opened. */
 readonly keepsReady:true;
 /** Work for when nobody uses the screen (quiet.ts). */
 readonly whenQuiet:typeof whenQuiet;assign(address:string|URL):void;replace(address:string|URL):void;address(address:string|URL):string}}}
window.__go={get path(){return livePath();},files:base+'/',keepsReady:true,whenQuiet,address:goAddress,
 assign:address=>real.assign(leave(address)),
 replace:address=>real.replace(leave(address))};
