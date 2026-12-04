/**
 * VB-style action code -> the action formula the engine already runs.
 *
 * The Code Editor saves what the builder typed (the code) and, beside it, the action formula
 * made from it here. The page compiler, the runtime and every check keep reading that formula,
 * so nothing new runs a page. Each VB line becomes one existing step:
 *
 *   If c Then … ElseIf c Then … Else … End If   ->  IF(c, …, IF(c, …, …))
 *   For Each x In <what FOREACH takes> … Next   ->  FOREACH(<what>, AS(x), …)
 *   For i = 1 To n … Next                       ->  LOOP(n, AS(i), …)   (i is i.Index inside)
 *   Dim x = GETRECORD(…) / CREATERECORD(…)      ->  GETRECORD(…, AS(x))
 *   Dim x = value / x = value                    ->  LET(x, value)
 *   Do While c … Loop / Do Until c … Loop        ->  WHILE(c, …) / WHILE(NOT(c), …)
 *   Do … Loop While c / Loop Until c, While c … Wend  (same, the Do … Loop forms run once first)
 *   FORMULA(<any action formula>)               ->  that formula, unchanged
 *   any other line (FLOW(…), SCREEN(…), @ThisPage.Box.Value = …)  ->  that step
 *   Exit For / Exit Do / Exit Sub                ->  EXITLOOP() / EXITSUB()
 *   MsgBox "text"                                 ->  INFOSCREEN("text")
 *   If MsgBox("Sure?", vbYesNo) = vbYes Then … Else … End If  ->  CONFIRMSCREEN("Sure?", …, …)
 *   UCase(…), LCase(…), CStr(…), Val(…), Replace(…), IsEmpty(…), Now, True …  ->  UPPER, LOWER, TEXT, VALUE, SUBSTITUTE, ISBLANK, NOW(), TRUE
 *   MySub / Call MySub  (a Sub of the page's General code)  ->  that Sub's steps, in place
 *   ' comment, Sub / End Sub lines              ->  ignored
 * Several steps in one block run in order: ACTIONS(step1, step2, …).
 */
export type VbIssue={line:number;message:string};
/** One step the code made, with the line it came from (Debug checks each one on its own line). */
export type VbStep={line:number;formula:string};
export type VbResult={formula:string;issues:VbIssue[];steps:VbStep[]};

type Line={line:number;text:string};
type Node=
 |{kind:'step';line:number;formula:string}
 |{kind:'if';line:number;branches:{cond:string;line:number;body:Node[]}[];otherwise:Node[]|null}
 |{kind:'foreach';line:number;alias:string;source:string;body:Node[]}
 |{kind:'loop';line:number;alias:string;times:string;body:Node[]}
 |{kind:'while';line:number;cond:string|null;until:boolean;after:boolean;wend?:boolean;body:Node[]};

const NAME=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const DIM_CALLS=new Set(['GETRECORD','CREATERECORD','UPDATERECORD']);
const STATEMENT=/^(?:If|Else\s*If|Else|End|Next|For|Dim|Do|Loop|While|Wend|Exit|Sub|Function|Private|Public|Select|Case)(?:\s|$)/i;
const NOT_YET=/^(Select|Case|End\s+Select|GoTo|ReDim|Set)\b/i;
const NUMBER_TYPES=/^(Integer|Long|Single|Double|Currency|Decimal|Byte|Number)$/i;

/** Walk text outside "…" and '…' strings: calls visit(char, index, depth) for code characters. */
function scan(text:string,visit:(char:string,index:number,depth:number)=>boolean|void):{depth:number;open:boolean}{
 let depth=0,quote='';
 for(let index=0;index<text.length;index++){
  const char=text[index];
  if(quote){
   if(char==='\\'){index++;continue;}
   if(char===quote){if(text[index+1]===quote)index++;else quote='';}
   continue;
  }
  if(char==='"'||char==="'"){quote=char;continue;}
  if(visit(char,index,depth)===true)break;
  if(char==='(')depth++;
  else if(char===')')depth--;
 }
 return {depth,open:Boolean(quote)};
}

/** Lines joined while brackets stay open (a formula over several lines) or the line ends with " _". */
function logicalLines(code:string):{lines:Line[];issues:VbIssue[]}{
 const raw=code.replace(/\r\n?/g,'\n').split('\n');
 const lines:Line[]=[];const issues:VbIssue[]=[];
 let current:Line|null=null;
 const finish=(line:Line)=>{
  const state=scan(line.text,()=>undefined);
  if(state.open)issues.push({line:line.line,message:'A text in quotes is not closed'});
  else if(state.depth>0)issues.push({line:line.line,message:'A bracket ( is not closed'});
  else if(state.depth<0)issues.push({line:line.line,message:'There is an extra closing bracket )'});
  lines.push(line);
 };
 raw.forEach((text,index)=>{
  const trimmed=text.trim();
  // A bracket left open does not swallow the next VB line: that line starts again.
  if(current&&STATEMENT.test(trimmed)){finish(current);current=null;}
  if(!current){
   if(!trimmed||trimmed.startsWith("'")||/^Rem(\s|$)/i.test(trimmed))return;
   current={line:index+1,text:trimmed};
  }else current.text+=' '+trimmed;
  const continued=/\s_$/.test(current.text);
  if(continued){current.text=current.text.replace(/\s_$/,'');return;}
  const state=scan(current.text,()=>undefined);
  if(state.depth>0&&!state.open&&index<raw.length-1)return;
  finish(current);current=null;
 });
 if(current)finish(current);
 return {lines,issues};
}

/** Text before " Else " outside strings and brackets (single-line If … Then … Else …). */
function splitElse(text:string):[string,string|null]{
 let at=-1;
 scan(text,(_char,index,depth)=>{
  if(depth===0&&/^\sElse\s/i.test(text.slice(index,index+6))){at=index;return true;}
  return undefined;
 });
 return at<0?[text,null]:[text.slice(0,at).trim(),text.slice(at+5).trim()];
}

/** The loop counter `i` reads `i.Index` inside LOOP (bare `i` only: not @i, x.i or i.Index). */
function counterReads(formula:string,alias:string):string{
 let out='',last=0;
 const word=new RegExp('^'+alias+'(?![A-Za-z0-9_.])');
 scan(formula,(char,index)=>{
  const before=formula[index-1]??'';
  if(char===alias[0]&&!/[A-Za-z0-9_@.$]/.test(before)&&word.test(formula.slice(index))){
   out+=formula.slice(last,index)+alias+'.Index';last=index+alias.length;
  }
  return undefined;
 });
 return out+formula.slice(last);
}

/** FORMULA(<inside>) when the whole line is that one call. */
function formulaWrapper(text:string):string|null{
 const head=/^FORMULA\s*\(/i.exec(text);
 if(!head)return null;
 let close=-1;
 scan(text,(char,index,depth)=>{if(char===')'&&depth===1){close=index;return true;}return undefined;});
 return close===text.length-1?text.slice(head[0].length,close).trim():null;
}

const stepText=(text:string)=>text.replace(/^=\s*/,'').trim();


/** VB function names -> the engine's (only as calls, outside quotes, never @Object.Field parts). */
const VB_NAMES:Record<string,string>={UCASE:'UPPER',LCASE:'LOWER',CSTR:'TEXT',CINT:'INT',CLNG:'INT',
 CDBL:'VALUE',CSNG:'VALUE',CCUR:'VALUE',VAL:'VALUE',REPLACE:'SUBSTITUTE',ISEMPTY:'ISBLANK',ISNUMERIC:'ISNUMBER',
 LTRIM:'TRIM',RTRIM:'TRIM'};
const BARE_WORDS:Record<string,string>={TRUE:'TRUE',FALSE:'FALSE',NOW:'NOW()',VBNULLSTRING:'""'};
export function vbNames(text:string):string{
 let out='',last=0;
 scan(text,(char,index)=>{
  if(!/[A-Za-z]/.test(char)||/[A-Za-z0-9_@.$]/.test(text[index-1]??''))return undefined;
  const word=/^[A-Za-z][A-Za-z0-9_]*/.exec(text.slice(index))![0];
  const after=text.slice(index+word.length);
  const upper=word.toUpperCase();
  const call=/^\s*\(/.test(after);
  const next=after[0]??'';
  const replacement=call?VB_NAMES[upper]??(upper!==word&&KNOWN_CALLS.test(upper)?upper:undefined)
   :next!=='.'?BARE_WORDS[upper]:undefined;
  if(replacement!==undefined&&replacement!==word){out+=text.slice(last,index)+replacement;last=index+word.length;}
  return undefined;
 });
 return out+text.slice(last);
}
/** Engine functions VB writes in mixed case (Len, Left, Trim, Round …): written in capitals. */
const KNOWN_CALLS=/^(?:LEN|LEFT|RIGHT|MID|TRIM|ABS|ROUND|INT|FORMAT|DAY|MONTH|YEAR|HOUR|MINUTE|SECOND|WEEKDAY|ISNULL|LOWER|UPPER|TEXT|VALUE|FIND|SUBSTITUTE|MAX|MIN|MOD|IF|AND|OR|NOT|ISBLANK|CONCAT|TODAY|NOW|DATE)$/;

/** The parts of a call's inputs at the top level: "a, (b, c), \"d, e\"" -> 3 parts. */
function topParts(text:string):string[]{
 const parts:string[]=[];let start=0;
 scan(text,(char,index,depth)=>{if(char===','&&depth===0){parts.push(text.slice(start,index).trim());start=index+1;}return undefined;});
 parts.push(text.slice(start).trim());
 return parts.filter(part=>part!=='');
}
/** MsgBox inputs -> [message, style]: vbCritical/vbExclamation make the box red ("danger"). */
function msgBoxParts(args:string):{message:string;style:string}{
 const [message='""',...rest]=topParts(args);
 const danger=rest.some(part=>/vbCritical|vbExclamation/i.test(part));
 return {message,style:danger?'"danger"':''};
}
const MSGBOX_LINE=/^MsgBox\s*(?:\((.*)\)|\s(.*))$/i;
const MSGBOX_TEST=/^MsgBox\s*\((.*)\)\s*=\s*(vbYes|vbNo|vbOK|vbCancel)$/i;

export type VbSub={name:string;line:number;body:string;bodyLine:number};
/** Subs of the page's General code: Public Sub Name() … End Sub (Private works the same on this page). */
export function generalSubs(general:string):{subs:VbSub[];issues:VbIssue[]}{
 const subs:VbSub[]=[];const issues:VbIssue[]=[];
 const lines=general.replace(/\r\n?/g,'\n').split('\n');
 let open=null as {name:string;line:number;start:number}|null;
 for(const [index,text] of lines.entries()){
  const trimmed=text.trim();
  const head=/^(?:(?:Public|Private)\s+)?Sub\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:\(\s*\))?$/i.exec(trimmed);
  if(head){
   if(open)issues.push({line:open.line,message:'Sub '+open.name+' has no End Sub'});
   if(subs.some(sub=>sub.name.toLowerCase()===head[1].toLowerCase()))issues.push({line:index+1,message:'There is already a Sub called '+head[1]});
   open={name:head[1],line:index+1,start:index+1};continue;
  }
  if(/^End\s+Sub$/i.test(trimmed)){
   if(!open){issues.push({line:index+1,message:'End Sub without a Sub above it'});continue;}
   subs.push({name:open.name,line:open.line,body:lines.slice(open.start,index).join('\n'),bodyLine:open.start+1});
   open=null;continue;
  }
  if(!open&&trimmed&&!trimmed.startsWith("'"))issues.push({line:index+1,message:'Put this line inside a Sub … End Sub'});
 }
 if(open)issues.push({line:open.line,message:'Sub '+open.name+' has no End Sub'});
 return {subs,issues};
}

export function vbCodeToFormula(code:string,options:{subs?:readonly VbSub[]}={}):VbResult{
 const read=logicalLines(code);
 const issues=read.issues;
 // A line naming a Sub of the General code is replaced by that Sub's lines (shown on the calling line).
 const subs=new Map((options.subs??[]).map(sub=>[sub.name.toLowerCase(),sub]));
 const lines:Line[]=[];
 const expand=(source:Line[],at:number|null,trail:string[])=>{
  for(const item of source){
   const call=/^(?:Call\s+)?([A-Za-z][A-Za-z0-9_]*)\s*(?:\(\s*\))?$/i.exec(item.text);
   const sub=call?subs.get(call[1].toLowerCase()):undefined;
   const line=at??item.line;
   if(!sub){lines.push({line,text:item.text});continue;}
   if(trail.includes(sub.name.toLowerCase())){issues.push({line,message:'Sub '+sub.name+' calls itself'});continue;}
   expand(logicalLines(sub.body).lines,line,[...trail,sub.name.toLowerCase()]);
  }
 };
 expand(read.lines,null,[]);
 const root:Node[]=[];
 type Open={node:Node&{kind:'if'|'foreach'|'loop'|'while'};body:Node[]};
 const stack:Open[]=[];
 const body=()=>stack.length?stack[stack.length-1].body:root;
 const dims=new Set<string>();
 const records=new Set<string>();
 const issue=(line:number,message:string)=>{issues.push({line,message});};
 const step=(line:number,text:string):Node|null=>{
  let match:RegExpExecArray|null;
  if((match=/^Exit\s+(For|Do|Sub|Function)$/i.exec(text))){
   const kind=match[1].toLowerCase();
   if(kind==='sub'||kind==='function')return {kind:'step',line,formula:'EXITSUB()'};
   const want=kind==='for'?['foreach','loop']:['while'];
   if(!stack.some(open=>want.includes(open.node.kind))){issue(line,'Exit '+match[1]+' must be inside a '+(kind==='for'?'For':'Do')+' loop');return null;}
   return {kind:'step',line,formula:'EXITLOOP()'};
  }
  if((match=MSGBOX_LINE.exec(text))&&!MSGBOX_TEST.test(text)){
   const {message,style}=msgBoxParts(match[1]??match[2]??'');
   return {kind:'step',line,formula:'INFOSCREEN('+message+(style?', "", '+style:'')+')'};
  }
  const wrapped=formulaWrapper(text);
  if(wrapped!==null)return wrapped?{kind:'step',line,formula:stepText(wrapped)}:null;
  const plain=/^([A-Za-z][A-Za-z0-9_]*)\s*=(?!=)\s*(.+)$/.exec(text);
  if(plain&&dims.has(plain[1].toLowerCase())){
   if(records.has(plain[1].toLowerCase())){issue(line,plain[1]+' holds a record; give it a new name with Dim');return null;}
   return {kind:'step',line,formula:'LET('+plain[1]+', '+stepText(plain[2])+')'};
  }
  const formula=stepText(text);
  return formula?{kind:'step',line,formula}:null;
 };
 for(const {line,text} of lines){
  let match:RegExpExecArray|null;
  if(/^(?:(?:Private|Public)\s+)?(?:Sub|Function)\b/i.test(text)||/^End\s+(?:Sub|Function)$/i.test(text))continue;
  if((match=/^If\s+(.+?)\s+Then$/i.exec(text))){
   const node={kind:'if' as const,line,branches:[{cond:match[1],line,body:[] as Node[]}],otherwise:null as Node[]|null};
   body().push(node);stack.push({node,body:node.branches[0].body});continue;
  }
  if((match=/^If\s+(.+?)\s+Then\s+(.+)$/i.exec(text))){
   const [then,otherwise]=splitElse(match[2]);
   const thenStep=step(line,then),elseStep=otherwise?step(line,otherwise):null;
   body().push({kind:'if',line,branches:[{cond:match[1],line,body:thenStep?[thenStep]:[]}],
    otherwise:elseStep?[elseStep]:null});
   continue;
  }
  if((match=/^Else\s*If\s+(.+?)\s+Then$/i.exec(text))){
   const open=stack[stack.length-1];
   if(open?.node.kind!=='if'||open.node.otherwise){issue(line,'ElseIf without an If above it');continue;}
   const branch={cond:match[1],line,body:[] as Node[]};
   open.node.branches.push(branch);open.body=branch.body;continue;
  }
  if(/^Else$/i.test(text)){
   const open=stack[stack.length-1];
   if(open?.node.kind!=='if'||open.node.otherwise){issue(line,'Else without an If above it');continue;}
   open.node.otherwise=[];open.body=open.node.otherwise;continue;
  }
  if(/^End\s*If$/i.test(text)){
   if(stack[stack.length-1]?.node.kind!=='if'){issue(line,'End If without an If above it');continue;}
   stack.pop();continue;
  }
  if((match=/^For\s+Each\s+([A-Za-z]\w*)\s+In\s+(.+)$/i.exec(text))){
   const node={kind:'foreach' as const,line,alias:match[1],source:stepText(match[2]),body:[] as Node[]};
   body().push(node);stack.push({node,body:node.body});continue;
  }
  if((match=/^For\s+([A-Za-z]\w*)\s*=\s*(.+?)\s+To\s+(.+)$/i.exec(text))){
   if(match[2].trim()!=='1')issue(line,'For … = … To … must start at 1, e.g. For i = 1 To 5');
   const node={kind:'loop' as const,line,alias:match[1],times:stepText(match[3]),body:[] as Node[]};
   body().push(node);stack.push({node,body:node.body});continue;
  }
  if(/^Next(?:\s+[A-Za-z]\w*)?$/i.test(text)){
   const open=stack[stack.length-1];
   if(!open||(open.node.kind!=='foreach'&&open.node.kind!=='loop')){issue(line,'Next without a For above it');continue;}
   stack.pop();continue;
  }
  if((match=/^Dim\s+([A-Za-z]\w*)(?:\s+As\s+([A-Za-z]\w*))?(?:\s*=\s*(.+))?$/i.exec(text))){
   const [,alias,type,value]=match;
   dims.add(alias.toLowerCase());
   if(!NAME.test(alias)){issue(line,'Invalid name '+alias);continue;}
   const call=value?/^=?\s*([A-Za-z]+)\s*\(([\s\S]*)\)$/.exec(value.trim()):null;
   if(call&&DIM_CALLS.has(call[1].toUpperCase())&&scan(call[2],()=>undefined).depth===0){
    // A record: the step names its result (AS), as GETRECORD always did.
    records.add(alias.toLowerCase());
    body().push({kind:'step',line,formula:call[1].toUpperCase()+'('+call[2].trim()+', AS('+alias+'))'});
    continue;
   }
   const start=value?stepText(value):type&&NUMBER_TYPES.test(type)?'0':'""';
   body().push({kind:'step',line,formula:'LET('+alias+', '+start+')'});
   continue;
  }
  if((match=/^(?:Do\s+(While|Until)|While)\s+(.+)$/i.exec(text))){
   const node={kind:'while' as const,line,cond:match[2],until:/^Until$/i.test(match[1]??''),after:false,
    wend:!match[1],body:[] as Node[]};
   body().push(node);stack.push({node,body:node.body});continue;
  }
  if(/^Do$/i.test(text)){
   const node={kind:'while' as const,line,cond:null,until:false,after:true,body:[] as Node[]};
   body().push(node);stack.push({node,body:node.body});continue;
  }
  if((match=/^(Loop|Wend)(?:\s+(While|Until)\s+(.+))?$/i.exec(text))){
   const open=stack[stack.length-1];
   const word=match[1].toLowerCase();
   if(open?.node.kind!=='while'||(word==='wend')!==Boolean((open.node as {wend?:boolean}).wend)){
    issue(line,word==='wend'?'Wend without a While above it':'Loop without a Do above it');continue;
   }
   if(match[2]){
    if(open.node.cond!==null)issue(line,'Put the condition on the Do line or on the Loop line, not both');
    else{open.node.cond=match[3];open.node.until=/^Until$/i.test(match[2]);}
   }else if(open.node.cond===null)issue(open.node.line,'This Do loop has no While or Until, so it never stops');
   stack.pop();continue;
  }
  if(NOT_YET.test(text)){issue(line,text.split(/\s+/)[0]+' is not supported yet');continue;}
  const node=step(line,text);
  if(node)body().push(node);
 }
 for(const open of stack)issue(open.node.line,
  open.node.kind==='if'?'This If has no End If':open.node.kind==='while'?'This loop has no Loop (or Wend) at its end':'This For has no Next');
 const steps:VbStep[]=[];
 const block=(nodes:Node[],counters:readonly string[]=[]):string=>{
  const parts=nodes.map(node=>emit(node,counters)).filter(Boolean);
  return !parts.length?'""':parts.length===1?parts[0]:'ACTIONS('+parts.join(', ')+')';
 };
 const emit=(node:Node,counters:readonly string[]):string=>{
  const read=(text:string)=>counters.reduce((value,counter)=>counterReads(value,counter),vbNames(text));
  if(node.kind==='step'){
   const formula=read(node.formula);
   steps.push({line:node.line,formula});
   return formula;
  }
  if(node.kind==='foreach')
   return 'FOREACH('+read(node.source)+', AS('+node.alias+'), '+block(node.body,counters)+')';
  if(node.kind==='loop')
   return 'LOOP('+read(node.times)+', AS('+node.alias+'), '+block(node.body,[...counters,node.alias])+')';
  if(node.kind==='while'){
   const cond=read(stepText(node.cond??'FALSE'));
   const test=node.until?'NOT('+cond+')':cond;
   if(!node.after)return 'WHILE('+test+', '+block(node.body,counters)+')';
   // Do … Loop While/Until: the steps run once, then again while the test holds.
   const once=block(node.body,counters);
   return 'ACTIONS('+once+', WHILE('+test+', '+block(node.body,counters)+'))';
  }
  // If MsgBox("Sure?", vbYesNo) = vbYes Then … Else …: a Yes/No box; each answer runs its steps.
  const box=MSGBOX_TEST.exec(node.branches[0].cond.trim());
  if(box){
   if(node.branches.length>1)issue(node.branches[1].line,'An If with MsgBox takes Else, not ElseIf');
   const {message,style}=msgBoxParts(box[1]);
   const yes=block(node.branches[0].body,counters),no=node.otherwise?block(node.otherwise,counters):'""';
   const [onYes,onNo]=/^vb(No|Cancel)$/i.test(box[2])?[no,yes]:[yes,no];
   return /^vbOK$/i.test(box[2])
    ?'INFOSCREEN('+read(message)+', '+onYes+(style?', '+style:'')+')'
    :'CONFIRMSCREEN('+read(message)+', '+onYes+', '+onNo+(style?', '+style:'')+')';
  }
  let formula=node.otherwise?block(node.otherwise,counters):'""';
  for(const branch of [...node.branches].reverse())
   formula='IF('+read(branch.cond)+', '+block(branch.body,counters)+', '+formula+')';
  return formula;
 };
 const formula=root.length?block(root):'';
 issues.sort((a,b)=>a.line-b.line);
 return {formula,issues,steps};
}

/** The code an action shows when it has none yet: its formula as FORMULA(…), a Flow as FLOW(…). */
export function formulaToVbCode(formula:string):string{
 const text=stepText(formula);
 if(!text)return '';
 const flow=/^FLOW\s*\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)$/i.exec(text);
 if(flow)return 'FLOW('+flow[1]+')';
 return 'FORMULA('+text+')';
}
