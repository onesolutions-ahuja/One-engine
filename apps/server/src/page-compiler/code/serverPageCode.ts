import {codeBody,type PageCode} from './pageCode.js';
import {checkScriptCode} from '../../system-support/script-check.js';
import {legacyHost,runLegacyAction,runLegacyValue,runLegacyValues,type LegacyAnswer} from '../../system-support/legacy-isolate.js';
import type {PageValueRules} from './pageValueRules.js';

/**
 * The SERVER's copy of the page code — the half that needs the server, and only that half.
 *
 * It lives beside pageCode.ts instead of in it because the browser bundle loads pageCode.ts
 * (the Page Builder's code editor converts formulas in the browser). isolated-vm, esbuild and
 * node-gyp-build must not be reachable from anything the web app imports: this file is
 * imported by pageScriptService.ts and page-code-runtime.ts, never by the web app.
 */
export type ServerPageCode={
 actions:Record<string,{data:boolean;reads:string[];writes:string[];ui:string[];run:(scope:unknown)=>Promise<void>}>;
 recordSets:Array<{key:string;object:string;parent?:{key:string;field:string};fields?:string[];
  /** The criteria's own code: what they read besides records (typed values, page state). */
  text?:string;criteria:(scope:unknown)=>Array<[string,unknown]>|Record<string,unknown>}>;
 /** The criteria of several of `recordSets` (by position), worked out together in one isolate.
  * Absent (a hand-made page code, a test): each set's own `criteria` is asked. */
 criteriaOf?:(scope:unknown,positions:readonly number[])=>Promise<LegacyAnswer[]>;
 /** Page values the server keeps itself (page-session-values.ts); absent = the device's values are used. */
 values?:PageValueRules;
};
/** The server's own copy of the page code (built from the saved page, never from the browser). */
export function serverPageCode(code:PageCode,values?:PageValueRules):ServerPageCode{
 const body=codeBody(code,false);
 // This is NOT tenant text: every formula was compiled to a tree first, every name is checked
 // against a strict pattern and every literal goes through JSON.stringify, so a formula can
 // only ever become a string or a number here. `checkScriptCode` is the proof of that, run at
 // every build (it parses the code, so a piece that is not valid JavaScript refuses the build
 // too): a name or a member read that could reach the server (process, constructor, a computed
 // key) refuses it instead of running in it.
 checkScriptCode('('+body+')','server page code');
 // The object is made INSIDE a V8 isolate (legacy-isolate.ts): F, O and `$` are built in
 // there, so the code never holds a host value. What comes back are the names the runtime
 // calls (an action, a record set's criteria), each one run in that isolate.
 const source='var __une_page = ('+body+');';
 const at=(key:string)=>'__une_page.actions['+JSON.stringify(key)+']';
 const actions:ServerPageCode['actions']={};
 for(const action of code.actions)
  actions[action.key]={data:action.data,reads:action.reads,writes:action.writes,ui:action.ui,
   run:(scope:unknown)=>runLegacyAction({code:source,entry:at(action.key)+'.run',
    host:legacyHost(scope),filename:'server page code'}) as Promise<void>};
 const recordSets=code.recordSets.map((set,index)=>({key:set.key,object:set.object,
  ...(set.parent?{parent:set.parent}:{}),...(set.fields?{fields:set.fields}:{}),text:set.criteria.map(item=>item.js).join(' '),
  criteria:(scope:unknown)=>runLegacyValue({code:source,entry:'__une_page.recordSets['+index+'].criteria',
   host:legacyHost(scope),filename:'server page code'}) as Array<[string,unknown]>}));
 const criteriaOf=(scope:unknown,positions:readonly number[])=>runLegacyValues({code:source,host:legacyHost(scope),
  filename:'server page code',entries:positions.map(at=>'__une_page.recordSets['+at+'].criteria')});
 return {actions,recordSets,criteriaOf,...(values?{values}:{})};
}
