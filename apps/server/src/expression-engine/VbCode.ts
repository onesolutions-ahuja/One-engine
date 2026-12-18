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
 *   MySub / Call MySub / MySub a, b / Call MySub(a, b)  (a Sub of the page's General code or of an
 *     App Module; Module.MySub picks the module)  ->  Dim input = value for each input, then
 *     that Sub's steps, in place (its own names get a new name when the event already uses them)
 *   Dim x = MyFunction(a)  ->  that Function's steps first (Name = value is its answer), then the line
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
const NOT_YET=/^(GoTo|ReDim|Set)\b/i;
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

/** A line without its ' comment. An apostrophe inside "…" (it's) is text; a '…' pair that closes
 * on the line is a text too; the first apostrophe that never closes starts the comment, as in VB.
 * (MsgBox("it's done") ' note used to fail with "A text in quotes is not closed".) */
export function stripVbComment(text:string):string{
 let index=0;
 while(index<text.length){
  const char=text[index];
  if(char==='"'){
   index++;
   while(index<text.length){
    if(text[index]==='\\'){index+=2;continue;}
    if(text[index]==='"'){if(text[index+1]==='"'){index+=2;continue;}break;}
    index++;
   }
   index++;continue;
  }
  if(char==="'"){
   const close=text.indexOf("'",index+1);
   if(close<0)return text.slice(0,index).replace(/\s+$/,'');
   index=close+1;continue;
  }
  index++;
 }
 return text;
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
  // A whole-line comment is skipped below; a comment after the code is cut off here.
  const trimmed=text.trim().startsWith("'")?text.trim():stripVbComment(text).trim();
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

/** One input of a Sub or Function: `ByVal qty As Integer`, `Optional note = ""`. */
export type VbParam={name:string;optional:boolean;fallback?:string};
/**
 * A Sub or Function written in code (VB style):
 *  - in a page's (General) code (module undefined): that page can call it;
 *  - in an App Module (module = its name, like a VB6 .bas file): every page of the app can
 *    call a Public one; a Private one only the code of the same module can call.
 */
export type VbSub={name:string;line:number;body:string;bodyLine:number;
 kind?:'sub'|'function';params?:readonly VbParam[];isPublic?:boolean;module?:string};

/** Names a Sub or Function may not take (statements and engine steps). */
const RESERVED_SUB_NAMES=/^(?:If|Else|ElseIf|End|For|Each|Next|Dim|Do|Loop|While|Wend|Exit|Sub|Function|Call|Private|Public|Select|Case|MsgBox|FORMULA|FLOW|SCREEN|LET|ACTIONS|ThisPage|ThisTenant|Pages|Me|True|False|Now)$/i;
const SUB_HEAD=/^(?:(Public|Private)\s+)?(Sub|Function)\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:\((.*)\))?(?:\s+As\s+[A-Za-z]\w*)?$/i;
const PARAM=/^(Optional\s+)?(?:(?:ByVal|ByRef)\s+)?([A-Za-z][A-Za-z0-9_]*)(?:\s+As\s+[A-Za-z]\w*)?(?:\s*=\s*(.+))?$/i;

/** A name a Sub or Function may not take at all (still an error, never auto-numbered). */
export const isReservedSubName=(name:string)=>RESERVED_SUB_NAMES.test(name)||KNOWN_CALLS.test(name.toUpperCase());
/** The next free name like `name`: MySub -> MySub2 -> MySub3 (MySub2 -> MySub3). `taken` holds
 * lower-case names already used in this scope; comparison is case-insensitive, `_` is significant
 * (My_Sub and MySub are different names). */
export function nextFreeSubName(name:string,taken:ReadonlySet<string>):string{
 const numbered=/^(.*?)(\d+)$/.exec(name);
 let stem=name,number=2;
 if(numbered&&numbered[1]){stem=numbered[1];number=Number(numbered[2])+1;}
 let candidate=stem+number;
 while(taken.has(candidate.toLowerCase())||isReservedSubName(candidate))candidate=stem+(++number);
 return candidate;
}
export type SubRename={from:string;to:string;line:number};
/** One Sub/Function block's text with its heading renamed (a Function's own answer lines,
 * `Name = value`, follow it; calls to the old name are left exactly as written). */
export function renameSubBlock(text:string,from:string,to:string):string{
 const lines=text.replace(/\r\n?/g,'\n').split('\n');
 const head=new RegExp('^(\\s*(?:(?:Public|Private)\\s+)?(?:Sub|Function)\\s+)'+from+'(?=[\\s(]|$)','i');
 const answer=new RegExp('^(\\s*)'+from+'(\\s*=(?!=))','i');
 return lines.map((line,index)=>{
  if(index===0)return line.replace(head,'$1'+to);
  return line.replace(answer,'$1'+to+'$2');
 }).join('\n');
}
/**
 * Duplicate Sub/Function names in one code box (a page's (General) code, or one App Module) are
 * auto-numbered, not an error: the second `Public Sub MySub` becomes `Public Sub MySub2`, the
 * third MySub3. Only complete blocks (with End Sub/Function) are renamed, so a heading still
 * being typed is left alone. `takenNames` are names already used in this scope (e.g. event Subs);
 * the same name in another page/module is a different scope and is not passed in. Reserved names
 * are left as written (generalSubs reports them). Calls are never rewritten.
 */
export function autoNumberDuplicateSubs(code:string,takenNames:readonly string[]=[]):{code:string;renames:SubRename[]}{
 const lines=code.replace(/\r\n?/g,'\n').split('\n');
 const taken=new Set(takenNames.map(name=>name.toLowerCase()));
 const renames:SubRename[]=[];
 let open:{name:string;start:number;renameTo?:string}|null=null;
 const close=(end:number)=>{
  if(!open)return;
  if(open.renameTo){
   const block=renameSubBlock(lines.slice(open.start,end+1).join('\n'),open.name,open.renameTo);
   lines.splice(open.start,end-open.start+1,...block.split('\n'));
   renames.push({from:open.name,to:open.renameTo,line:open.start+1});
  }
  open=null;
 };
 for(let index=0;index<lines.length;index++){
  const trimmed=lines[index].trim();
  const head=SUB_HEAD.exec(trimmed);
  if(head){
   // A heading inside an open block: the open one has no End (Debug says so); it is not renamed.
   if(open)taken.add(open.name.toLowerCase());
   const name=head[3];
   let renameTo:string|undefined;
   if(!isReservedSubName(name)){
    if(taken.has(name.toLowerCase()))renameTo=nextFreeSubName(name,taken);
    taken.add((renameTo??name).toLowerCase());
   }
   open={name,start:index,...(renameTo?{renameTo}:{})};
   continue;
  }
  if(open&&/^End\s+(Sub|Function)$/i.test(trimmed))close(index);
 }
 // An unclosed last block is left as written (still being typed, or Debug reports it).
 return {code:lines.join('\n'),renames};
}

/** The inputs written in a Sub or Function heading: `(ByVal a As Integer, Optional b = 1)`. */
function subParams(text:string|undefined,line:number,issues:VbIssue[]):VbParam[]{
 const params:VbParam[]=[];
 for(const part of topParts(text??'')){
  const match=PARAM.exec(part);
  if(!match){issues.push({line,message:'This input is not valid: '+part});continue;}
  const [,optional,name,fallback]=match;
  if(params.some(param=>param.name.toLowerCase()===name.toLowerCase())){issues.push({line,message:'Two inputs are called '+name});continue;}
  if(params.some(param=>param.optional)&&!optional)issues.push({line,message:'Put Optional inputs last: '+name});
  params.push({name,optional:Boolean(optional||fallback!==undefined),...(fallback!==undefined?{fallback:fallback.trim()}:{})});
 }
 return params;
}

/**
 * The Subs and Functions of a code box: a page's (General) code, or an App Module (pass its name).
 * `Public Sub Name(inputs) … End Sub`, `Function Name(inputs) … Name = value … End Function`.
 * No word before Sub means Public, as in VB.
 */
export function generalSubs(general:string,module?:string):{subs:VbSub[];issues:VbIssue[]}{
 const subs:VbSub[]=[];const issues:VbIssue[]=[];
 const lines=general.replace(/\r\n?/g,'\n').split('\n');
 let open=null as {name:string;line:number;start:number;kind:'sub'|'function';params:VbParam[];isPublic:boolean}|null;
 const word=(kind:'sub'|'function')=>kind==='sub'?'Sub':'Function';
 for(const [index,text] of lines.entries()){
  const trimmed=text.trim();
  const head=SUB_HEAD.exec(trimmed);
  if(head){
   const kind=head[2].toLowerCase() as 'sub'|'function';
   if(open)issues.push({line:open.line,message:word(open.kind)+' '+open.name+' has no End '+word(open.kind)});
   if(RESERVED_SUB_NAMES.test(head[3])||KNOWN_CALLS.test(head[3].toUpperCase()))
    issues.push({line:index+1,message:head[3]+' is a word the code already uses: give the '+word(kind)+' another name'});
   if(subs.some(sub=>sub.name.toLowerCase()===head[3].toLowerCase()))issues.push({line:index+1,message:'There is already a Sub or Function called '+head[3]});
   open={name:head[3],line:index+1,start:index+1,kind,params:subParams(head[4],index+1,issues),isPublic:!/^Private$/i.test(head[1]??'')};
   continue;
  }
  const end=/^End\s+(Sub|Function)$/i.exec(trimmed);
  if(end){
   const kind=end[1].toLowerCase() as 'sub'|'function';
   if(!open){issues.push({line:index+1,message:'End '+word(kind)+' without a '+word(kind)+' above it'});continue;}
   if(open.kind!==kind)issues.push({line:index+1,message:word(open.kind)+' '+open.name+' ends with End '+word(open.kind)});
   subs.push({name:open.name,line:open.line,body:lines.slice(open.start,index).join('\n'),bodyLine:open.start+1,
    kind:open.kind,params:open.params,isPublic:open.isPublic,...(module?{module}:{})});
   open=null;continue;
  }
  if(!open&&trimmed&&!trimmed.startsWith("'")&&!/^Option\s+Explicit$/i.test(trimmed))
   issues.push({line:index+1,message:'Put this line inside a Sub … End Sub'});
 }
 if(open)issues.push({line:open.line,message:word(open.kind)+' '+open.name+' has no End '+word(open.kind)});
 return {subs,issues};
}

/**
 * Event code may hold whole Subs and Functions written under the event's own steps (as in a
 * VB6 code window). They belong to the page's (General) code: `extracted` is their text, to be
 * added there; `body` is what is left for the event. The event's own wrapper
 * (`Private Sub Pay_Click()` … `End Sub`, named `eventSub`) is not taken out.
 */
export function splitEventCode(code:string,eventSub=''):{body:string;extracted:string}{
 const lines=code.replace(/\r\n?/g,'\n').split('\n');
 const keep:string[]=[];const taken:string[]=[];
 let open:{name:string;lines:string[]}|null=null;
 for(const text of lines){
  const trimmed=text.trim();
  const head=SUB_HEAD.exec(trimmed);
  if(head&&!open){
   if(head[3].toLowerCase()===eventSub.toLowerCase()&&eventSub){keep.push(text);continue;}
   open={name:head[3],lines:[text]};continue;
  }
  if(open){
   open.lines.push(text);
   if(/^End\s+(Sub|Function)$/i.test(trimmed)){taken.push(open.lines.join('\n'));open=null;}
   continue;
  }
  keep.push(text);
 }
 // A Sub left open is not taken out: Debug shows it as it is.
 if(open)keep.push(...open.lines);
 // Only Subs written beside steps (or beside each other) are taken out; one wrapper alone stays.
 if(!taken.length)return {body:code,extracted:''};
 const body=keep.join('\n').replace(/\n{3,}/g,'\n\n').trim();
 return {body,extracted:taken.join('\n\n')};
}

/** One Sub or Function block of a code window: its heading, its lines and where it is (1-based lines). */
export type VbBlock={name:string;head:string;params:string;start:number;end:number;body:string;text:string};
/**
 * A whole code window (VB6: a form's code, or a module) split into its Sub/Function blocks, and the
 * lines that are outside every block (comments, blanks, or lines Debug should point at).
 */
export function codeBlocks(code:string):{blocks:VbBlock[];loose:Array<{line:number;text:string}>;issues:VbIssue[]}{
 const lines=code.replace(/\r\n?/g,'\n').split('\n');
 const blocks:VbBlock[]=[];const loose:Array<{line:number;text:string}>=[];const issues:VbIssue[]=[];
 let open:{name:string;head:string;params:string;start:number}|null=null;
 for(const [index,text] of lines.entries()){
  const trimmed=text.trim();
  const head=SUB_HEAD.exec(trimmed);
  if(head){
   if(open)issues.push({line:open.start,message:open.name+' has no End Sub'});
   open={name:head[3],head:trimmed,params:(head[4]??'').trim(),start:index+1};continue;
  }
  if(/^End\s+(?:Sub|Function)$/i.test(trimmed)){
   if(!open){issues.push({line:index+1,message:'End Sub without a Sub above it'});continue;}
   blocks.push({...open,end:index+1,body:lines.slice(open.start,index).join('\n'),text:lines.slice(open.start-1,index+1).join('\n')});
   open=null;continue;
  }
  if(!open)loose.push({line:index+1,text});
 }
 if(open){
  issues.push({line:open.start,message:open.name+' has no End Sub'});
  blocks.push({...open,end:lines.length,body:lines.slice(open.start).join('\n'),text:lines.slice(open.start-1).join('\n')});
 }
 return {blocks,loose,issues};
}
/** Lines moved left by their common indent (the code inside a Sub is shown indented). */
export function dedent(text:string):string{
 const lines=text.split('\n');
 const indents=lines.filter(line=>line.trim()).map(line=>/^[ \t]*/.exec(line)![0].length);
 const cut=indents.length?Math.min(...indents):0;
 return lines.map(line=>line.slice(Math.min(cut,/^[ \t]*/.exec(line)![0].length))).join('\n').replace(/^\n+|\s+$/g,'');
}

/** Names a block of code makes for itself: Dim x, For Each x, For x = … */
function localNames(lines:readonly Line[]):string[]{
 const names:string[]=[];
 for(const {text} of lines){
  const match=/^(?:Dim\s+|For\s+Each\s+|For\s+)([A-Za-z]\w*)/i.exec(text);
  if(match)names.push(match[1]);
 }
 return names;
}
/** The words of the map replaced by their new names (outside quotes; never @x, a.x or x.y parts after a dot). */
function renameWords(text:string,rename:ReadonlyMap<string,string>):string{
 if(!rename.size)return text;
 let out='',last=0;
 scan(text,(char,index)=>{
  if(!/[A-Za-z]/.test(char)||/[A-Za-z0-9_@.$]/.test(text[index-1]??''))return undefined;
  const word=/^[A-Za-z][A-Za-z0-9_]*/.exec(text.slice(index))![0];
  const next=rename.get(word.toLowerCase());
  if(next){out+=text.slice(last,index)+next;last=index+word.length;}
  return undefined;
 });
 return out+text.slice(last);
}
const LOOP_TEST=/^(?:Else\s*If|Loop|Wend|Do\s+(?:While|Until)|While)\b/i;

export function vbCodeToFormula(code:string,options:{subs?:readonly VbSub[];
 /** The App Module this code is in (its Private Subs can be called too). */
 module?:string}={}):VbResult{
 const read=logicalLines(code);
 const issues=read.issues;
 // A line calling a Sub is replaced by that Sub's lines (shown on the calling line); a
 // Function's lines run just before the line that uses its answer.
 const all=options.subs??[];
 const moduleNames=new Set(all.filter(sub=>sub.module).map(sub=>sub.module!.toLowerCase()));
 /** The Sub or Function a name means here: this page's own first, then a module's (VB rules). */
 const resolve=(name:string,from:string|undefined,line:number):VbSub|null=>{
  const dot=name.indexOf('.');
  const sameModule=(sub:VbSub)=>sub.module&&from&&sub.module.toLowerCase()===from.toLowerCase();
  if(dot>0){
   const module=name.slice(0,dot).toLowerCase(),wanted=name.slice(dot+1).toLowerCase();
   if(!moduleNames.has(module))return null;
   const found=all.find(sub=>sub.module?.toLowerCase()===module&&sub.name.toLowerCase()===wanted)??null;
   if(found&&!found.isPublic&&!sameModule(found)){
    issues.push({line,message:found.module+'.'+found.name+' is Private: only code in module '+found.module+' can call it'});
    return null;
   }
   return found;
  }
  const lower=name.toLowerCase();
  const named=all.filter(sub=>sub.name.toLowerCase()===lower);
  if(!named.length)return null;
  // Code of a module sees its own Subs first; a page sees its (General) Subs first.
  const own=from?named.find(sameModule):named.find(sub=>!sub.module);
  if(own)return own;
  const shared=named.filter(sub=>sub.module&&sub.isPublic!==false);
  if(shared.length>1){
   issues.push({line,message:name+' is in '+shared.map(sub=>sub.module).join(' and ')+': write '+shared[0].module+'.'+name});
   return null;
  }
  if(!shared.length&&named.some(sub=>sub.module)){
   const found=named.find(sub=>sub.module)!;
   issues.push({line,message:found.module+'.'+found.name+' is Private: only code in module '+found.module+' can call it'});
   return null;
  }
  return shared[0]??null;
 };
 // Names already in use in this event: a called Sub's inputs and Dims never overwrite them.
 const used=new Set(localNames(read.lines).map(name=>name.toLowerCase()));
 const fresh=(name:string)=>{
  let next=name;
  for(let n=2;used.has(next.toLowerCase());n++)next=name+'_'+n;
  used.add(next.toLowerCase());
  return next;
 };
 const lines:Line[]=[];
 type Context={module?:string;rename:ReadonlyMap<string,string>};
 /** The lines of a called Sub/Function in place: inputs first (Dim input = value), then its body. */
 const inline=(sub:VbSub,args:string[],line:number,trail:string[],result?:string)=>{
  const key=(sub.module?sub.module+'.':'')+sub.name.toLowerCase();
  if(trail.includes(key)){issues.push({line,message:(sub.kind==='function'?'Function ':'Sub ')+sub.name+' calls itself'});return;}
  const params=sub.params??[];
  if(args.length>params.length){
   issues.push({line,message:sub.name+' takes '+(params.length||'no')+' input'+(params.length===1?'':'s')+', not '+args.length});return;
  }
  const missing=params.slice(args.length).find(param=>!param.optional);
  if(missing){issues.push({line,message:sub.name+' needs '+missing.name});return;}
  const body=logicalLines(sub.body).lines;
  if(body.some(item=>/(?:^|\s)Exit\s+(?:Sub|Function)(?:\s|$)/i.test(item.text.replace(/"(?:[^"]|"")*"/g,'""')))){
   issues.push({line,message:'Exit '+(sub.kind==='function'?'Function':'Sub')+' in '+sub.name+' would stop this whole event: use If … End If inside '+sub.name});
   return;
  }
  const rename=new Map<string,string>();
  const inputs:Line[]=[];
  for(const [index,param] of params.entries()){
   const name=fresh(param.name);
   if(name!==param.name)rename.set(param.name.toLowerCase(),name);
   inputs.push({line,text:'Dim '+name+' = '+(args[index]??param.fallback??'""')});
  }
  for(const local of localNames(body)){
   if(rename.has(local.toLowerCase()))continue;
   const name=fresh(local);
   if(name!==local)rename.set(local.toLowerCase(),name);
  }
  // Inside a Function its own name is its answer (Total = …): that is the result variable.
  if(result)rename.set(sub.name.toLowerCase(),result);
  // The inputs are worked out in the caller (they may use the caller's names and Functions).
  expand(inputs,line,trail,{module:currentModule,rename:new Map()},true);
  expand(body,line,[...trail,key],{module:sub.module,rename});
 };
 let currentModule=options.module;
 /** Calls of Functions in this line: their lines go first, the call becomes the answer. */
 const hoist=(item:Line,ctx:Context,trail:string[]):string=>{
  let text=item.text;
  for(let guard=0;guard<50;guard++){
   let found:{start:number;end:number;sub:VbSub;args:string[]}|null=null;
   scan(text,(char,index)=>{
    if(!/[A-Za-z]/.test(char)||/[A-Za-z0-9_@.$]/.test(text[index-1]??''))return undefined;
    const name=/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?/.exec(text.slice(index))![0];
    const open=index+name.length+(/^\s*/.exec(text.slice(index+name.length))![0].length);
    if(text[open]!=='(')return undefined;
    const sub=resolve(name,ctx.module,item.line);
    if(!sub||sub.kind!=='function')return undefined;
    let close=-1;
    scan(text.slice(open),(c,at,depth)=>{if(c===')'&&depth===1){close=open+at;return true;}return undefined;});
    if(close<0)return undefined;
    found={start:index,end:close+1,sub,args:topParts(text.slice(open+1,close))};
    return true;
   });
   if(!found)return text;
   const call=found as {start:number;end:number;sub:VbSub;args:string[]};
   if(LOOP_TEST.test(text)){
    issues.push({line:item.line,message:'Put the answer of '+call.sub.name+'(…) in a Dim before this line, then use that name here'});
    return text;
   }
   const result=fresh(call.sub.name+'_r');
   lines.push({line:item.line,text:'Dim '+result+' = ""'});
   inline(call.sub,call.args,item.line,trail,result);
   text=text.slice(0,call.start)+result+text.slice(call.end);
  }
  return text;
 };
 const expand=(source:Line[],at:number|null,trail:string[],ctx:Context,renamed=false)=>{
  const outer=currentModule;
  currentModule=ctx.module;
  try{
   for(const original of source){
    const line=at??original.line;
    const item={line,text:renamed?original.text:renameWords(original.text,ctx.rename)};
    // A statement call: Name / Call Name / Name a, b / Call Name(a, b) / Module.Name …
    const call=/^(?:Call\s+)?([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?)(?:\s*\(([\s\S]*)\)|\s+(?![\s=:])([\s\S]+))?$/i.exec(item.text);
    const sub=call&&!(call[2]!==undefined&&scan(call[2],()=>undefined).depth!==0)?resolve(call[1],ctx.module,line):null;
    if(sub&&call){
     // A Function called on its own line runs too; its answer is not used.
     let result:string|undefined;
     if(sub.kind==='function'){result=fresh(sub.name+'_r');lines.push({line,text:'Dim '+result+' = ""'});}
     inline(sub,topParts(call[2]??call[3]??''),line,trail,result);
     continue;
    }
    lines.push({line,text:hoist(item,ctx,trail)});
   }
  }finally{currentModule=outer;}
 };
 expand(read.lines,null,[],{module:options.module,rename:new Map()});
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
  // Another page (a paired display): @Pages.CustomerDisplay.Cart.Value = x sets a component there;
  // @Pages.CustomerDisplay.PlayLoop runs that page's Public Sub on the screen that shows it.
  if((match=/^@Pages\.([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z]+)\s*=(?!=)\s*(.+)$/i.exec(text)))
   return {kind:'step',line,formula:'PAGEVALUE('+match[1]+', '+match[2]+', '+match[3]+', '+stepText(match[4])+')'};
  if((match=/^(?:Call\s+)?@Pages\.([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\s*(?:\(\s*\))?$/i.exec(text)))
   return {kind:'step',line,formula:'RUNONPAGE('+match[1]+', '+match[2]+')'};
  if(/^@Pages\./i.test(text)){issue(line,'Write @Pages.Page.Component.Value = … or @Pages.Page.SubName');return null;}
  const plain=/^([A-Za-z][A-Za-z0-9_]*)\s*=(?!=)\s*(.+)$/.exec(text);
  if(plain&&dims.has(plain[1].toLowerCase())){
   if(records.has(plain[1].toLowerCase())){issue(line,plain[1]+' holds a record; give it a new name with Dim');return null;}
   return {kind:'step',line,formula:'LET('+plain[1]+', '+stepText(plain[2])+')'};
  }
  const formula=stepText(text);
  return formula?{kind:'step',line,formula}:null;
 };
 // Select Case x … Case 1, 2 … Case 3 To 5 … Case Is > 9 … Case Else … End Select: an If chain.
 // (It used to be "not supported" yet still save its steps without the test, so they always ran.)
 const selects=new Map<Node,string>();
 /** Lines between Select Case and its first Case: they would never run, so they are a problem. */
 const beforeCase=new Map<Node,Node[]>();
 const splitCases=(list:string):string[]=>{
  const parts:string[]=[];let depth=0,quote='',start=0;
  for(let index=0;index<list.length;index++){
   const char=list[index];
   if(quote){if(char===quote)quote='';continue;}
   if(char==='"')quote=char;else if(char==='(')depth++;else if(char===')')depth--;
   else if(char===','&&depth===0){parts.push(list.slice(start,index));start=index+1;}
  }
  parts.push(list.slice(start));
  return parts.map(part=>part.trim()).filter(Boolean);
 };
 const caseTest=(subject:string,item:string):string=>{
  let match:RegExpExecArray|null;
  if((match=/^Is\s*(<>|>=|<=|=|>|<)\s*(.+)$/i.exec(item)))return '('+subject+') '+match[1]+' '+match[2];
  if((match=/^(.+?)\s+To\s+(.+)$/i.exec(item)))return '(('+subject+') >= '+match[1]+' AND ('+subject+') <= '+match[2]+')';
  return '('+subject+') = '+item;
 };
 for(const {line,text} of lines){
  let match:RegExpExecArray|null;
  if(/^(?:(?:Private|Public)\s+)?(?:Sub|Function)\b/i.test(text)||/^End\s+(?:Sub|Function)$/i.test(text))continue;
  if((match=/^Select\s+Case\s+(.+)$/i.exec(text))){
   const node={kind:'if' as const,line,branches:[] as {cond:string;line:number;body:Node[]}[],otherwise:null as Node[]|null};
   selects.set(node,match[1].trim());
   const before:Node[]=[];beforeCase.set(node,before);
   body().push(node);stack.push({node,body:before});continue;
  }
  if((match=/^Case\s+(.+)$/i.exec(text))){
   const open=stack[stack.length-1];
   const subject=open?selects.get(open.node):undefined;
   if(!open||subject===undefined||open.node.kind!=='if'){issue(line,'Case without a Select Case above it');continue;}
   if(open.node.otherwise){issue(line,'Case Else must be the last Case');continue;}
   const stray=beforeCase.get(open.node);
   if(stray?.length){issue(stray[0].line,'Put this line under a Case (between Select Case and the first Case it never runs)');stray.length=0;}
   if(/^Else$/i.test(match[1].trim())){open.node.otherwise=[];open.body=open.node.otherwise;continue;}
   const items=splitCases(match[1]);
   const branch={cond:items.map(item=>caseTest(subject,item)).join(' OR '),line,body:[] as Node[]};
   open.node.branches.push(branch);open.body=branch.body;continue;
  }
  if(/^End\s+Select$/i.test(text)){
   const open=stack[stack.length-1];
   if(!open||!selects.has(open.node)){issue(line,'End Select without a Select Case above it');continue;}
   stack.pop();continue;
  }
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
  selects.has(open.node)?'This Select Case has no End Select':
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
  // A Select Case with no Case lines: only its Case Else (or nothing).
  if(!node.branches.length)return node.otherwise?block(node.otherwise,counters):'""';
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

/** The code an action shows when it has none yet: a Flow as FLOW(…), any other formula as VB lines
 * (If … End If, For Each … Next, Dim …), or as FORMULA(…) when it cannot be written as lines. */
export function formulaToVbCode(formula:string):string{
 const text=stepText(formula);
 // An empty action ("" or ACTIONS("")) shows as nothing.
 if(!text||/^(?:""|ACTIONS\(\s*""\s*\))$/i.test(text))return '';
 const flow=/^FLOW\s*\(\s*([A-Za-z][A-Za-z0-9_]*)\s*\)$/i.exec(text);
 if(flow)return 'FLOW('+flow[1]+')';
 return formulaAsLines(text)??'FORMULA('+text+')';
}
/** Code saved as one FORMULA(…) line (old actions): shown as VB lines when they mean the same. */
export function readableCode(code:string):string{
 const inside=formulaWrapper(code.trim());
 if(inside===null||code.trim().includes('\n'))return code;
 const text=stepText(inside);
 if(!text||text==='""')return '';
 return formulaAsLines(text)??code;
}
const ACTION_STEP=/^(?:ACTIONS|IF|FOREACH|LOOP|WHILE|LET|GETRECORD|CREATERECORD|UPDATERECORD|DELETERECORD|SCREEN|FLOW|CLOSESCREEN|INFOSCREEN|CONFIRMSCREEN|LOCKSCREEN|PRINT|CREATEPDF|EMAIL|WHATSAPP|SMS|WAIT|EXITLOOP|EXITSUB|REPEAT|DEVICE|CALLOUT|LOCATION|GUESTLINK|PAIRDISPLAY|PAIRGUEST|SIGNIN|PAGEVALUE|RUNONPAGE|STATE)\s*\(/i;
/** NAME(args) -> [NAME, args] when the whole text is that one call. */
function oneCall(text:string):[string,string[]]|null{
 const head=/^([A-Za-z]+)\s*\(/.exec(text);
 if(!head)return null;
 let close=-1;
 scan(text,(char,index,depth)=>{if(char===')'&&depth===1){close=index;return true;}return undefined;});
 if(close!==text.length-1)return null;
 return [head[1].toUpperCase(),topParts(text.slice(head[0].length,close))];
}
/** Two action formulas run the same steps: equal text (spaces aside), or equal once every
 * ACTIONS(…) inside is opened up (ACTIONS(SCREEN(x)) is SCREEN(x)). */
function sameSteps(a:string,b:string):boolean{
 const flat=(text:string):string=>{
  const call=oneCall(text.trim());
  if(!call)return text.replace(/\s+/g,'');
  const [name,args]=call;
  if(name==='ACTIONS')return args.map(flat).filter(part=>part!=='""').join('|');
  return name+'('+args.map(flat).join(',')+')';
 };
 return a.replace(/\s+/g,'')===b.replace(/\s+/g,'')||flat(a)===flat(b);
}
/** A formula as VB lines; null when that is not certain to mean the same (checked by converting back). */
function formulaAsLines(text:string):string|null{
 const lines:string[]=[];
 const declared=new Set<string>();
 const isAction=(part:string)=>ACTION_STEP.test(part)||/^@?[A-Za-z_][\w.]*\s*=(?!=)/.test(part)||part==='""';
 const write=(part:string,depth:number,loop:'for'|'do'|''):boolean=>{
  const pad='  '.repeat(depth);
  const call=oneCall(part);
  const name=call?.[0]??'';
  const args=call?.[1]??[];
  if(part==='""')return true;
  if(name==='ACTIONS')return args.every(arg=>write(arg,depth,loop));
  if(name==='IF'&&args.length===3&&isAction(args[1])&&isAction(args[2])){
   lines.push(pad+'If '+args[0]+' Then');
   if(!write(args[1],depth+1,loop))return false;
   let otherwise=args[2];
   // IF(a, x, IF(b, y, z)) reads as ElseIf.
   for(let nested=oneCall(otherwise);nested?.[0]==='IF'&&nested[1].length===3&&isAction(nested[1][1])&&isAction(nested[1][2]);nested=oneCall(otherwise)){
    lines.push(pad+'ElseIf '+nested[1][0]+' Then');
    if(!write(nested[1][1],depth+1,loop))return false;
    otherwise=nested[1][2];
   }
   if(otherwise!=='""'){lines.push(pad+'Else');if(!write(otherwise,depth+1,loop))return false;}
   lines.push(pad+'End If');
   return true;
  }
  const as=(arg:string|undefined)=>/^AS\s*\(\s*([A-Za-z]\w*)\s*\)$/i.exec(arg??'')?.[1];
  if(name==='FOREACH'&&args.length>=3&&as(args[args.length-2])){
   lines.push(pad+'For Each '+as(args[args.length-2])+' In '+args.slice(0,-2).join(', '));
   if(!write(args[args.length-1],depth+1,'for'))return false;
   lines.push(pad+'Next');return true;
  }
  if(name==='LOOP'&&args.length===3&&as(args[1])){
   const counter=as(args[1])!;
   const body=args[2].replace(new RegExp('(^|[^A-Za-z0-9_@.$])'+counter+'\\.Index\\b','g'),'$1'+counter);
   lines.push(pad+'For '+counter+' = 1 To '+args[0]);
   if(!write(body,depth+1,'for'))return false;
   lines.push(pad+'Next');return true;
  }
  if(name==='WHILE'&&args.length===2){
   const not=oneCall(args[0]);
   lines.push(pad+(not?.[0]==='NOT'&&not[1].length===1?'Do Until '+not[1][0]:'Do While '+args[0]));
   if(!write(args[1],depth+1,'do'))return false;
   lines.push(pad+'Loop');return true;
  }
  if(name==='LET'&&args.length===2&&/^[A-Za-z]\w*$/.test(args[0])){
   const known=declared.has(args[0].toLowerCase());
   declared.add(args[0].toLowerCase());
   // A plain "Dim x" (no starting value) is shown back as typed, not as Dim x = "".
   lines.push(pad+(known?args[0]+' = '+args[1]:args[1]==='""'?'Dim '+args[0]:'Dim '+args[0]+' = '+args[1]));return true;
  }
  if((name==='GETRECORD'||name==='CREATERECORD'||name==='UPDATERECORD')&&as(args.at(-1))){
   const alias=as(args.at(-1))!;
   if(declared.has(alias.toLowerCase()))return false;
   declared.add(alias.toLowerCase());
   lines.push(pad+'Dim '+alias+' = '+name+'('+args.slice(0,-1).join(', ')+')');return true;
  }
  if(name==='EXITLOOP'&&!args.length){if(!loop)return false;lines.push(pad+(loop==='do'?'Exit Do':'Exit For'));return true;}
  if(name==='EXITSUB'&&!args.length){lines.push(pad+'Exit Sub');return true;}
  if(name==='INFOSCREEN'&&args.length===1){lines.push(pad+'MsgBox '+args[0]);return true;}
  lines.push(pad+part);
  return true;
 };
 try{
  if(!write(text,0,''))return null;
 }catch{return null;}
 const code=lines.join('\n');
 // Only when it converts back to the same steps: otherwise FORMULA(…) keeps it exactly.
 const back=vbCodeToFormula(code);
 return !back.issues.length&&sameSteps(back.formula,text)?code:null;
}
