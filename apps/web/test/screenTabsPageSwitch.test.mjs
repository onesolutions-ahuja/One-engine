/** Two pages with a MultiPage of the same name (sign-in and the till page): what one was asked never opens a tab of the other. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../src/core/pages/PageRuntime/multiPageScreens.ts',import.meta.url),'utf8');
test('the tabs asked of a page are kept with that page',async()=>{
 let React,Server;
 try{React=(await import('react')).default;Server=await import('react-dom/server');}catch{return;}
 assert.ok(React&&Server);
 const {useScreenTabs}=await import('../src/core/pages/PageRuntime/multiPageScreens.ts');
 // One view that goes from the sign-in page to the till page within a render, as when that page is already here.
 globalThis.window={location:{pathname:'/quidtill_go/login',search:'',origin:'http://till'},
  sessionStorage:(items=>({getItem:key=>items.get(key)??null,setItem:(key,value)=>items.set(key,value),removeItem:key=>items.delete(key)}))
   (new Map([['md.page.tab:login',JSON.stringify({smartmultipage1:1})]]))};
 const seen=[];
 function View(){
  const [page,setPage]=React.useState('login');
  const tabs=useScreenTabs(page);
  seen.push([page,Object.keys(tabs).join()]);
  if(page==='login')setPage('till');
  return null;
 }
 try{Server.renderToString(React.createElement(View));}finally{delete globalThis.window;}
 assert.deepEqual(seen,[['login','smartmultipage1'],['till','']]);
 assert.match(source,/asked\.page===pageApiName\?asked\.tabs:NO_TABS/);
});
