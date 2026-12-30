/**
 * The platform (Setup, connecting an app) always works as the login; a till PIN counts only inside
 * apps. Requests from a platform page say so, and the server then leaves the PIN out.
 */
export function isPlatformPath(pathname:string):boolean{
 const base=(import.meta.env?.BASE_URL??'').replace(/\/$/,'');
 const path=base&&pathname.startsWith(base+'/')?pathname.slice(base.length):pathname;
 return ['/','/login','/oauth/authorize'].includes(path)||path==='/une/setup'||path.startsWith('/une/setup/');
}
export const platformHeaders=():Record<string,string>=>
 typeof window!=='undefined'&&isPlatformPath(window.location.pathname)?{'X-Une-Platform':'1'}:{};
