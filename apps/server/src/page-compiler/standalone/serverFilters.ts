/**
 * A data source's filter, split in two: what the server can filter on (sent with the read, so
 * no row is missing from the first page), and what only the browser can work out (kept in the
 * component's hook).
 *
 *   AND(@CartLine.Cart = @ThisPage.cart.Value, @CartLine.Status = "Open", @CartLine.Qty * 2 > 4)
 *    -> server:   Cart eq {state:cart.Value}, Status eq "Open"
 *    -> browser:  =@CartLine.Qty * 2 > 4
 *
 * Only the top-level AND is split: a part is sent when it compares one field of the source's
 * Object (or one lookup step of it) with a value the page knows when it reads - a literal, the
 * session, the page's record, a page value, the till's device. Anything else stays in the browser,
 * where the hook filters the rows the server sent.
 */

/** A value the page works out when it reads, as data/values.ts resolves it. */
export type ValueRef={$value:string};
export type ServerOperator='eq'|'ne'|'lt'|'lte'|'gt'|'gte'|'isBlank'|'isNotBlank'|'contains'|'startsWith';
export type ServerFilter={field:string;operator:ServerOperator;value:string|ValueRef};
export type SplitFilter={server:ServerFilter[];
 /** The part only the browser can filter on, as a formula ('' when the server does it all). */
 browser:string};

const OPERATORS:Readonly<Record<string,ServerOperator>>={'=':'eq','<>':'ne','<':'lt','<=':'lte',
 '>':'gt','>=':'gte'};
/** The same comparison, read from the other side: `5 < @X.Qty` is `@X.Qty > 5`. */
const MIRROR:Readonly<Record<ServerOperator,ServerOperator>>={eq:'eq',ne:'ne',lt:'gt',lte:'gte',
 gt:'lt',gte:'lte',isBlank:'isBlank',isNotBlank:'isNotBlank',contains:'contains',startsWith:'startsWith'};

/** The parts of `AND(a, b, c)` (or the one part of a formula that is not an AND). */
export function conjuncts(formula:string):string[]{
 const text=String(formula??'').trim().replace(/^=\s*/,'');
 if(!text)return [];
 const head=/^AND\s*\(/i.exec(text);
 if(!head||closingOf(text,head[0].length-1)!==text.length-1)return [text];
 return splitTop(text.slice(head[0].length,-1)).flatMap(part=>conjuncts(part));
}

/** Where the bracket opened at `open` closes (strings skipped), or -1. */
function closingOf(text:string,open:number):number{
 let depth=0;
 for(let at=open;at<text.length;at++){
  const char=text[at];
  if(char==='"'){at=endOfString(text,at);continue;}
  if(char==='(')depth++;
  else if(char===')'&&--depth===0)return at;
 }
 return -1;
}
const endOfString=(text:string,start:number):number=>{
 let at=start+1;
 while(at<text.length){
  if(text[at]==='"'){if(text[at+1]==='"'){at+=2;continue;}return at;}
  at++;
 }
 return text.length;
};
/** The arguments of a call, split at its own commas (not those inside brackets or strings). */
function splitTop(text:string):string[]{
 const parts:string[]=[];
 let depth=0,start=0;
 for(let at=0;at<text.length;at++){
  const char=text[at];
  if(char==='"'){at=endOfString(text,at);continue;}
  if(char==='(')depth++;
  else if(char===')')depth--;
  else if(char===','&&depth===0){parts.push(text.slice(start,at).trim());start=at+1;}
 }
 parts.push(text.slice(start).trim());
 return parts.filter(Boolean);
}

/** `@Object.Field` or `@Object.Lookup.Field` of this source's Object -> the field path. */
function fieldOf(side:string,object:string):string|null{
 const match=/^@([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?)$/.exec(side.trim());
 if(!match||match[1]!==object)return null;
 return match[2]!;
}

/**
 * A value the page knows when it reads: a literal, or a marker data/values.ts resolves (the
 * session, the page's record, a page value by the name its formula gives it, the device).
 */
function valueOf(side:string):string|ValueRef|null{
 const text=side.trim();
 const quoted=/^"((?:[^"]|"")*)"$/.exec(text);
 if(quoted)return quoted[1]!.replace(/""/g,'"');
 if(/^-?\d+(?:\.\d+)?$/.test(text))return text;
 if(/^TRUE$/i.test(text))return 'true';
 if(/^FALSE$/i.test(text))return 'false';
 if(/^@ThisPage\.Session\.Id$/i.test(text))return {$value:'session:id'};
 if(/^@ThisPage\.Input\.RecordId$/i.test(text)||/^@recordId$/i.test(text))return {$value:'state:recordId'};
 const device=/^@ThisPage\.Device\.(Key|MirrorKey)$/i.exec(text);
 if(device)return {$value:'device:'+(device[1]!.toLowerCase()==='key'?'Key':'MirrorKey')};
 const user=/^@ThisTenant\.User\.([A-Za-z][A-Za-z0-9_]*)$/.exec(text);
 if(user)return {$value:'session:user.'+user[1]};
 const company=/^@ThisTenant\.Company\.([A-Za-z][A-Za-z0-9_]*)$/.exec(text);
 if(company)return {$value:'session:tenant.'+company[1]};
 // A component's own value (`@ThisPage.Cart.Value`): what the page keeps under that name.
 const page=/^@ThisPage\.([A-Za-z][A-Za-z0-9_]*)\.(Value)$/.exec(text);
 if(page)return {$value:'state:'+page[1]+'.'+page[2]};
 return null;
}

/** One part of the filter as a server filter, or null when only the browser can work it out. */
function serverPart(part:string,object:string,stored:(field:string)=>boolean):ServerFilter|null{
 // The comparison sign at the top level (not inside a call or a string).
 let depth=0;
 for(let at=0;at<part.length;at++){
  const char=part[at]!;
  if(char==='"'){at=endOfString(part,at);continue;}
  if(char==='(')depth++;
  else if(char===')')depth--;
  if(depth!==0||!'<>='.includes(char))continue;
  const sign=part.slice(at,at+2)==='<>'||part.slice(at,at+2)==='<='||part.slice(at,at+2)==='>='
   ?part.slice(at,at+2):char;
  const operator=OPERATORS[sign];
  if(!operator)return null;
  const left=part.slice(0,at),right=part.slice(at+sign.length);
  if(/[<>=]/.test(right.replace(/"(?:[^"]|"")*"/g,'')))return null;
  const fieldLeft=fieldOf(left,object),fieldRight=fieldOf(right,object);
  const field=fieldLeft??fieldRight;
  if(!field||(fieldLeft&&fieldRight)||!stored(field))return null;
  const value=valueOf(fieldLeft?right:left);
  if(value===null)return null;
  const op=fieldLeft?operator:MIRROR[operator];
  // A wildcard is the browser's ("*" & … & "*" is a search): only an exact text is sent.
  if(typeof value==='string'&&value.includes('*'))return null;
  // Blank is its own test on the server: an empty text is never stored.
  if(value===''&&(op==='eq'||op==='ne'))return {field,operator:op==='eq'?'isBlank':'isNotBlank',value:''};
  return {field,operator:op,value};
 }
 return null;
}

/** The saved condition list of a source (`[{field, operator: "Equals", value}]`) as server filters. */
function listFilters(filters:unknown):{server:ServerFilter[];complete:boolean}{
 if(!Array.isArray(filters))return {server:[],complete:true};
 const names:Readonly<Record<string,ServerOperator>>={equals:'eq',notequals:'ne',lessthan:'lt',
  lessorequal:'lte',greaterthan:'gt',greaterorequal:'gte',contains:'contains',startswith:'startsWith',
  isblank:'isBlank',isnotblank:'isNotBlank'};
 const server:ServerFilter[]=[];
 let complete=true;
 for(const entry of filters){
  const item=entry&&typeof entry==='object'?entry as {field?:unknown;operator?:unknown;value?:unknown}:{};
  const field=typeof item.field==='string'?item.field:'';
  const operator=names[String(item.operator??'').toLowerCase().replace(/[^a-z]/g,'')];
  if(!field||!operator){complete=false;continue;}
  const given=item.value;
  let value:string|ValueRef|null=null;
  if(typeof given==='string'||typeof given==='number'||typeof given==='boolean')value=String(given);
  else if(given&&typeof given==='object'){
   const source=given as {source?:unknown;key?:unknown};
   if(source.source==='Session')value={$value:'session:id'};
   else if(source.source==='PageState'&&typeof source.key==='string')value={$value:'state:'+source.key};
  }
  if(value===null){complete=false;continue;}
  server.push({field,operator,value:operator==='isBlank'||operator==='isNotBlank'?'':value});
 }
 return {server,complete};
}

/**
 * The server part and the browser part of one source's filter: its saved conditions (all of
 * them must hold) and its filter formula. With OR logic nothing is sent: the server ANDs.
 */
export function splitSourceFilter(input:{object:string;filters?:unknown;filterLogic?:string;
 filterFormula?:string;
 /** A field the server filters on: one it stores (a formula or a roll-up is the browser's). */
 stored?:(field:string)=>boolean}):SplitFilter{
 const stored=input.stored??(()=>true);
 const fromList=input.filterLogic==='OR'?{server:[],complete:false}:listFilters(input.filters);
 const server=[...fromList.server];
 const browser:string[]=[];
 for(const part of conjuncts(input.filterFormula??'')){
  const filter=serverPart(part,input.object,stored);
  // The server takes 20 filters at most: the rest is filtered in the browser.
  if(filter&&server.length<20)server.push(filter);
  else browser.push(part);
 }
 return {server,browser:browser.length?'='+(browser.length===1?browser[0]:'AND('+browser.join(', ')+')'):''};
}

/** The fields of an app's Objects the server can filter on: stored values, one lookup step deep. */
export function storedFields(objects:ReadonlyArray<{apiName:string;fields?:ReadonlyArray<{apiName:string;
 dataType?:string;relationship?:{targetObject?:string}|null}>}>):(object:string)=>(field:string)=>boolean{
 const byObject=new Map(objects.map(object=>[object.apiName,new Map((object.fields??[])
  .map(field=>[field.apiName,field]))]));
 const plain=(object:string,name:string):boolean=>{
  if(name==='Id')return true;
  const field=byObject.get(object)?.get(name);
  if(!field)return false;
  const type=String(field.dataType??'').toLowerCase().replace(/[^a-z]/g,'');
  return Boolean(type)&&!/formula|rollup|summary|autonumber/.test(type);
 };
 return object=>field=>{
  const dot=field.indexOf('.');
  if(dot<0)return plain(object,field);
  const lookup=byObject.get(object)?.get(field.slice(0,dot));
  const target=lookup?.relationship?.targetObject;
  return Boolean(target)&&plain(object,field.slice(0,dot))&&plain(String(target),field.slice(dot+1));
 };
}
