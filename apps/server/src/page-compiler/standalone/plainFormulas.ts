/**
 * Page converter, plain part: formula text -> plain TypeScript, the code the exported app
 * runs with no Une packages.
 *
 *   Display  "=LEFT(@Product.Name, 3)"  ->  left(field(ctx.row, "Name"), 3)
 *   Action   "=ACTIONS(GETRECORD(Cart, Key, @ThisPage.Key.Value, AS(c)), SCREEN(bill))"
 *            ->  const c = await getRecord("Cart", {Key: value(ctx.page, "Key.Value")});
 *                go("/pages/bill");
 *
 * There is no `$` object and no F.* / O.* helper: a value the page needs (the row, its
 * rows, its own state) is read from `ctx`, a record is read or saved through the plain
 * functions of data.ts, and a formula function is one of the small helpers that go into
 * that page's page.logic.ts (helpers.ts). Anything that cannot be converted is reported
 * as an issue, never left as formula text in a prop.
 */
import {Parser,type Expression} from '../../expression-engine/FormulaParser.js';
import {isNameValue} from '../../expression-engine/nameArgument.js';
import {screenArguments} from '../../expression-engine/screenTarget.js';
import {tokenize,PAGE_FORMULA_LIMITS} from '../../expression-engine/FormulaTokenizer.js';
import {parsePageReference,isBrowserOnlyReference,USER_FIELDS,assignedComponent,assignedProperty,
 type PageReference} from '../../expression-engine/PageReferences.js';
import {uiProperty} from '../../expression-engine/FormulaComponentState.js';
import {removedFormulaError} from '../code/removedFormulas.js';
import {formulaEntry} from '../code/formulaDictionary.js';
import {objectKey} from '../source/pageCodeNames.js';

export class PlainFormulaError extends Error {}

/** What a generated formula function calls from the outside. */
export type PlainCode={
 /** The TypeScript expression. */
 expr:string;
 /** The plain helpers of page.logic.ts it uses. */
 helpers:Set<string>;
 /** Objects whose rows it reads (the page loads them once). */
 objects:Set<string>;
 /** It reads the row it is drawn for (@Product.Name). */
 usesRow:boolean;
};
export type PlainActionCode={
 /** The statements of the action function. */
 lines:string[];
 helpers:Set<string>;
 objects:Set<string>;
 /** It opens or closes a page: the app routes it. */
 navigates:boolean;
 /** It reads or writes records: on the server it is ONE action, in ONE transaction. */
 data:boolean;
 /** Steps the app cannot do: they are reported, never left as code text. */
 issues:string[];
};
/** A displayed total the server works out (SUMIFS/COUNTIFS there is no row set for). */
export type PlainTotal={kind:string;object:string;field:string;
 /** Field -> the JavaScript of its value (resolved at open or sent as a marker). */
 criteria:Array<[string,string]>};
type Scope={
 /** Reading the row the component is drawn for (a list's row) or the tapped row. */
 usesRow:boolean;
 rowObject:string;
 /** AS(x) names bound here. */
 aliases:Set<string>;
 /** Action variables declared once at the top of the action (shared by every nested scope). */
 declared:Set<string>;
 /** An action: its steps may await. */
 action:boolean;
 loops:number;
 /** Inside a loop that declares its results before it: a result is assigned, not declared. */
 noDeclare?:boolean;
 /** Set once, and seen by every nested scope the action opens (an IF branch, a loop). */
 flags:{navigates:boolean;data:boolean};
 helpers:Set<string>;
 objects:Set<string>;
 issues:string[];
 /** The code runs on the server: records go through db, UI steps become effects. */
 server:boolean;
 /** Displayed totals the server can answer; returns their index, or undefined. */
 totals?:(total:PlainTotal)=>number|undefined;
};

const q=(value:unknown)=>JSON.stringify(value);
/** The type of the variable itself keeps the "never" control flow this file relies on. */
const fail:(message:string)=>never=(message)=>{throw new PlainFormulaError(message);};
const NAME=/^[A-Za-z][A-Za-z0-9_]{0,79}$/;
/** A row field, or one level of a lookup (OrderLine.Product.Code). */
const FIELD_PATH=/^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$/;
const RESERVED=new Set(['ctx','go','row','rows','page','event','company','user','permissions','sessionId','data']);

export function parsePlainFormula(source:string):Expression{
 const body=String(source??'').trim().replace(/^\s*=\s*/,'');
 if(!body)return {kind:'literal',value:''};
 try{return new Parser(tokenize(body,PAGE_FORMULA_LIMITS),PAGE_FORMULA_LIMITS.tokens).parse();}
 catch(error){return fail(error instanceof Error?error.message:'Invalid formula');}
}

const scopeOf=(rowObject:string,action:boolean,server=false):Scope=>({usesRow:false,rowObject,aliases:new Set(),declared:new Set(),
 action,loops:0,flags:{navigates:false,data:false},helpers:new Set(),objects:new Set(),issues:[],server});

/** The page value a reference names, as the generated app reads it. */
function pageValue(page:PageReference,scope:Scope):string{
 switch(page.kind){
  case 'session':return 'ctx.sessionId';
  case 'cart':return 'ctx.cartId';
  case 'till':
   scope.helpers.add('value');
   return 'value(ctx.page, '+q('till.'+page.field)+')';
  case 'device':
   scope.helpers.add('value');
   return 'value(ctx.page, '+q('device.'+page.field)+')';
  case 'user':{
   const field=USER_FIELDS[page.field];
   if(!field)fail('Unknown user value @ThisTenant.User.'+page.field);
   return 'field(ctx.user, '+q(field)+')';
  }
  case 'userField':
   if(!NAME.test(page.field))fail('Invalid user value @ThisTenant.User.'+page.field);
   return 'field(ctx.user, '+q('User.'+page.field)+')';
  case 'company':
   if(!NAME.test(page.field))fail('Invalid company value @ThisTenant.Company.'+page.field);
   return page.field==='Id'?'ctx.tenantId':'field(ctx.company, '+q(page.field)+')';
  case 'permission':
   if(!/^[A-Za-z_][A-Za-z0-9_.]{0,79}$/.test(page.name))fail('Invalid permission @ThisTenant.Permission.'+page.name);
   return 'ctx.permissions.includes('+q(page.name)+')';
  case 'selected':
   scope.helpers.add('value');
   return 'value(ctx.page, '+q(page.name+'.'+page.field)+')';
  case 'input':
   if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(page.key))fail('Invalid page value @ThisPage.Input.'+page.key);
   scope.helpers.add('value');
   return 'value(ctx.page, '+q('input.'+page.key)+')';
  case 'component':{
   scope.helpers.add('value');
   if(isBrowserOnlyReference(page))return 'value(ctx.page, '+q(page.name+'.'+page.key)+')';
   if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(page.key))fail('Invalid page value @ThisPage.'+page.name+'.'+page.key);
   const property=uiProperty(page.key)??page.key;
   return 'value(ctx.page, '+q(page.name+'.'+property)+')';
  }
 }
}

function reference(path:string,scope:Scope):string{
 scope.helpers.add('field');
 if(/(?:^|\.)(?:__proto__|prototype|constructor)(?:\.|$)/.test(path))fail('Invalid reference');
 let page:PageReference|null;
 try{page=parsePageReference(path);}catch(error){return fail(error instanceof Error?error.message:'Invalid page value');}
 if(page)return pageValue(page,scope);
 if(path.startsWith('$'))fail('Old $ references are no longer used');
 const parts=path.split('.');
 if(parts.some(part=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(part)))fail('Invalid reference @'+path);
 // AS(x) names, and LET names, are plain local variables.
 if(scope.aliases.has(parts[0])&&parts.length>1)return 'field('+parts[0]+', '+q(parts.slice(1).join('.'))+')';
 if(scope.aliases.has(parts[0])&&parts.length===1)return parts[0];
 // The event of the tap: the value typed, the row tapped.
 if(parts[0]==='event'||['recordId','value','index','label'].includes(parts[0])){
  const rest=parts[0]==='event'?parts.slice(1):parts;
  if(!rest.length)fail('Invalid event reference @'+path);
  if(rest.length===1&&['recordId','value','index','label'].includes(rest[0]))return 'ctx.event?.'+rest[0];
  if(rest.length===1&&rest[0]==='record')return 'ctx.event?.record';
  if(rest.length===2&&rest[0]==='record')return 'field(ctx.event?.record, '+q(rest[1])+')';
  if(rest.length>=2)fail('Invalid event reference @'+path);
 }
 if(parts[0]==='record'&&parts.length===2)return 'field(ctx.event?.record, '+q(parts[1])+')';
 // An action names a template, a page, a credential or a group by its name
 // (PRINT(smart_till_receipt_print, id)): that name is text, as the Une compiler takes it.
 if(parts.length===1&&scope.action&&NAME.test(path))return q(path);
 if(parts.length===1)fail('Bare @'+path+' is not supported; use @Object.Field');
 // The row the component is drawn for: a list row, the cart line, a card grid's row.
 if(scope.rowObject&&parts[0]===scope.rowObject&&parts.length===2){
  scope.usesRow=true;
  return 'field(ctx.row, '+q(parts[1])+')';
 }
 // A value reached through a lookup of that row (@OrderLine.Product.Code).
 if(scope.rowObject&&parts[0]===scope.rowObject&&parts.length>=3){
  scope.usesRow=true;
  scope.helpers.add('lookup');
  return 'lookup(ctx.row, '+q(parts.slice(1).join('.'))+')';
 }
 // Another Object's value on this row (@Product.ImageUrl in a cart line).
 if(parts.length>=2&&parts.length<=4){
  scope.usesRow=true;
  scope.helpers.add('lookup');
  return 'lookup(ctx.row, '+q(path)+')';
 }
 return fail('Invalid reference @'+path);
}

/* ---------- the functions a formula may call ---------- */
/** Formula name -> the plain helper of page.logic.ts. */
const HELPER_CALLS:Readonly<Record<string,string>>={
 TEXT:'text',VALUE:'number',UPPER:'upper',LOWER:'lower',PROPER:'proper',LEN:'len',CHAR:'chr',LEFT:'left',
 RIGHT:'right',MID:'mid',FIND:'find',SUBSTITUTE:'substitute',TRIM:'trim',LPAD:'lpad',RPAD:'rpad',FORMAT:'formatValue',
 CONTAINS:'contains',BEGINS:'begins',CONCAT:'concat',CONCATENATE:'concat',ISPICKVAL:'pickval',INCLUDES:'includes',
 ISNUMBER:'isNumber',ISBLANK:'isBlank',ISNULL:'isNull',ROUND:'roundValue',ROUNDUP:'roundUp',ROUNDDOWN:'roundDown',
 ABS:'absolute',INT:'intValue',FLOOR:'floorValue',CEILING:'ceilValue',MOD:'modValue',RANDBETWEEN:'randomBetween',
 MIN:'minValue',MAX:'maxValue',DATE:'dateOf',DATEVALUE:'dateValue',TODAY:'today',NOW:'nowValue',TIMENOW:'timeNow',
 DAY:'day',MONTH:'month',YEAR:'year',HOUR:'hour',MINUTE:'minute',SECOND:'second',WEEKDAY:'weekday',
 TIMEVALUE:'timeValue',ADDDAYS:'addDays',ADDMONTHS:'addMonths',GEOLOCATION:'geo',DISTANCE:'distance',
 COLLECTION:'collection',SUM:'sumOf'
};
/** COUNTIFS / SUMIFS … -> the plain function that reads the rows the page holds. */
const AGGREGATES:Readonly<Record<string,string>>={
 COUNTIFS:'countRows',SUMIFS:'sumRows',AVERAGEIFS:'averageRows',MINIFS:'minRows',MAXIFS:'maxRows'
};
/** Action step -> the plain function of data.ts that does it (each one calls a server route). */
const DATA_STEPS:Readonly<Record<string,string>>={
 CREATEPDF:'createPdf',EMAIL:'sendEmail',WHATSAPP:'sendWhatsApp',SMS:'sendSms',CALLOUT:'callout',
 PAGEVALUE:'pageValue',RUNONPAGE:'runOnPage',DEVICE:'deviceCommand',FLOW:'runFlow',WAIT:'waitFor',
 SIGNIN:'signIn',
 // GUESTLINK(App, RecordId, AS(x)): the server makes the record's guest link (x.Url).
 GUESTLINK:'guestLink',
 // Both run in the browser: the print frame, and the screen-pairing box.
 PRINT:'printTemplate',PAIRDISPLAY:'pairDisplay',
 // PAIRGUEST(App, RecordId): the same pairing box, as the record's guest (a table's tablet).
 PAIRGUEST:'pairGuest'};
/**
 * Steps the server runs on its own (`db.<step>`), instead of the browser making a second request
 * for each. A message and a Flow are collected and run AFTER the commit; a PDF and a guest link
 * run INSIDE the action, because the formula uses their result (x.Url). A callout stops the
 * action and is answered outside it (serverActionRuntime.ts).
 */
export const SERVER_STEP_CALLS:ReadonlySet<string>=new Set(['CALLOUT','EMAIL','WHATSAPP','SMS',
 'FLOW','CREATEPDF','GUESTLINK']);
/** Steps the server has no route for: reported, so nothing is silently dropped.
 * LOCKSCREEN and LOCATION run in the browser (data.ts lockScreen / whereIAm), so every
 * action step of the formula dictionary now has a plain conversion. */
export const NO_ROUTE_STEPS:ReadonlySet<string>=new Set<string>();

/* ---------- what this converter covers (coverage.ts and its test read these) ---------- */
/** Formula name -> the plain helper of page.logic.ts (a pure function of the dictionary). */
export const PLAIN_HELPER_CALLS:Readonly<Record<string,string>>=HELPER_CALLS;
/** COUNTIFS / SUMIFS … -> the plain function that reads the rows the page holds. */
export const PLAIN_AGGREGATES:Readonly<Record<string,string>>=AGGREGATES;
/** Action step -> the plain function of data.ts that does it. */
export const PLAIN_DATA_STEPS:Readonly<Record<string,string>>=DATA_STEPS;
/** Formulas that become JavaScript itself (IF -> ?:, AND -> &&, …). */
export const PLAIN_INLINE:ReadonlySet<string>=new Set(['IF','AND','OR','NOT','BLANKVALUE',
 'NULLVALUE','IFERROR']);
/** Formulas with their own case in expression()/steps() instead of a plain helper. */
export const PLAIN_SPECIAL:ReadonlySet<string>=new Set(['SUM','TENANT','CONNECTED','VERIFYPIN','PINSTATUS','CHANGEPIN',
 'ACTIONS','GETRECORD','CREATERECORD','UPDATERECORD','DELETERECORD','FOREACH','LET','WHILE',
 'LOOP','REPEAT','EXITLOOP','EXITSUB','SCREEN','CLOSESCREEN','INFOSCREEN','CONFIRMSCREEN',
 'LOCKSCREEN','LOCATION','AS']);

function helper(name:string,args:string[],scope:Scope):string{
 if(!HELPER_CALLS[name])fail(name+' has no plain conversion');
 scope.helpers.add(HELPER_CALLS[name]);
 return HELPER_CALLS[name]+'('+args.join(', ')+')';
}

function aggregate(name:string,node:Extract<Expression,{kind:'call'}>,scope:Scope):string{
 const object=literalName(node.args[0],name+' Object',NAME);
 const hasValue=name!=='COUNTIFS';
 const valueField=hasValue?literalName(node.args[1],name+' value field',FIELD_PATH):'';
 const pairs=node.args.slice(hasValue?2:1);
 if(pairs.length%2)fail(name+' needs Field, value pairs');
 // A total over a whole Object is asked of the server, never added up from loaded rows.
 const compiled:Array<[string,string]>=[],criteria:string[]=[];
 for(let index=0;index<pairs.length;index+=2){
  const field=literalName(pairs[index],name+' field',FIELD_PATH);
  const value=expression(pairs[index+1]!,scope);
  compiled.push([field,value]);
  criteria.push(objectKey(field)+': '+value);
 }
 scope.objects.add(object);
 scope.flags.data=true;
 if(scope.server){
  // db.count / db.sum / … : one statement on the database, inside the action's transaction.
  const call=AGGREGATE_CALLS[name]!;
  const where='{'+criteria.join(', ')+'}';
  return 'await db.'+call+'('+q(object)+(call==='count'?'':', '+q(valueField))+', '+where+')';
 }
 // A displayed total that does not read the row it is drawn for: the server answers it in the
 // page-open batch (page-open totals), so no whole table is loaded to add it up.
 const rowInCriteria=compiled.some(([,value])=>/\bctx\.row\b/.test(value));
 if(scope.totals&&!rowInCriteria){
  const index=scope.totals({kind:name,object,field:valueField,criteria:compiled});
  if(index!==undefined){scope.helpers.add('totalAt');return 'totalAt(ctx.totals, '+String(index)+')';}
 }
 scope.helpers.add(AGGREGATES[name]);
 const rows='(ctx.rows['+q(object)+'] ?? [])';
 const value=hasValue?', '+q(valueField):'';
 return AGGREGATES[name]+'('+rows+value+', {'+criteria.join(', ')+'})';
}
/** COUNTIFS / SUMIFS … -> the database total a server action asks for. */
const AGGREGATE_CALLS:Readonly<Record<string,string>>={COUNTIFS:'count',SUMIFS:'sum',
 AVERAGEIFS:'average',MINIFS:'min',MAXIFS:'max'};

/** A literal text of this expression holds a wildcard (* or ?). */
const hasWildcard=(node:Expression):boolean=>{
 if(node.kind==='literal')return typeof node.value==='string'&&/[*?]/.test(node.value);
 if(node.kind==='unary')return hasWildcard(node.value);
 if(node.kind==='binary')return hasWildcard(node.left)||hasWildcard(node.right);
 if(node.kind==='call')return node.args.some(hasWildcard);
 return false;
};

export function expression(node:Expression,scope:Scope):string{
 switch(node.kind){
  case 'literal':return node.value===null?'null':q(node.value);
  case 'reference':return reference(node.value,scope);
  case 'unary':{
   // Plain JavaScript: NOT -> !, - -> -x, + -> +x. An operator is never a helper.
   if(node.operator==='NOT')return '(!'+expression(node.value,scope)+')';
   return '('+node.operator+expression(node.value,scope)+')';
  }
  case 'binary':{
   const left=()=>expression(node.left,scope),right=()=>expression(node.right,scope);
   // Plain JavaScript operators: && || === !== < <= > >= + - * / % ** and one template string.
   if(node.operator==='AND'||node.operator==='OR')
    return '('+left()+(node.operator==='AND'?' && ':' || ')+right()+')';
   // A value joined into text is read once, blank as the empty string: never a cast
   // around a literal, which the compiler can see is already a string.
   if(node.operator==='&'){
    scope.helpers.add('text');
    return '(`${text('+left()+')}${text('+right()+')}`)';
   }
   if(['=','==','<>','!='].includes(node.operator)){
    const not=node.operator==='<>'||node.operator==='!=';
    // A * or ? in either text is a wildcard ("*cola*" contains, "cola*" starts with, "*cola"
    // ends with), read case-insensitively as the Page Builder reads it.
    const wildcard=hasWildcard(node.left)||hasWildcard(node.right);
    // A server action compares plain values as it always has; the wildcard rule is read where
    // it is written, so a page.server.ts only carries that helper when a formula uses one.
    if(!wildcard&&scope.server)return '('+left()+(not?' !== ':' === ')+right()+')';
    scope.helpers.add('equalValue');
    return '('+(not?'!':'')+'equalValue('+left()+', '+right()+'))';
   }
   if(['<','<=','>','>='].includes(node.operator))
    return '('+left()+' '+node.operator+' '+right()+')';
   if(node.operator==='^')return '('+left()+' ** '+right()+')';
   if(!['+','-','*','/','%'].includes(node.operator))fail('Operator '+node.operator+' has no plain conversion');
   return '('+left()+' '+node.operator+' '+right()+')';
  }
  case 'call':{
   const entry=formulaEntry(node.name);
   if(node.name==='SUM'){
    // SUM over the rows a list shows is the list's own sum: the rows are already here.
    if(node.args.length===1){
     scope.helpers.add('sumOf');
     scope.helpers.add('number');
     scope.usesRow=true;
     return 'sumOf('+expression(node.args[0],scope)+')';
    }
    scope.helpers.add('sumOf');
    return 'sumOf('+node.args.map(arg=>expression(arg,scope)).join(', ')+')';
   }
   if(AGGREGATES[node.name])return aggregate(node.name,node,scope);
   // TENANT("key"): a tenant setting, read once at sign-in (data.ts tenantValue).
   if(node.name==='TENANT'){
    if(node.args.length!==1)fail('TENANT needs one setting name');
    return 'tenantValue('+expression(node.args[0],scope)+')';
   }
   switch(node.name){
    case 'IF':{
     if(node.args.length<2||node.args.length>3)fail('IF needs a test, a then value and an else value');
     return '('+expression(node.args[0],scope)+' ? '+expression(node.args[1],scope)+' : '
      +(node.args[2]?expression(node.args[2],scope):'null')+')';
    }
    case 'AND':case 'OR':{
     if(!node.args.length)fail(node.name+' needs at least one value');
     return '('+node.args.map(arg=>expression(arg,scope)).join(node.name==='AND'?' && ':' || ')+')';
    }
    case 'NOT':{
     if(node.args.length!==1)fail('NOT needs one value');
     return '(!'+expression(node.args[0],scope)+')';
    }
    case 'BLANKVALUE':{
     if(node.args.length!==2)fail('BLANKVALUE needs a value and a fallback');
     // Plain JavaScript, read once: blank is null, undefined or the empty string.
     scope.helpers.add('blankValue');
     return 'blankValue('+expression(node.args[0],scope)+', '
      +expression(node.args[1],scope)+')';
    }
    case 'NULLVALUE':{
     if(node.args.length!==2)fail('NULLVALUE needs a value and a fallback');
     scope.helpers.add('nullValue');
     return 'nullValue('+expression(node.args[0],scope)+', '
      +expression(node.args[1],scope)+')';
    }
    case 'IFERROR':{
     if(node.args.length!==2)fail('IFERROR needs a value and a fallback');
     // Plain try/catch: a server value may await a total, so its arrow is async there.
     if(scope.server)return '(await (async () => { try { return '+expression(node.args[0],scope)
      +'; } catch { return '+expression(node.args[1],scope)+'; } })())';
     return '((() => { try { return '+expression(node.args[0],scope)
      +'; } catch { return '+expression(node.args[1],scope)+'; } })())';
    }
    // CONNECTED("whatsapp"): TRUE when that connector or callout is connected (data.ts).
    // The name may be a value (CONNECTED(BLANKVALUE(@ThisTenant.Company.X, "email"))), as
    // the Une runtime takes any name; data.ts ignores one it does not know.
    case 'CONNECTED':{
     if(node.args.length!==1)fail('CONNECTED needs one name, e.g. CONNECTED("whatsapp")');
     return 'isConnected('+expression(node.args[0]!,scope)+')';
    }
         // VERIFYPIN([user,] pin): the PIN is checked by the server, so only an action can wait for it.
     case 'VERIFYPIN':{
      if(!scope.action)fail('VERIFYPIN is checked on the server: use it in an action, not a displayed value');
      if(node.args.length<1||node.args.length>2)fail('VERIFYPIN needs a PIN, or a user and a PIN');
      // A server action checks it in its own transaction (serverSteps.ts), not as a request.
      scope.flags.data=true;
      const check=scope.server?'db.verifyPin':'verifyPin';
      return '(await '+check+'('+node.args.map(arg=>expression(arg,scope)).reverse().join(', ')+'))';
     }
     case 'CHANGEPIN':{
      if(!scope.action)fail('CHANGEPIN changes a PIN on the server: use it in an action, not a displayed value');
      if(node.args.length<2||node.args.length>3)fail('CHANGEPIN needs the old PIN and the new PIN');
      scope.flags.data=true;
      return '(await '+(scope.server?'db.changePin':'changePin')+'('+node.args.map(arg=>expression(arg,scope)).join(', ')+'))';
     }
     case 'PINSTATUS':{
      if(!scope.action)fail('PINSTATUS is asked of the server: use it in an action, not a displayed value');
      if(node.args.length<1||node.args.length>2)fail('PINSTATUS needs a person, and what to answer');
      scope.flags.data=true;
      return '(await '+(scope.server?'db.pinStatus':'pinStatus')+'('+node.args.map(arg=>expression(arg,scope)).join(', ')+'))';
     }
   }
   if(!entry)fail(node.name+' is not in the formula dictionary');
   if(entry.kind==='action')fail(node.name+' is an action; use it in an action formula');
   if(node.args.length<entry.min||node.args.length>entry.max)
    fail('Invalid argument count for '+node.name+' (expected '+entry.min+'-'+entry.max+')');
   const args=node.args.map(arg=>expression(arg,scope));
   // TEXT(value, "0.00") is FORMAT; TEXT(value) is plain text.
   if(node.name==='TEXT'&&args.length===2)return helper('FORMAT',args,scope);
   return helper(node.name,args,scope);
  }
 }
}

/* ---------------- actions ---------------- */
const indent=(lines:string[],by='  ')=>lines.map(line=>by+line);

function takeAlias(node:Expression|undefined,scope:Scope,label:string):string{
 if(node?.kind!=='call'||node.name!=='AS'||node.args.length!==1)fail(label);
 const alias=node.args[0]?.kind==='literal'||node.args[0]?.kind==='reference'?String(node.args[0].value):'';
 if(!NAME.test(alias)||RESERVED.has(alias))fail('Invalid result name '+alias);
 scope.aliases.add(alias);
 return alias;
}
const blankStep=(node:Expression|undefined)=>!node||node.kind==='literal'&&(node.value===''||node.value===null);

function pairsOf(args:readonly Expression[],scope:Scope,what:string):string{
 if(args.length%2)fail(what+' needs Field, value pairs');
 const pairs:string[]=[],seen=new Set<string>();
 for(let index=0;index<args.length;index+=2){
  const given=args[index];
  const field=given&&(given.kind==='literal'||given.kind==='reference')?String(given.value):'';
  // A criteria field may be one level of lookup (Product.AgeRestricted).
  if(!FIELD_PATH.test(field))fail('Invalid field name in '+what);
  if(seen.has(field))fail('Duplicate field '+field);
  seen.add(field);
  pairs.push(objectKey(field)+': '+expression(args[index+1]!,scope));
 }
 return '{'+pairs.join(', ')+'}';
}

/** A step, or an IF/ACTIONS holding steps, as plain statements. */
function steps(node:Expression,scope:Scope,out:string[]):void{
 if(blankStep(node))return;
 // @ThisPage.Button1.Disabled = … and @ThisPage.CashBox.Value = …: the component keeps the
 // value (React state), the same two rules the Une compiler uses (setProperty / setValue).
 if(node.kind==='binary'){
  const right=node.right;
  const property=assignedProperty(node as never);
  if(property){out.push('ctx.page.set('+q(property.name)+', '+q(property.property)+', '
   +expression(right,scope)+');');return;}
  const assigned=assignedComponent(node as never,scope.aliases);
  if(assigned){out.push('ctx.page.set('+q(assigned)+', \'Value\', '+expression(right,scope)+');');return;}
 }
 if(node.kind!=='call')fail('Expected an action step, found a value');
 // A formula taken out of the engine: the page cannot be converted (saved or published)
 // until it is rewritten; the message says with what.
 const removed=removedFormulaError(node.name);
 if(removed)fail(removed);
 const entry=formulaEntry(node.name);
 if(node.name==='ACTIONS'){
  for(const step of node.args)steps(step,scope,out);
  return;
 }
 if(node.name==='IF'){
  if(node.args.length<2||node.args.length>3)fail('IF needs a test, a then step and an else step');
  const then:string[]=[],otherwise:string[]=[];
  steps(node.args[1]!,{...scope},then);
  if(node.args[2])steps(node.args[2],{...scope},otherwise);
  if(!then.length&&!otherwise.length)return;
  if(!then.length){out.push('if (!'+expression(node.args[0]!,scope)+') {',...indent(otherwise),'}');return;}
  out.push('if ('+expression(node.args[0]!,scope)+') {',...indent(then),
   ...(otherwise.length?'} else {'.split('\n').concat(indent(otherwise)):[]),
   ...(otherwise.length?['}']:[]));
  if(!otherwise.length)out.push('}');
  return;
 }
 if(NO_ROUTE_STEPS.has(node.name)){
  scope.issues.push(node.name+' has no route on the server yet: this step is skipped');
  return;
 }
 if(!entry||entry.kind!=='action')fail(node.name+' is not an action step');
 if(node.args.length<entry.min||node.args.length>entry.max)
  fail('Invalid argument count for '+node.name+' (expected '+entry.min+'-'+entry.max+')');
 const args=[...node.args];
 const value=(arg:Expression|undefined)=>arg?expression(arg,scope):'undefined';
 switch(node.name){
  case 'GETRECORD':{
   const object=literal(args.shift(),'GETRECORD Object');
   const alias=takeAlias(args.pop(),scope,'GETRECORD needs AS(variable) at the end');
   scope.objects.add(object);
   scope.flags.data=true;
   out.push(declare(scope,alias)+alias+' = await '+(scope.server?'db.get(':'getRecord(')
    +q(object)+', '+pairsOf(args,scope,'GETRECORD')+');');
   return;
  }
  case 'CREATERECORD':case 'UPDATERECORD':{
   const object=literal(args.shift(),node.name+' Object');
   const id=node.name==='UPDATERECORD'?value(args.shift()):'';
   const alias=args.at(-1)?.kind==='call'&&(args.at(-1) as Extract<Expression,{kind:'call'}>).name==='AS'
    ?takeAlias(args.pop(),scope,'AS needs one name'):'';
   const values=pairsOf(args,scope,node.name);
   scope.objects.add(object);
   scope.flags.data=true;
   // EVERY write of an action is kept and saved with the rest in ONE transaction (in the
   // browser), or saved by the server inside the action's own transaction (db.create).
   const call=scope.server
    ?(node.name==='CREATERECORD'
      ?'await db.create('+q(object)+', '+values+')'
      :'await db.update('+q(object)+', '+id+', '+values+')')
    :(node.name==='CREATERECORD'
      ?'queueCreate('+q(object)+', '+values+')'
      :'queueUpdate('+q(object)+', '+id+', '+values+')');
   out.push(alias?declare(scope,alias)+alias+' = '+call+';':call+';');
   return;
  }
  case 'DELETERECORD':{
   const object=literal(args[0],'DELETERECORD Object');
   scope.objects.add(object);
   scope.flags.data=true;
   out.push(scope.server?'await db.remove('+q(object)+', '+value(args[1])+');'
    :'queueRemove('+q(object)+', '+value(args[1])+');');
   return;
  }
  case 'FOREACH':{
   const body=args.pop()!;
   const alias=takeAlias(args.pop(),scope,'FOREACH needs AS(item) before the step');
   // The item is the action's own variable when the action also sets that name (LET(item, …)
   // in the body, or after the loop): then each round assigns it. A `const item` there would
   // shadow the declared variable and the body's assignment would not build.
   const item=scope.declared.has(alias)?alias:'const '+alias;
   if(args[0]?.kind==='call'&&args.length===1){
    const inner:string[]=[];
    const itemScope={...scope,aliases:new Set([...scope.aliases,alias])};
    steps(body,itemScope,inner);
    out.push('for ('+item+' of collectionItems('+value(args[0])+')) {',...indent(inner),'}');
    scope.helpers.add('collectionItems');
    return;
   }
   const object=literal(args.shift(),'FOREACH Object');
   scope.objects.add(object);
   scope.flags.data=true;
   const inner:string[]=[];
   steps(body,{...scope,aliases:new Set([...scope.aliases,alias])},inner);
   out.push('for ('+item+' of await '+(scope.server?'db.list(':'list(')
    +q(object)+', '+pairsOf(args,scope,'FOREACH')+')) {',...indent(inner),'}');
   return;
  }
  case 'LET':{
   const name=literal(args[0],'variable name');
   if(RESERVED.has(name))fail('Reserved variable '+name);
   // A variable belongs to the action, not to the block: inside a loop the name already exists
   // (the loop declares it before itself when the body first names it), so every round ASSIGNS
   // it. A let here would make a fresh variable each round, and LET(n, n + 1) would read the one
   // it is declaring (TDZ) instead of the previous round's value.
   scope.aliases.add(name);
   // Declared once at the top of the action (compileActionFormula): Dim x = … then x = … is
   // LET(x, …) twice, and a second `let x` in the same function is a build error.
   out.push(name+' = '+value(args[1])+';');
   return;
  }
  case 'WHILE':{
   // A LET inside the body is the action's variable: a name first seen in the body is declared
   // once, here, before the loop, so every round assigns it (the one variable Page Builder keeps
   // in its map). Without this the body's LET(n, n + 1) declared a new n inside the block and
   // read it before it existed.
   const names=new Set<string>();
   letNamesIn(args[1]!,names);
   const fresh=[...names].filter(name=>!scope.declared.has(name));
   for(const name of fresh)scope.declared.add(name);
   if(fresh.length)out.push('let '+fresh.join(', ')+';');
   for(const name of names)scope.aliases.add(name);
   const inner:string[]=[];
   const loopScope:Scope={...scope,loops:scope.loops+1};
   steps(args[1]!,loopScope,inner);
   // The counter is the converter's, never the action's: a variable the action itself calls
   // "rounds" must stay the action's, in the test and in the body.
   const rounds=generatedName(scope,'rounds');
   out.push('for (let '+rounds+' = 0; '+expression(args[0]!,loopScope)+'; '+rounds+'++) {',
    '  if ('+rounds+' >= 1000) throw new Error("Do loop stopped after 1000 rounds");',
    ...indent(inner),'}');
   return;
  }
  case 'LOOP':{
   const alias=takeAlias(args[1],scope,'LOOP needs AS(item) after the number of times');
   const inner:string[]=[];
   steps(args[2]!,{...scope,loops:scope.loops+1,aliases:new Set([...scope.aliases,alias])},inner);
   const index=generatedName(scope,'index'),most=generatedName(scope,'most');
   out.push('for (let '+index+' = 1, '+most+' = Math.trunc('+value(args[0])+'); '
    +index+' <= '+most+'; '+index+'++) {',
    // As FOREACH: an item the action also sets is assigned, not re-declared as a const.
    '  '+(scope.declared.has(alias)?'':'const ')+alias+' = {Index: '+index+'};',
    ...indent(inner),'}');
   return;
  }
  case 'REPEAT':{
   // REPEAT(step, until, everySeconds, times): the step again until the condition is true.
   if(scope.loops)fail('REPEAT cannot be nested or run inside a loop');
   const [body,until,every,times]=args;
   if(!body||!until)fail('REPEAT needs a step and an until condition');
   // The step keeps its answer in a variable the code after the loop reads: declared here.
   const kept=new Set<string>();
   aliasNamesIn(body,kept);
   for(const name of kept){if(RESERVED.has(name))fail('Invalid result name '+name);scope.aliases.add(name);}
   const keptFresh=[...kept].filter(name=>!scope.declared.has(name));
   for(const name of keptFresh)scope.declared.add(name);
   if(keptFresh.length)out.push('let '+keptFresh.join(', ')+';');
   const inner:string[]=[];
   steps(body,{...scope,loops:scope.loops+1,noDeclare:true},inner);
   const mostValue=times?value(times):'10';
   const wait=every?value(every):'2';
   const tries=generatedName(scope,'tries'),most=generatedName(scope,'most');
   out.push('for (let '+tries+' = 0, '+most+' = Math.max(1, Math.min(200, Math.trunc(Number('
    +mostValue+') || 1))); '+tries+' < '+most+'; '+tries+'++) {',
    ...indent(inner),'  if ('+expression(until,scope)+') break;',
    '  if ('+tries+' < '+most+' - 1) await waitFor(0, '+wait+');','}');
   return;
  }
  case 'EXITLOOP':
   if(!scope.loops)fail('Exit For / Exit Do must be inside a loop');
   out.push('break;');
   return;
  case 'EXITSUB':out.push('return;');return;
    // LOCKSCREEN(): the till covers this screen until its PIN is typed (data.ts lockScreen).
    case 'LOCKSCREEN':out.push('lockScreen();');return;
    // LOCATION(AS(x)): the device's position (data.ts whereIAm, the browser asks for it).
    case 'LOCATION':{
     const alias=takeAlias(args[0],scope,'LOCATION needs AS(x)');
     out.push(declare(scope,alias)+alias+' = await whereIAm();');
     return;
    }
  case 'SCREEN':{
   const page=literal(args[0],'SCREEN page');
   // SCREEN(page, popup, recordId): the row the page is opened for travels in the address
   // (/pages/<page>?recordId=…), where the page and its record sets read it. A mode word
   // (popup, current, fullscreen…) and a MultiPage's tab come before it, so only a field of a
   // record (sc.Id, line.Id) or a worked-out value counts as the row.
   // SCREEN(page, [mode], [record], [MultiPage, tab]) in any order: the tab travels in the
   // address too (?tab=<MultiPage>:<id>), and the page opens that tab of that MultiPage.
   let shown:ReturnType<typeof screenArguments>|undefined;
   try{shown=screenArguments(args.slice(1));}catch{shown=undefined;}
   const MODES=new Set(['current','popup','fullscreen','forced','newwindow','second']);
   const record=shown?shown.record:args.slice(1).find(arg=>arg.kind==='reference'
    ?arg.value.includes('.')&&!MODES.has(arg.value.toLowerCase()):arg.kind!=='literal');
   const tab=shown?.multiPage!==undefined?'tab='+encodeURIComponent(shown.multiPage)+':'+String(shown.tab):'';
   // A SCREEN of a paired display (the customer display, or a tab of DisplayPages) updates
   // THAT display: it never moves the till to the display's page.
   const display=/(?:^|_)(?:customer_)?display/i.test(page)
    ||/display/i.test(String(shown?.multiPage??''));
   if(display){
    scope.flags.data=true;
    // The display opens tab n of its MultiPage (/screens/tab), never a Sub named "1": the
    // MultiPage's name travels with the tab, as the Builder's SCREEN sends it.
    const multiPage=shown?.multiPage!==undefined?String(shown.multiPage):'';
    const displayTab=shown?.tab!==undefined?String(shown.tab):'';
    // On the server it is the display's address: the browser sends it to the displays (data/actions.ts
    // displayTarget), never to the till itself.
    if(scope.server)out.push('effects.push({ go: '+q('/pages/'+page+(tab?'?'+tab:''))+' });');
    else out.push('await showOnDisplays('+q(page)+', '+q(multiPage)+', '+q(displayTab)+');');
    return;
   }
   const popup=shown?.mode==='popup'||shown?.mode==='fullscreen'||shown?.mode==='forced';
   const query=[...(tab?[tab]:[]),...(popup?['popup=1']:[])];
   const base='/pages/'+page+(query.length?'?'+query.join('&'):'');
   const target=record?'\''+base+(query.length?'&':'?')+"recordId=' + encodeURIComponent(String("
    +value(record)+'))':q(base);
   // A popup opens over the page the person is on: the till keeps its state and comes back
   // when CLOSESCREEN() closes it. It is not a route change.
   if(popup){
    out.push(scope.server?'effects.push({popup: {to: '+target+'}});':'openPopup('+target+');');
    return;
   }
   scope.flags.navigates=true;
   out.push('go('+target+');');
   return;
  }
  // CLOSESCREEN(): the popup closes; with no popup open nothing happens (the till stays).
  case 'CLOSESCREEN':
   out.push(scope.server?'effects.push({close: true});':'closeScreen();');
   return;
  case 'INFOSCREEN':{
   const message=value(args[0]);
   // On the server the message is an effect the browser shows, in order with the rest.
   const show=scope.server?'effects.push({dialog: {kind: \'info\', message: text('+message+')}});'
    :'await showInfo(text('+message+'));';
   if(blankStep(args[1])){out.push(show);scope.helpers.add('text');return;}
   const inner:string[]=[];
   steps(args[1]!,scope,inner);
   out.push(show,...inner);
   scope.helpers.add('text');
   return;
  }
  case 'CONFIRMSCREEN':{
   const yes:string[]=[],no:string[]=[];
   steps(args[1]!,scope,yes);
   steps(args[2]!,scope,no);
   scope.helpers.add('text');
   // A question needs the person: the server asks it, nothing is saved, then the action runs
   // again from the start with the answer (one transaction either way).
   const question=scope.server?'await ask(\'confirm\', text('+value(args[0])+'))'
    :'await askConfirm(text('+value(args[0])+'))';
   out.push('if ('+question+') {',...indent(yes.length?yes:['// nothing to do']),
    '} else {',...indent(no.length?no:['// nothing to do']),'}');
   return;
  }
     // CREATEPDF(…, AS(file)): the step's answer (the file it made) is kept.
    case 'CREATEPDF':{
     const last=args.at(-1);
     const alias=last?.kind==='call'&&last.name==='AS'?takeAlias(args.pop(),scope,'AS needs one name'):'';
     if(scope.server){
      // On the server, inside the action (serverActionRuntime.ts): the print service draws it
      // and the step keeps the file it made.
      scope.flags.data=true;
      out.push((alias?declare(scope,alias)+alias+' = ':'')+'await db.createPdf('
       +args.map(value).join(', ')+');');
      return;
     }
     out.push((alias?declare(scope,alias)+alias+' = ':'')+'await createPdf('
      +args.map(value).join(', ')+');');
     return;
    }
     default:{
    const call=DATA_STEPS[node.name];
    if(!call)fail(node.name+' has no plain conversion');
    // CALLOUT(…, AS(x)), GUESTLINK(…, AS(x)): the step's answer is kept.
    const last=args.at(-1);
    const alias=last?.kind==='call'&&last.name==='AS'
     ?takeAlias(args.pop(),scope,'AS needs one name'):'';
    // SIGNIN(user, pin, [page]): a page after it changes the route when the sign-in works.
    if(node.name==='SIGNIN'&&args.length>=2){
     out.push('await signIn('+args.slice(0,2).map(value).join(', ')+');');
     if(args.length>2){scope.flags.navigates=true;out.push('go('+(isNameValue(args[2],root=>scope.aliases.has(root))
      ?q('/pages/')+' + String('+value(args[2]!)+')':q('/pages/'+literalName(args[2],'SIGNIN page')))+');');}
     return;
    }
    // CALLOUT, a message, a Flow, a PDF and a guest link: `db.<step>` runs on the server (a
    // message and a Flow after the commit; a PDF and a guest link inside the action, since the
    // formula uses their result — serverActionRuntime.ts).
    if(scope.server&&SERVER_STEP_CALLS.has(node.name)){
     scope.flags.data=true;
     out.push((alias?declare(scope,alias)+alias+' = ':'')+'await db.'+call+'('
      +args.map(value).join(', ')+');');
     return;
    }
    out.push((alias?declare(scope,alias)+alias+' = ':'')+'await '+call+'('
     +args.map(value).join(', ')+');');
   return;
  }
 }
}

/** The word before a result name: `const` the first time, nothing in a loop that declares it. */
const declare=(scope:Scope,alias?:string):string=>
 scope.noDeclare||(alias!==undefined&&scope.declared.has(alias))?'':'const ';

/**
 * A name the converter makes for itself (a loop counter): readable, and never one the action
 * already uses, so it cannot shadow the action's own variable of that name.
 */
function generatedName(scope:Scope,base:string):string{
 let name=base;
 for(let n=2;scope.declared.has(name)||scope.aliases.has(name);n++)name=base+n;
 return name;
}

/** Every AS(name) inside a step, so a loop can declare its results before it. */
function aliasNamesIn(node:Expression,out:Set<string>):void{
 if(!node||typeof node!=='object')return;
 const record=node as {name?:string;args?:Expression[];left?:Expression;right?:Expression;value?:unknown};
 if(record.name==='AS'&&Array.isArray(record.args)&&record.args.length===1){
  const arg=record.args[0]!;
  const given=arg.kind==='literal'||arg.kind==='reference'?String(arg.value):'';
  if(NAME.test(given))out.add(given);
 }
 for(const arg of record.args??[])aliasNamesIn(arg,out);
 if(record.left)aliasNamesIn(record.left,out);
 if(record.right)aliasNamesIn(record.right,out);
 const inside=record.value as {kind?:unknown}|undefined;
 if(inside&&typeof inside==='object'&&'kind' in inside)aliasNamesIn(inside as Expression,out);
}

/** Every LET name inside a step: a loop declares them before it and assigns them each round. */
function letNamesIn(node:Expression,out:Set<string>):void{
 if(!node||typeof node!=='object')return;
 const record=node as {name?:string;args?:Expression[];left?:Expression;right?:Expression;value?:unknown};
 if(record.name==='LET'&&Array.isArray(record.args)&&record.args.length>=1){
  const arg=record.args[0]!;
  const given=arg.kind==='literal'||arg.kind==='reference'?String(arg.value):'';
  if(NAME.test(given)&&!RESERVED.has(given))out.add(given);
 }
 for(const arg of record.args??[])letNamesIn(arg,out);
 if(record.left)letNamesIn(record.left,out);
 if(record.right)letNamesIn(record.right,out);
 const inside=record.value as {kind?:unknown}|undefined;
 if(inside&&typeof inside==='object'&&'kind' in inside)letNamesIn(inside as Expression,out);
}

/** A bare name: a quoted string, or a name Page Builder writes bare (Cart, shop_front). */
function literalName(node:Expression|undefined,label:string,pattern=NAME):string{
 const value=node?.kind==='literal'||node?.kind==='reference'?node.value:null;
 if(typeof value!=='string'||!pattern.test(value))fail('Invalid '+label);
 return value;
}
const literal=(node:Expression|undefined,label:string):string=>literalName(node,label,NAME);

/** Object field -> TRUE when the field holds money (its type is Currency). */
type CurrencyField=(object:string,field:string)=>boolean;
let CURRENCY_FIELD:CurrencyField|null=null;
/** Run `make` knowing which fields are money, so a price reads as £3.40, not 3.4. */
export function withCurrencyFields<T>(objects:ReadonlyArray<{apiName:string;
 fields?:ReadonlyArray<{apiName:string;dataType?:string}>}>|null|undefined,make:()=>T):T{
 const byObject=new Map<string,Set<string>>();
 for(const object of objects??[]){
  const money=new Set<string>();
  for(const field of object.fields??[])
   if(/^currency$/i.test(String(field.dataType??'').trim()))money.add(field.apiName);
  byObject.set(object.apiName,money);byObject.set(object.apiName.toLowerCase(),money);
 }
 const before=CURRENCY_FIELD;
 CURRENCY_FIELD=(object,field)=>Boolean(byObject.get(object)?.has(field)
  ??byObject.get(object.toLowerCase())?.has(field));
 try{return make();}finally{CURRENCY_FIELD=before;}
}

/** A display formula -> the body of a formula function. */
export function compileDisplayFormula(source:string,rowObject:string):PlainCode{
 const scope=scopeOf(rowObject,false);
 const parsed=parsePlainFormula(source);
 const expr=expression(parsed,scope);
 // A price shown on its own (@Product.Price): money, with the tenant's currency.
 const parts=parsed.kind==='reference'?parsed.value.split('.'):[];
 if(parts.length===2&&parts[0]===rowObject&&CURRENCY_FIELD?.(rowObject,parts[1]!)){
  scope.helpers.add('money');
  return {expr:'money('+expr+')',helpers:scope.helpers,objects:scope.objects,usesRow:scope.usesRow};
 }
 return {expr,helpers:scope.helpers,objects:scope.objects,usesRow:scope.usesRow};
}

/** Every variable an action sets (LET names and AS results; a loop's own item is not one). */
function actionVariableNames(node:Expression,out:Set<string>):void{
 if(!node||typeof node!=='object')return;
 const record=node as {name?:string;args?:Expression[];left?:Expression;right?:Expression;value?:unknown};
 const given=(arg:Expression|undefined):string=>{
  const value=arg?.kind==='literal'||arg?.kind==='reference'?String(arg.value):'';
  return NAME.test(value)&&!RESERVED.has(value)?value:'';
 };
 if(record.name==='LET'){const name=given(record.args?.[0]);if(name)out.add(name);}
 if(record.name==='AS'){const name=given(record.args?.[0]);if(name)out.add(name);}
 const args=record.args??[];
 args.forEach((arg,index)=>{
  // FOREACH(…, AS(item), body) / LOOP(times, AS(item), body): item is the loop's const.
  const loopItem=(record.name==='FOREACH'&&index===args.length-2)||(record.name==='LOOP'&&index===1);
  if(!loopItem)actionVariableNames(arg,out);
 });
 if(record.left)actionVariableNames(record.left,out);
 if(record.right)actionVariableNames(record.right,out);
 const inside=record.value as {kind?:unknown}|undefined;
 if(inside&&typeof inside==='object'&&'kind' in inside)actionVariableNames(inside as Expression,out);
}

/**
 * An action's variables belong to the action, as Page Builder keeps them in one map: declared
 * once at the top, assigned wherever the steps set them. Declaring at the first LET instead
 * broke Dim x = … then x = … (LET twice -> `let x` twice, a build error) and a variable first
 * set inside an IF/loop branch then read after it.
 */
function actionLines(source:string,scope:Scope):string[]{
 const parsed=parsePlainFormula(source);
 const names=new Set<string>();
 actionVariableNames(parsed,names);
 const out:string[]=[];
 if(names.size){
  out.push('let '+[...names].join(', ')+';');
  for(const name of names){scope.aliases.add(name);scope.declared.add(name);}
 }
 steps(parsed,scope,out);
 return out;
}

/** An action formula -> the statements of an action function. */
export function compileActionFormula(source:string,rowObject:string):PlainActionCode{
 const scope=scopeOf(rowObject,true);
 const out=actionLines(source,scope);
 return {lines:out,helpers:scope.helpers,objects:scope.objects,navigates:scope.flags.navigates,
  data:scope.flags.data,issues:scope.issues};
}

/**
 * The same action formula for the server (page.server.ts): records go through `db` inside the
 * action's one transaction, and every UI step is an effect the browser applies in order.
 */
export function compileServerActionFormula(source:string,rowObject:string):PlainActionCode{
 const scope=scopeOf(rowObject,true,true);
 const out=actionLines(source,scope);
 return {lines:out,helpers:scope.helpers,objects:scope.objects,navigates:scope.flags.navigates,
  data:scope.flags.data,issues:scope.issues};
}

/** A display formula whose totals the server answers: `collect` allocates their index. */
export function compileDisplayFormulaWithTotals(source:string,rowObject:string,
 collect:(total:PlainTotal)=>number|undefined):{code:PlainCode;used:(total:PlainTotal)=>boolean}{
 const used=new Set<PlainTotal>();
 const scope=scopeOf(rowObject,false);
 scope.totals=(total)=>{used.add(total);return collect(total);};
 const parsed=parsePlainFormula(source);
 const expr=expression(parsed,scope);
 const parts=parsed.kind==='reference'?parsed.value.split('.'):[];
 if(parts.length===2&&parts[0]===rowObject&&CURRENCY_FIELD?.(rowObject,parts[1]!)){
  scope.helpers.add('money');
  return {code:{expr:'money('+expr+')',helpers:scope.helpers,objects:scope.objects,usesRow:scope.usesRow},
   used:total=>used.has(total)};
 }
 return {code:{expr,helpers:scope.helpers,objects:scope.objects,usesRow:scope.usesRow},
  used:total=>used.has(total)};
}
