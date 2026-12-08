/**
 * A page's server actions, made lean once they are written (the code itself is read, never the
 * names the builder gave anything):
 *
 *  - a loop that only updates (or only creates) one record per row is ONE batch call:
 *      for (const l of rows) { await db.update("X", field(l, "Id"), {…}); }
 *      -> await db.updateMany("X", rows.map((l) => ({ id: field(l, "Id"), values: {…} })));
 *  - a read made twice with the same words (db.get / list / count / sum…) in one action is made
 *    once: the action reads through `remembered(db)`, which keeps each answer until the action
 *    writes to that Object;
 *  - steps that several actions repeat word for word (recalculating a cart's totals) are ONE
 *    shared function of the page, called by each.
 */

/** Where a string, template or comment that starts at `at` ends (the index after it). */
function skipLiteral(code:string,at:number):number{
 const char=code[at];
 if(char==='"'||char==="'"){
  let index=at+1;
  while(index<code.length&&code[index]!==char){if(code[index]==='\\')index++;index++;}
  return index+1;
 }
 if(char==='`'){
  let index=at+1;
  while(index<code.length&&code[index]!=='`'){
   if(code[index]==='\\'){index+=2;continue;}
   if(code[index]==='$'&&code[index+1]==='{'){index=closeOf(code,index+1)+1;continue;}
   index++;
  }
  return index+1;
 }
 if(char==='/'&&code[at+1]==='/'){const end=code.indexOf('\n',at);return end<0?code.length:end;}
 if(char==='/'&&code[at+1]==='*'){const end=code.indexOf('*/',at+2);return end<0?code.length:end+2;}
 return at+1;
}
const literalStart=(code:string,at:number):boolean=>{
 const char=code[at];
 return char==='"'||char==="'"||char==='`'||(char==='/'&&(code[at+1]==='/'||code[at+1]==='*'));
};
/** The index of the bracket that closes the one at `open`. */
export function closeOf(code:string,open:number):number{
 let depth=0;
 for(let at=open;at<code.length;at++){
  if(literalStart(code,at)){at=skipLiteral(code,at)-1;continue;}
  const char=code[at];
  if(char==='('||char==='['||char==='{')depth++;
  else if(char===')'||char===']'||char==='}'){depth--;if(depth===0)return at;}
 }
 return code.length-1;
}

/** The statements of a block's body, each whole (an if keeps its else, a try its catch). */
export function statementsOf(body:string):string[]{
 const out:string[]=[];
 let start=0,depth=0;
 const push=(end:number)=>{const text=body.slice(start,end).trim();if(text)out.push(text);start=end;};
 for(let at=0;at<body.length;at++){
  if(literalStart(body,at)){at=skipLiteral(body,at)-1;continue;}
  const char=body[at];
  if(char==='('||char==='['||char==='{')depth++;
  else if(char===')'||char===']'||char==='}'){
   depth--;
   if(depth===0&&char==='}'){
    const rest=body.slice(at+1);
    const next=/^\s*([A-Za-z]+|[;,).])/.exec(rest)?.[1]??'';
    // `} else`, `} catch`, `} finally`, `});`, `},`: the statement goes on.
    if(['else','catch','finally',';',',',')','.'].includes(next))continue;
    // A block ends a statement only when the statement started as one (if, for, while, try…).
    const head=body.slice(start,at).trimStart();
    if(/^(?:if|for|while|do|try|switch)\b|^\{/.test(head))push(at+1);
   }
  }else if(char===';'&&depth===0)push(at+1);
 }
 push(body.length);
 return out;
}

/** The identifiers a piece of code names (not a property after a dot, not an object key). */
function namesIn(code:string):Set<string>{
 const names=new Set<string>();
 let at=0;
 while(at<code.length){
  if(literalStart(code,at)){
   // A template's own expressions name things too.
   if(code[at]==='`'){
    const end=skipLiteral(code,at);
    // Each ${…} of the template, whole (it may hold braces and templates of its own).
    for(let index=at+1;index<end-1;index++){
     if(code[index]==='\\'){index++;continue;}
     if(code[index]==='$'&&code[index+1]==='{'){
      const close=closeOf(code,index+1);
      for(const name of namesIn(code.slice(index+2,close)))names.add(name);
      index=close;
     }
    }
    at=end;continue;
   }
   at=skipLiteral(code,at);continue;
  }
  const match=/^[A-Za-z_$][\w$]*/.exec(code.slice(at));
  if(match){
   const before=code.slice(0,at).trimEnd();
   const after=code.slice(at+match[0].length).trimStart();
   const isKey=after.startsWith(':')&&/[{,]$/.test(before);
   if(!before.endsWith('.')&&!isKey)names.add(match[0]);
   at+=match[0].length;continue;
  }
  at++;
 }
 return names;
}
const declaredIn=(code:string):Set<string>=>new Set([...code.matchAll(/\b(?:const|let|var)\s+(?:\{([^}]*)\}|([A-Za-z_$][\w$]*))/g)]
 .flatMap(match=>match[1]?match[1].split(',').map(part=>part.split(':').pop()!.trim()).filter(Boolean):[match[2]!]));

/* ---------- a loop of single writes -> one batch call ---------- */

/** `for (const x of rows) { await db.update(…); }` -> `await db.updateMany(…)`, in any block. */
export function batchLoops(code:string):string{
 return code.includes('for (const ')?rewriteLoops(code):code;
}
function rewriteLoops(code:string):string{
 let out='',at=0;
 const loop=/for \(const ([A-Za-z_$][\w$]*) of /g;
 for(let match=loop.exec(code);match;match=loop.exec(code)){
  const head=match.index;
  if(head<at)continue;
  const open=head+'for '.length;
  const close=closeOf(code,open);
  const iterable=code.slice(match.index+match[0].length,close).trim();
  const bodyOpen=code.indexOf('{',close);
  if(bodyOpen<0||code.slice(close+1,bodyOpen).trim())continue;
  const bodyClose=closeOf(code,bodyOpen);
  const body=code.slice(bodyOpen+1,bodyClose);
  const steps=statementsOf(body);
  const one=steps.length===1?steps[0]!.replace(/;$/,''):'';
  const call=/^await db\.(update|create)\(/.exec(one);
  const args=call?splitArguments(one.slice(call[0].length-1)):null;
  const name=match[1]!;
  // Only a write whose words read nothing but the row and plain values: no other await in it.
  const rewritten=call&&args&&!/\bawait\b/.test(one.slice(call[0].length))
   &&((call[1]==='update'&&args.length===3)||(call[1]==='create'&&args.length===2))
   ?'await db.'+call[1]+'Many('+args[0]+', ('+iterable+').map(('+name+') => '
     +(call[1]==='update'?'({ id: '+args[1]+', values: '+args[2]+' })':'('+args[1]+')')+'));'
   :null;
  if(!rewritten)continue;
  out+=code.slice(at,head)+rewritten;
  at=bodyClose+1;
  loop.lastIndex=at;
 }
 return out+code.slice(at);
}
/** The arguments of a call `( a, b, c )`, each whole, or null when it is not one call. */
function splitArguments(call:string):string[]|null{
 if(!call.startsWith('('))return null;
 const close=closeOf(call,0);
 if(close!==call.length-1)return null;
 const inner=call.slice(1,-1);
 const out:string[]=[];
 let start=0,depth=0;
 for(let at=0;at<inner.length;at++){
  if(literalStart(inner,at)){at=skipLiteral(inner,at)-1;continue;}
  const char=inner[at];
  if(char==='('||char==='['||char==='{')depth++;
  else if(char===')'||char===']'||char==='}')depth--;
  else if(char===','&&depth===0){out.push(inner.slice(start,at).trim());start=at+1;}
 }
 out.push(inner.slice(start).trim());
 return out.filter(Boolean);
}

/* ---------- the same read twice in one action -> read once ---------- */

const READ=/\bdb\.(get|list|count|sum|average|min|max)\(/g;
/**
 * An action that makes the same read twice (the same words) reads through `remembered(db)`:
 * each answer is kept until the action writes to that Object, so it is read once.
 */
export function rememberReads(code:string):string{
 const seen=new Map<string,number>();
 for(const match of code.matchAll(READ)){
  const open=match.index!+match[0].length-1;
  // The same words, however they were spaced or quoted.
  const text=code.slice(match.index!,closeOf(code,open)+1).replace(/\s+/g,'').replace(/'/g,'"');
  seen.set(text,(seen.get(text)??0)+1);
 }
 if(![...seen.values()].some(count=>count>1))return code;
 // Every call of the action goes through the remembering db, so its writes clear what it kept.
 return code.replace(/(=> \{\n)/,'$1    db = remembered(db);\n');
}

/* ---------- the same steps in several actions -> one shared function ---------- */

/** One action: its key, its whole code, and the statements of its body. */
type Action={key:string;code:string;head:string;steps:string[];tail:string};

function actionOf(key:string,code:string):Action|null{
 const open=code.indexOf('=> {');
 if(open<0)return null;
 const close=closeOf(code,open+3);
 const steps=statementsOf(code.slice(open+4,close));
 return {key,code,head:code.slice(0,open+4),steps,tail:code.slice(close)};
}

/** Globals and the scope every action has: a shared function may name them. */
const KNOWN=new Set(['db','input','scope','await','async','const','let','var','if','else','for','of','in',
 'while','return','true','false','null','undefined','new','typeof','instanceof','Math','String','Number',
 'Boolean','JSON','Object','Array','Date','Error','Promise','Set','Map','isNaN','isFinite','parseFloat',
 'parseInt','try','catch','finally','throw','break','continue','switch','case','default','do','void',
 'this','NaN','Infinity','encodeURIComponent','decodeURIComponent']);

/**
 * The steps several actions repeat word for word, each run of them one shared function of the
 * page: the longest run first, at least two steps or one big one, naming only what every action
 * has (its db and its scope) and declaring nothing the action reads after it.
 */
export function sharedSteps(entries:ReadonlyArray<{key:string;code:string}>,scopeNames:ReadonlySet<string>):
 {entries:Array<{key:string;code:string}>;functions:string[]}{
 const actions=entries.map(entry=>actionOf(entry.key,entry.code));
 const functions:string[]=[];
 const usedNames=new Set<string>();
 /**
  * The values the steps read from the action, as parameters (a record it read, a list, a total),
  * or null when the steps cannot stand alone (they return, or read something else of it).
  */
 const usable=(steps:string[],action:Action,from:number):Array<[string,string]>|null=>{
  const text=steps.join('\n');
  if(/\breturn\b|\bbreak\b|\bcontinue\b|\bdb = /.test(text))return null;
  const declared=declaredIn(text);
  const before=action.steps.slice(0,from).filter(step=>!step.includes('actionScope(')).join('\n');
  const params:Array<[string,string]>=[];
  for(const name of namesIn(text)){
   if(declared.has(name)||KNOWN.has(name))continue;
   const read=new RegExp('\\bconst\\s+'+name+'\\s*=\\s*await db\\.(get|list|count|sum|average|min|max)\\(').exec(before);
   if(read){
    // A value the steps change cannot be handed over: the action would not see the change.
    if(new RegExp('(?<![=!<>])\\b'+name+'\\s*=(?!=)').test(text))return null;
    params.push([name,read[1]==='get'?'Row':read[1]==='list'?'Row[]':'number']);
    continue;
   }
   if(declaredIn(before).has(name)||!scopeNames.has(name))return null;
  }
  // What the steps declare must not be read after them.
  const after=namesIn(action.steps.slice(from+steps.length).join('\n'));
  if([...declared].some(name=>after.has(name)))return null;
  return params.sort(([a],[b])=>a<b?-1:a>b?1:0);
 };
 for(let rounds=0;rounds<20;rounds++){
  // The longest run of steps found word for word in two actions or more.
  let best:{steps:string[];users:Array<{action:Action;at:number}>;params:Array<[string,string]>}|null=null;
  const list=actions.filter((action):action is Action=>Boolean(action));
  const where=new Map<string,Array<{action:Action;at:number}>>();
  for(const action of list)action.steps.forEach((step,at)=>{
   if(!step.includes('actionScope(')&&!step.startsWith('return {effects}'))
    where.set(step,[...(where.get(step)??[]),{action,at}]);
  });
  const sizeOf=(steps:string[])=>steps.join('\n').length;
  for(const places of where.values()){
   if(places.length<2)continue;
   for(const first of places)for(const second of places){
    if(first.action===second.action)continue;
    // As far as the two actions say the same thing.
    let length=0;
    while(first.at+length<first.action.steps.length&&second.at+length<second.action.steps.length
     &&first.action.steps[first.at+length]===second.action.steps[second.at+length]
     &&!first.action.steps[first.at+length]!.startsWith('return {effects}'))length++;
    for(let end=length;end>0;end--){
     const run=first.action.steps.slice(first.at,first.at+end);
     const size=sizeOf(run);
     if((run.length<2&&size<240)||(best&&size<=sizeOf(best.steps)))break;
     const users:Array<{action:Action;at:number}>=[];
     let params:Array<[string,string]>|null=null;
     for(const place of places){
      if(users.some(user=>user.action===place.action))continue;
      if(!run.every((step,offset)=>place.action.steps[place.at+offset]===step))continue;
      const given=usable(run,place.action,place.at);
      // Every action hands over the same values, of the same kind.
      if(!given||(params&&JSON.stringify(params)!==JSON.stringify(given)))continue;
      params=given;
      users.push(place);
     }
     if(users.length>=2){best={steps:run,users,params:params??[]};break;}
    }
   }
  }
  if(!best)break;
  const names=[...namesIn(best.steps.join('\n'))].filter(name=>scopeNames.has(name)).sort();
  const written=/await db\.(update|create|remove)(?:Many)?\("([A-Za-z][A-Za-z0-9_]*)"/.exec(best.steps.join('\n'));
  const base=written?(written[1]==='create'?'create':written[1]==='remove'?'remove':'update')+written[2]:'sharedSteps';
  let name=base,count=2;
  while(usedNames.has(name))name=base+String(count++);
  usedNames.add(name);
  functions.push('/** Steps '+best.users.map(user=>user.action.key).join(', ')+' share, written once. */',
   'export async function '+name+'(db: ServerDb, scope: ActionScope'
    +best.params.map(([param,type])=>', '+param+': '+type).join('')+'): Promise<void> {',
   ...(names.length?['  const { '+names.join(', ')+' } = scope;']:[]),
   ...best.steps.map(step=>'  '+step.split('\n').join('\n  ')),'}','');
  for(const user of best.users)
   user.action.steps.splice(user.at,best.steps.length,'await '+name+'(db, scope'
    +best.params.map(([param])=>', '+param).join('')+');');
 }
 return {entries:actions.map((action,index)=>action?{key:action.key,code:action.head+'\n    '
  +action.steps.map(step=>step.replace(/^const \{([^}]*)\} = actionScope\(db, input\);$/,
   'const scope = actionScope(db, input);\n    const {$1} = scope;')).join('\n    ')+'\n  '+action.tail}
  :entries[index]!),functions};
}
