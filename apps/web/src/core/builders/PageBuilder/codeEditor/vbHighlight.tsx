import {createElement as h,Fragment,memo,type ReactNode} from 'react';

/**
 * VB6 colours for the code window: keywords blue, comments green, text in quotes dark red,
 * @references teal. One line at a time, and a line is drawn again only when its text changes
 * (so typing on a long page stays fast).
 */
const KEYWORDS=new Set(['if','then','else','elseif','end','sub','function','private','public','dim','as','for','each','in','to',
 'next','do','while','until','loop','wend','exit','call','byval','byref','optional','msgbox','true','false','and','or','not',
 'select','case','with','set','new','nothing','me','step','integer','long','string','boolean','double','currency','date','variant']);

export function highlightLine(text:string):ReactNode[]{
 const out:ReactNode[]=[];
 let index=0,plain='';
 const flush=()=>{if(plain){out.push(plain);plain='';}};
 const push=(className:string,value:string)=>{flush();out.push(h('span',{key:out.length,className},value));};
 while(index<text.length){
  const char=text[index];
  if(char==="'"){push('vb-comment',text.slice(index));break;}
  if(char==='"'){
   let end=index+1;
   while(end<text.length){if(text[end]==='"'){if(text[end+1]==='"'){end+=2;continue;}break;}end++;}
   push('vb-string',text.slice(index,end+1));index=end+1;continue;
  }
  if(char==='@'){
   const ref=/^@[A-Za-z_][\w.]*/.exec(text.slice(index));
   if(ref){push('vb-ref',ref[0]);index+=ref[0].length;continue;}
  }
  if(/[A-Za-z_]/.test(char)&&!/[\w.@]/.test(text[index-1]??'')){
   const word=/^[A-Za-z_]\w*/.exec(text.slice(index))![0];
   if(KEYWORDS.has(word.toLowerCase())){push('vb-keyword',word);index+=word.length;continue;}
   plain+=word;index+=word.length;continue;
  }
  plain+=char;index++;
 }
 flush();
 return out;
}

/** One line of the coloured layer behind the text box (no JSX: the tests render it as is). */
export const CodeLine=memo(function CodeLine({text,error,title,mark}:{text:string;error:boolean;title?:string;mark?:string}){
 let body:ReactNode;
 if(mark&&text.includes(mark)){
  const at=text.indexOf(mark);
  body=h(Fragment,null,h(Fragment,{key:'a'},...highlightLine(text.slice(0,at))),h('mark',{key:'mark'},mark),
   h(Fragment,{key:'b'},...highlightLine(text.slice(at+mark.length))));
 }else body=text?highlightLine(text):' ';
 return h('div',{className:error?'is-error':undefined,title},body);
});
