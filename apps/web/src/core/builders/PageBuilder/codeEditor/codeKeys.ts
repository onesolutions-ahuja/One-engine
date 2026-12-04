/**
 * Keys of the code window, as in VB6 and other code editors:
 *  Enter      the new line keeps the indent; after a line that opens a block (If … Then, For,
 *             Do, While, Sub, Function, Else) it goes one step in, and the block's closing line
 *             (End If, Next, Loop, Wend, End Sub, End Function) is added when it is missing.
 *  Tab        one step in (every selected line when several are selected)
 *  Shift+Tab  one step out
 */
const STEP='  ';
const OPENERS:Array<[RegExp,string|null]>=[
 [/^If\b.*\bThen$/i,'End If'],[/^Else\s*If\b.*\bThen$/i,null],[/^Else$/i,null],
 [/^For\b/i,'Next'],[/^Do\b/i,'Loop'],[/^While\b/i,'Wend'],
 [/^(?:(?:Public|Private)\s+)?Sub\b/i,'End Sub'],[/^(?:(?:Public|Private)\s+)?Function\b/i,'End Function']];
/** The lines a block may end with (so a closer is not added twice). */
const ENDS:Record<string,RegExp>={'End If':/^(?:End\s*If|Else\b|Else\s*If\b)/i,Next:/^Next\b/i,Loop:/^Loop\b/i,Wend:/^Wend\b/i,
 'End Sub':/^End\s+Sub\b/i,'End Function':/^End\s+Function\b/i};

export type CodeChange={text:string;caret:number;selectEnd?:number};
export function codeEdit(text:string,start:number,end:number,kind:'enter'|'indent'|'outdent'|null):CodeChange|null{
 if(!kind)return null;
 const lineStart=text.lastIndexOf('\n',start-1)+1;
 if(kind==='enter'){
  if(start!==end)return null;
  const lineEnd=text.indexOf('\n',start)===-1?text.length:text.indexOf('\n',start);
  const line=text.slice(lineStart,lineEnd);
  const indent=/^[ \t]*/.exec(line)![0];
  const before=text.slice(lineStart,start).trim();
  const atEnd=!text.slice(start,lineEnd).trim();
  const opener=atEnd?OPENERS.find(([pattern])=>pattern.test(before)):undefined;
  const inner=indent+(opener?STEP:'');
  let closer=opener?.[1]??null;
  if(closer){
   // Already closed: the next line at this indent (or further left) is its end.
   const rest=text.slice(lineEnd+1).split('\n');
   const next=rest.find(item=>item.trim()&&/^[ \t]*/.exec(item)![0].length<=indent.length);
   if(next&&ENDS[closer].test(next.trim()))closer=null;
   // A Sub is closed when its End Sub comes before the next Sub.
   if(closer==='End Sub'||closer==='End Function'){
    const following=rest.find(item=>/^\s*(?:(?:Public|Private)\s+)?(?:Sub|Function)\b|^\s*End\s+(?:Sub|Function)\b/i.test(item));
    if(following&&/^\s*End\s/i.test(following))closer=null;
   }
  }
  const insert='\n'+inner+(closer?'\n'+indent+closer:'');
  return {text:text.slice(0,start)+insert+text.slice(end),caret:start+1+inner.length};
 }
 // Tab / Shift+Tab: the lines from the selection's first to its last.
 const multi=text.slice(start,end).includes('\n');
 if(kind==='indent'&&!multi)return {text:text.slice(0,start)+STEP+text.slice(end),caret:start+STEP.length};
 const lastEnd=text.indexOf('\n',Math.max(start,end-1))===-1?text.length:text.indexOf('\n',Math.max(start,end-1));
 const lines=text.slice(lineStart,lastEnd).split('\n');
 let removedFirst=0;
 const changed=lines.map((line,index)=>{
  if(kind==='indent')return line.trim()?STEP+line:line;
  const cut=Math.min(STEP.length,/^ */.exec(line)![0].length);
  if(index===0)removedFirst=cut;
  return line.slice(cut);
 });
 const block=changed.join('\n');
 const next=text.slice(0,lineStart)+block+text.slice(lastEnd);
 if(!multi){
  const caret=Math.max(lineStart,start-removedFirst);
  return {text:next,caret};
 }
 return {text:next,caret:lineStart,selectEnd:lineStart+block.length};
}

/** Where `needle` is in the text (not case sensitive, like VB6's Find). */
export function findAll(text:string,needle:string):number[]{
 if(!needle)return [];
 const out:number[]=[];
 const haystack=text.toLowerCase(),wanted=needle.toLowerCase();
 for(let at=haystack.indexOf(wanted);at>=0&&out.length<5000;at=haystack.indexOf(wanted,at+wanted.length))out.push(at);
 return out;
}
