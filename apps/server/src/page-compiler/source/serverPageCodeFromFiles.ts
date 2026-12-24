import {build,type Plugin} from 'esbuild';
import type {PageCode} from '../code/pageCode.js';
import type {ServerPageCode} from '../code/serverPageCode.js';
import {flatEntries,readNames} from './pageCodeNames.js';
import {loadIsolatedModule} from '../../system-support/legacy-isolate.js';
import {checkScriptCode} from '../../system-support/script-check.js';

/**
 * A page's .actions.ts and .data.ts (and any of the page's own files they import) -> the code
 * the SERVER runs for that page: the same files the device runs. These files are written by
 * publishing, or edited by the people who run the server (the code folder on the server);
 * tenants change pages only in Page Builder.
 *
 * An action may use the record API ($.getRecord, $.create, $.update, …: access checks,
 * history and live updates included) or plain SQL with $.sql(text, params) inside the
 * action's one transaction.
 */
const SAFE_PAGE=/^[A-Za-z0-9_.-]{1,120}$/;

function filesPlugin(files:Record<string,string>):Plugin{
 const EXTENSIONS=['','.ts','.tsx','.js'];
 return {name:'une-page-files',setup(on){
  on.onResolve({filter:/^@une\/formula-library$/},()=>({path:'formula-library',namespace:'une-global'}));
  on.onLoad({filter:/.*/,namespace:'une-global'},()=>({loader:'js',contents:'export const {F,O} = une_formula_library;'}));
  on.onResolve({filter:/^\.\//},args=>{
   const name=args.path.slice(2);
   const found=EXTENSIONS.map(ext=>name+ext).find(candidate=>Object.prototype.hasOwnProperty.call(files,candidate));
   return found?{path:found,namespace:'page'}:{errors:[{text:'Not a file of this page: '+args.path}]};
  });
  on.onResolve({filter:/.*/},args=>({errors:[{text:'Server page code can import only the page\'s own files and @une/formula-library: '+args.path}]}));
  on.onLoad({filter:/.*/,namespace:'page'},args=>({loader:args.path.endsWith('.tsx')?'tsx':'ts',contents:files[args.path],resolveDir:'/'}));
 }};
}

/** Bundle a page's server files (its own .actions.ts / .data.ts and what they import). */
async function bundleFiles(files:Record<string,string>,pageApi:string):Promise<string>{
 if(!SAFE_PAGE.test(pageApi))throw new Error('Page name is not file safe: '+pageApi);
 const entry="export {actions} from './"+pageApi+".actions';\nexport {recordSets} from './"+pageApi+".data';\n";
 const result=await build({stdin:{contents:entry,sourcefile:'server-entry.ts',loader:'ts',resolveDir:'/'},
  bundle:true,write:false,format:'cjs',platform:'neutral',target:'es2022',logLevel:'silent',
  jsx:'transform',jsxFactory:'__une_h',plugins:[filesPlugin(files)]});
 return result.outputFiles[0].text;
}

/**
 * SAVE TIME: the files are bundled and the result is CHECKED, never run.
 *
 * Writing a page's code is writing a server program; saving it must not execute it. A tenant's
 * text is checked by the same acorn pass the runtime uses (no `process`, no `constructor`, no
 * built member key, no `__une_` name), and anything that would reach the server is refused here
 * — before a version is recorded.
 */
export async function checkServerPageFiles(files:Record<string,string>,pageApi:string):Promise<{codeText:string}>{
 const codeText=await bundleFiles(files,pageApi);
 checkScriptCode(codeText,'page code');
 return {codeText};
}

/** Build and load the server copy of a page from its files. Throws when the code does not build. */
export async function serverCodeFromFiles(files:Record<string,string>,pageApi:string):Promise<{serverCode:ServerPageCode;
 actions:PageCode['actions'];codeText:string}>{
 const codeText=await bundleFiles(files,pageApi);
 // Checked and loaded in a V8 isolate: the formula library is built in there, and every step
 // the code takes is run by the server, in the caller's transaction (legacy-isolate.ts).
 const loaded=await loadIsolatedModule(codeText,'page code');
 // Grouped by component name ({ pay: { click: {…} } }); older files are flat ("<id>:click").
 const raw=flatEntries<Record<string,unknown>>(loaded.actions,readNames(files['manifest.json']));
 const sets=loaded.recordSets as unknown as ServerPageCode['recordSets'];
 const list=(value:unknown)=>Array.isArray(value)?value.map(String):[];
 const serverActions:ServerPageCode['actions']={};
 const actions:PageCode['actions']=[];
 for(const {runtimeKey:key,componentId,part,entry:entryValue} of raw){
  if(!entryValue||typeof entryValue.run!=='function')continue;
  const action={data:entryValue.data===true,reads:list(entryValue.reads),writes:list(entryValue.writes),ui:list(entryValue.ui),
   run:(scope:unknown)=>(entryValue.run as (s:unknown)=>Promise<void>)(scope)};
  serverActions[key]=action;
  actions.push({key,componentId:String(entryValue.component??componentId),event:String(entryValue.event??part),
   objectApiName:'',js:String(entryValue.js??entryValue.run),data:action.data,reads:action.reads,
   writes:action.writes,ui:action.ui});
 }
 return {serverCode:{actions:serverActions,recordSets:sets,criteriaOf:loaded.criteriaOf},actions,codeText};
}
