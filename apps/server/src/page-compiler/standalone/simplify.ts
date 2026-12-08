/**
 * Redundant wrappers, taken out as the code is written: a formula compiles part by part, so a
 * text inside a text comes out as `text(text(x))`, a number as `Number(Number(x))`.
 *
 *   text(text(x))        -> text(x)        String(String(x)) -> String(x)
 *   String(text(x))      -> text(x)        Number(number(x)) -> number(x)
 *   `${text("Total ")}${n}` -> `Total ${n}`     `${`a${x}`}b` -> `a${x}b`
 *
 * Only a call whose one argument is already of the wrapper's kind is taken out, so the value
 * never changes: `text(x)` of a string is that string, `Number(n)` of a number is that number.
 */

/** Helpers of lib/formulas that always return a string, or a number. */
const STRING_CALLS=new Set(['text','String','dayValue','addDays','addMonths','chr','dateOf','money',
 'formatDateValue','formatValue','timePart','left','mid','right','substitute','today','trim','upper','lower']);
const NUMBER_CALLS=new Set(['number','Number','absolute','countRows','hour','len','maxValue','minValue',
 'minute','randomBetween','roundUp','roundValue','sumRows']);
const STRING_WRAPPERS=new Set(['text','String']);
const NUMBER_WRAPPERS=new Set(['number','Number']);

/** Where the string, template or bracket that starts at `at` ends (the index after it). */
function skip(code:string,at:number):number{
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
   if(code[index]==='$'&&code[index+1]==='{'){index=skipBraces(code,index+1);continue;}
   index++;
  }
  return index+1;
 }
 return at+1;
}
function skipBraces(code:string,open:number):number{
 let depth=0,index=open;
 while(index<code.length){
  const char=code[index]!;
  if(char==='"'||char==="'"||char==='`'){index=skip(code,index);continue;}
  if(char==='/'&&code[index+1]==='/'){const end=code.indexOf('\n',index);index=end<0?code.length:end;continue;}
  if(char==='/'&&code[index+1]==='*'){const end=code.indexOf('*/',index+2);index=end<0?code.length:end+2;continue;}
  if(char==='{'||char==='('||char==='[')depth++;
  else if(char==='}'||char===')'||char===']'){depth--;if(depth===0)return index+1;}
  index++;
 }
 return code.length;
}

/** The argument text of a call, when it has exactly one (no comma at its own level). */
function soleArgument(argument:string):string|null{
 let depth=0;
 for(let index=0;index<argument.length;index++){
  const char=argument[index]!;
  if(char==='"'||char==="'"||char==='`'){index=skip(argument,index)-1;continue;}
  if(char==='('||char==='['||char==='{')depth++;
  else if(char===')'||char===']'||char==='}')depth--;
  else if(char===','&&depth===0)return null;
 }
 return argument.trim()?argument.trim():null;
}

/** `(x)` around a whole expression, taken off. */
function unwrapped(expr:string):string{
 let text=expr.trim();
 while(text.startsWith('(')&&skipBraces(text,0)===text.length)text=text.slice(1,-1).trim();
 return text;
}

/** One whole call (`name(…)`), or one whole literal: what kind of value it gives. */
function kindOf(expr:string):'string'|'number'|null{
 const text=unwrapped(expr);
 // A template with a value in it (a literal alone stays wrapped: `25 || 1` is always 25).
 if(text.startsWith('`')&&skip(text,0)===text.length&&text.includes('${'))return 'string';
 const call=/^([A-Za-z_$][\w$]*)\(/.exec(text);
 if(call&&skipBraces(text,call[1]!.length)===text.length){
  if(STRING_CALLS.has(call[1]!))return 'string';
  if(NUMBER_CALLS.has(call[1]!))return 'number';
 }
 return null;
}

/** A string literal's text, when it can sit inside a template as it is. */
function plainString(expr:string):string|null{
 const text=unwrapped(expr);
 const match=/^"([^"\\`$]*)"$/.exec(text)??/^'([^'\\`$]*)'$/.exec(text);
 return match?match[1]!:null;
}

/** The code with every redundant wrapper taken out (strings and comments are left alone). */
export function simplifyCode(code:string):string{
 let out='';
 let index=0;
 while(index<code.length){
  const char=code[index]!;
  if(char==='"'||char==="'"){const end=skip(code,index);out+=code.slice(index,end);index=end;continue;}
  if(char==='/'&&code[index+1]==='/'){const end=code.indexOf('\n',index);const stop=end<0?code.length:end;
   out+=code.slice(index,stop);index=stop;continue;}
  if(char==='/'&&code[index+1]==='*'){const end=code.indexOf('*/',index+2);const stop=end<0?code.length:end+2;
   out+=code.slice(index,stop);index=stop;continue;}
  if(char==='`'){const end=skip(code,index);out+=simplifyTemplate(code.slice(index,end));index=end;continue;}
  const name=/^[A-Za-z_$][\w$]*/.exec(code.slice(index))?.[0];
  if(name){
   const before=index>0?code[index-1]!:'';
   const open=index+name.length;
   if(!/[\w$.]/.test(before)&&code[open]==='('&&(STRING_WRAPPERS.has(name)||NUMBER_WRAPPERS.has(name))){
    const close=skipBraces(code,open);
    const inner=simplifyCode(code.slice(open+1,close-1));
    const sole=soleArgument(inner);
    const kind=sole===null?null:kindOf(sole);
    const keep=(STRING_WRAPPERS.has(name)&&kind==='string')||(NUMBER_WRAPPERS.has(name)&&kind==='number');
    out+=keep?unwrapped(sole!):name+'('+inner+')';
    index=close;
    continue;
   }
   out+=name;index+=name.length;continue;
  }
  out+=char;index++;
 }
 return out;
}

/** A template literal, its expressions simplified, and a plain text in one written inline. */
function simplifyTemplate(template:string):string{
 let out='`',index=1;
 while(index<template.length-1){
  if(template[index]==='\\'){out+=template.slice(index,index+2);index+=2;continue;}
  if(template[index]==='$'&&template[index+1]==='{'){
   const end=skipBraces(template,index+1);
   const expr=simplifyCode(template.slice(index+2,end-1));
   const inner=unwrapped(expr);
   // text("Total") in a template is the text itself.
   const called=/^(?:text|String)\(([\s\S]*)\)$/.exec(inner);
   const plain=plainString(called&&skipBraces(inner,inner.indexOf('('))===inner.length?called[1]!:expr);
   // A template inside a template is its text, written inline.
   const nested=inner.startsWith('`')&&skip(inner,0)===inner.length?inner.slice(1,-1):null;
   out+=plain!==null?plain:nested!==null?nested:'${'+expr+'}';
   index=end;
   continue;
  }
  out+=template[index];index++;
 }
 return out+'`';
}
