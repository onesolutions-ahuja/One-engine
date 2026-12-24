/**
 * Une formula library: the plain functions that generated page code calls.
 *
 * The page converter (formulaDictionary.ts + generateCode.ts) turns every
 * formula into ordinary JavaScript. Operators, IF, AND, OR, NOT, BLANKVALUE and
 * IFERROR become JavaScript control flow; every other function becomes a call
 * to one function below, e.g. LEFT(@Product.Name, 3) -> F.LEFT($.f(row,"Name"), 3).
 *
 * Nothing here parses or interprets formula text. The same file runs in the
 * browser (display formulas, instant taps) and on the server (actions), so a
 * formula gives the same value in both places.
 */
import {cleanFormulaNumber,evaluateFormulaBinary,evaluateFormulaUnary,formulaEquals,pageFormulaTruth} from '../../expression-engine/FormulaParser.js';
import {roundFormulaNumber} from '../../expression-engine/FormulaNumeric.js';
import {formulaFormat} from '../../expression-engine/FormulaFormat.js';
import {matchesExcelWildcard,hasExcelWildcardCriteria} from '../../expression-engine/FormulaWildcard.js';
import {
 evaluateFormulaDateBinary,formulaAddDays,formulaAddMonths,formulaDateParts,formulaDateText,
 formulaDateTimeParts,formulaNowIsoDateTime,formulaTimeText,formulaWeekday,isFormulaDate,parseFormulaDateTime
} from '../../expression-engine/FormulaDate.js';
import {createNamedFormulaCollection,sumFormulaCollection,validFormulaCollectionName} from '../../expression-engine/FormulaCollection.js';

/** What a time-aware function needs from the page (clock and the user's time zone). */
export type FormulaClock={now():Date;timeZone():string};

const text=(value:unknown):string=>value===null||value===undefined?'':String(value);
const formulaText=(value:unknown):string=>typeof value==='boolean'?(value?'TRUE':'FALSE'):text(value);
const points=(value:unknown):string[]=>Array.from(text(value));
/** Number argument; blank counts as 0 (as in Excel). */
const num=(value:unknown):number=>{
 const result=typeof value==='number'?value:value===null||value===undefined?0
  :typeof value==='string'?(value.trim()?Number(value):0):NaN;
 if(!Number.isFinite(result))throw Error('Expected a finite number');
 return result;
};
const finite=(value:number):number=>{
 if(!Number.isFinite(value))throw Error('Formula result must be finite');
 return value;
};
const isBlank=(value:unknown):boolean=>value===null||value===undefined||value==='';
/** Errors IFERROR must not hide: a total still loading, a device step or a server-only step
 * the action pauses for. The fallback would otherwise show (or save) a wrong value. */
const passesIfError=(error:unknown):boolean=>Boolean(error&&typeof error==='object'
 &&((error as {notHeld?:unknown}).notHeld===true||(error as {passThrough?:unknown}).passThrough===true));
/** A date-time as its day in the business time zone (a Date stays as it is; blank stays blank). */
function businessDay(value:unknown,timeZone:string):string{
 const raw=value instanceof Date?value.toISOString():text(value);
 if(!raw||isFormulaDate(raw))return raw;
 try{return formulaDateText(formulaDateParts(parseFormulaDateTime(raw,timeZone),timeZone));}
 catch{return raw.slice(0,10);}
}

/** Operators used by generated code. */
export const O={
 /** Formula truth (one rule on the page): FALSE, 0, blank and "FALSE" are false, anything else true. */
 t:(value:unknown):boolean=>pageFormulaTruth(value),
 /** A page, template, provider... name that comes from a value (an app setting, a variable). */
 name(value:unknown,label:string):string{
  const name=text(value).trim();
  if(!name)throw Error('No '+label+' chosen: the setting or value it comes from is blank');
  if(!/^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$/.test(name))throw Error('Invalid '+label+': '+name.slice(0,80));
  return name;
 },
 /** Binary operator. `wildcard` is set when the left side is a record field, so
  * @Product.Name = "*cola*" matches like Excel. Dates compare and add as dates. */
 b(operator:string,left:unknown,right:unknown,wildcard=false,timeZone='UTC'):unknown{
  const temporal=evaluateFormulaDateBinary(operator,left,right,timeZone);
  if(temporal.handled)return temporal.value;
  return evaluateFormulaBinary(operator,left,right,wildcard);
 },
 u:(operator:string,value:unknown):unknown=>evaluateFormulaUnary(operator,value),
 /** Text join (&): blank is "", TRUE/FALSE as TEXT() writes them. */
 s:(value:unknown):string=>formulaText(value),
 /** a / b: dividing by zero is the #DIV/0! error (never Infinity). */
 div(left:number,right:number):number{
  if(right===0)throw Error('#DIV/0! (divided by zero)');
  return cleanFormulaNumber(finite(left/right));
 },
 /** = as in Excel: "5" = 5, blank = 0 = "", text ignores upper/lower case. */
 eq:(left:unknown,right:unknown):boolean=>formulaEquals(left,right),
 /** A + - * result without floating-point noise (money stays exact to the penny). */
 n:(value:number):number=>cleanFormulaNumber(finite(value)),
 /** a % b as Excel's MOD: the divisor's sign. */
 mod(left:number,right:number):number{
  if(right===0)throw Error('Formula modulo by zero');
  return cleanFormulaNumber(finite(left-right*Math.floor(left/right)));
 },
 /** A date-time compared with a day: its day in the business time zone. */
 day:(value:unknown,timeZone:string):string=>businessDay(value,timeZone),
 blank:isBlank,
 nul:(value:unknown):boolean=>value===null||value===undefined,
 /** IFERROR: the second value when the first throws. */
 tryOr<T>(first:()=>T,second:()=>T):T{try{return first();}catch(error){if(passesIfError(error))throw error;return second();}},
 async tryOrAsync<T>(first:()=>Promise<T>,second:()=>Promise<T>):Promise<T>{
  try{return await first();}catch(error){if(passesIfError(error))throw error;return second();}
 },
 /** FOREACH over COLLECTION()/TABLE(): its items. */
 items(collection:unknown):unknown[]{
  if(Array.isArray(collection))return collection;
  const items=(collection as {items?:unknown}|null)?.items;
  return Array.isArray(items)?items:[];
 },
 /** SUM over the rows a list shows (a cart summary). Only a complete, bounded set (at most
  * 200 rows) is summed, so a partial page never shows a misleading total. */
 sumRows(rows:unknown,value:(row:Record<string,unknown>)=>unknown):number{
  const partial=rows as {partial?:unknown;loaded?:unknown;total?:unknown}|null;
  if(partial&&typeof partial==='object'&&partial.partial===true)
   throw Error('SUM over the list needs all its rows: '+String(partial.loaded)+' of '+String(partial.total)+' are loaded');
  if(!Array.isArray(rows))throw Object.assign(Error('SUM over the list\'s rows: the rows are not here yet'),{notHeld:true});
  if(rows.length>200)throw Error('SUM over a list adds at most 200 rows; this list has '+rows.length);
  let sum=0;
  for(const row of rows){
   const item=value((row??{}) as Record<string,unknown>);
   if(isBlank(item))continue;
   const amount=typeof item==='number'?item:typeof item==='string'&&item.trim()?Number(item):NaN;
   if(!Number.isFinite(amount))throw Error('SUM needs numbers; one row gives '+JSON.stringify(item));
   sum+=amount;
  }
  return Math.round(finite(sum)*1e9)/1e9;
 },
 /** LOOP(times, …): a whole number from 0 to 500 (a clear error above, never a silent cut). */
 times(value:unknown):number{
  const count=Math.trunc(num(value));
  if(count<0||count>500)throw Error('LOOP runs from 0 to 500 times (asked for '+count+')');
  return count;
 },
 /** A finished formula value: numbers must be finite. */
 out(value:unknown):unknown{if(typeof value==='number')finite(value);return value;}
};

/** Criteria and saved fields as the page code writes them ({Status: "Open"}) or as pairs. */
export function toPairs<T=unknown>(value:unknown):Array<[string,T]>{
 if(Array.isArray(value))return value as Array<[string,T]>;
 return value&&typeof value==='object'?Object.entries(value as Record<string,T>):[];
}

/** Criteria matching shared by GETRECORD, COUNTIFS, SUMIFS, FOREACH on rows in memory.
 * Same rules as the server Record API: blank matches blank, text compares
 * case-sensitively unless it has wildcards (* ?), numbers and booleans as text. */
export function criteriaMatch(rowValue:unknown,wanted:unknown):boolean{
 if(isBlank(wanted))return isBlank(rowValue);
 if(hasExcelWildcardCriteria(wanted))return matchesExcelWildcard(text(rowValue),wanted);
 if(isBlank(rowValue))return false;
 // A day (TODAY(), "2026-11-18") matches a Date or Date/Time field on that day (UTC, like
 // the Record API), so SUMIFS(Invoice, Total, InvoiceDate, TODAY()) agrees with COUNTIFS.
 const day=text(wanted);
 if(/^\d{4}-\d{2}-\d{2}$/.test(day)){
  const value=rowValue instanceof Date?rowValue.toISOString():text(rowValue);
  if(/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(value))return value.slice(0,10)===day;
 }
 return text(rowValue)===text(wanted);
}
export const rowMatches=(row:Readonly<Record<string,unknown>>,criteria:ReadonlyArray<readonly [string,unknown]>)=>
 criteria.every(([field,wanted])=>criteriaMatch(fieldValue(row,field),wanted));
/** Field or one-level Lookup.Field value of a row (related values arrive as "Lookup.Field"). */
export function fieldValue(row:Readonly<Record<string,unknown>>|null|undefined,field:string):unknown{
 if(!row)return undefined;
 if(Object.prototype.hasOwnProperty.call(row,field))return row[field];
 const dot=field.indexOf('.');
 if(dot>0){
  const related=row[field.slice(0,dot)+'__r']??row[field.slice(0,dot)];
  if(related&&typeof related==='object'&&!Array.isArray(related))
   return (related as Record<string,unknown>)[field.slice(dot+1)];
 }
 return undefined;
}
/** Numeric aggregate over rows: SUMIFS, AVERAGEIFS, MINIFS, MAXIFS, COUNTIFS. */
export function aggregateRows(kind:string,rows:ReadonlyArray<Readonly<Record<string,unknown>>>,valueField:string):number|string{
 if(kind==='COUNTIFS')return rows.length;
 const raw=rows.map(row=>fieldValue(row,valueField)).filter(value=>!isBlank(value));
 // MINIFS/MAXIFS of dates: the earliest/latest date itself (same answer as the database).
 if((kind==='MINIFS'||kind==='MAXIFS')&&raw.length&&raw.every(value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value))){
  const sorted=(raw as string[]).map(value=>({value,at:Date.parse(value.length===10?value+'T00:00:00Z':value)})).sort((a,b)=>a.at-b.at);
  const pick=kind==='MINIFS'?sorted[0]!:sorted.at(-1)!;
  return pick.value.length===10?pick.value:new Date(pick.at).toISOString();
 }
 const values=raw.map(num);
 if(kind==='SUMIFS')return finite(values.reduce((sum,value)=>sum+value,0));
 if(!values.length)return 0;
 if(kind==='AVERAGEIFS')return finite(values.reduce((sum,value)=>sum+value,0)/values.length);
 if(kind==='MINIFS')return Math.min(...values);
 if(kind==='MAXIFS')return Math.max(...values);
 throw Error('Unknown aggregate '+kind);
}

/** Every pure formula function, one plain function each. */
export const F={
 TEXT:(value:unknown)=>formulaText(value),
 VALUE:(value:unknown)=>num(value),
 UPPER:(value:unknown)=>text(value).toUpperCase(),
 LOWER:(value:unknown)=>text(value).toLowerCase(),
 PROPER:(value:unknown)=>text(value).toLowerCase()
  .replace(/(^|[^\p{L}\p{N}])(\p{L})/gu,(_match:string,prefix:string,letter:string)=>prefix+letter.toUpperCase()),
 LEN:(value:unknown)=>points(value).length,
 CHAR(code:unknown){
  const value=Math.trunc(num(code));
  if(value<1||value>1114111)throw Error('CHAR needs a character code from 1 to 1114111');
  return String.fromCodePoint(value);
 },
 LEFT:(value:unknown,count:unknown=1)=>points(value).slice(0,Math.max(0,Math.trunc(num(count)))).join(''),
 RIGHT(value:unknown,count:unknown=1){
  const length=Math.max(0,Math.trunc(num(count)));
  return length===0?'':points(value).slice(-length).join('');
 },
 MID(value:unknown,start:unknown,count:unknown){
  const from=Math.max(1,Math.trunc(num(start)))-1;
  return points(value).slice(from,from+Math.max(0,Math.trunc(num(count)))).join('');
 },
 FIND(needle:unknown,haystack:unknown,start:unknown=1){
  const hay=points(haystack),find=points(needle);
  for(let index=Math.max(0,Math.trunc(num(start))-1);index<=hay.length-find.length;index++)
   if(find.every((point,offset)=>hay[index+offset]===point))return index+1;
  return 0;
 },
 SUBSTITUTE:(value:unknown,old:unknown,replacement:unknown)=>text(old)===''?text(value)
  :text(value).split(text(old)).join(text(replacement)),
 TRIM:(value:unknown)=>text(value).trim().replace(/\s+/g,' '),
 LPAD(value:unknown,length:unknown,pad:unknown=' '){
  const size=Math.max(0,Math.min(1000,Math.trunc(num(length)))),fill=points(pad).length?points(pad):[' '];
  const chars=points(value);
  if(chars.length>=size)return chars.slice(0,size).join('');
  const out:string[]=[];
  while(out.length<size-chars.length)out.push(fill[out.length%fill.length]);
  return out.join('')+chars.join('');
 },
 RPAD(value:unknown,length:unknown,pad:unknown=' '){
  const size=Math.max(0,Math.min(1000,Math.trunc(num(length)))),fill=points(pad).length?points(pad):[' '];
  const chars=points(value);
  if(chars.length>=size)return chars.slice(0,size).join('');
  const out:string[]=[];
  while(out.length<size-chars.length)out.push(fill[out.length%fill.length]);
  return chars.join('')+out.join('');
 },
 CONTAINS:(value:unknown,part:unknown)=>text(value).includes(text(part)),
 BEGINS:(value:unknown,part:unknown)=>text(value).startsWith(text(part)),
 // TRUE/FALSE as TEXT() and & write them ("TRUE", never "true").
 CONCAT:(...values:unknown[])=>values.map(formulaText).join(''),
 CONCATENATE:(...values:unknown[])=>values.map(formulaText).join(''),
 ISPICKVAL:(value:unknown,option:unknown)=>text(value)===text(option),
 INCLUDES:(value:unknown,option:unknown)=>text(value).split(';').filter(Boolean).includes(text(option)),
 ISNUMBER:(value:unknown)=>typeof value==='number'&&Number.isFinite(value)
  ||typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value)),
 ISBLANK:(value:unknown)=>isBlank(value),
 ISNULL:(value:unknown)=>value===null||value===undefined,
 ROUND:(value:unknown,digits:unknown=0)=>roundFormulaNumber(num(value),num(digits),'ROUND'),
 ROUNDUP:(value:unknown,digits:unknown=0)=>roundFormulaNumber(num(value),num(digits),'ROUNDUP'),
 ROUNDDOWN:(value:unknown,digits:unknown=0)=>roundFormulaNumber(num(value),num(digits),'ROUNDDOWN'),
 ABS:(value:unknown)=>Math.abs(num(value)),
 INT:(value:unknown)=>Math.floor(num(value)),
 FLOOR:(value:unknown)=>Math.floor(num(value)),
 CEILING:(value:unknown)=>Math.ceil(num(value)),
 MOD(value:unknown,divisor:unknown){
  const by=num(divisor);
  if(by===0)throw Error('Formula modulo by zero');
  // Excel: the result has the divisor's sign (MOD(-3, 2) is 1).
  const of=num(value);
  return cleanFormulaNumber(finite(of-by*Math.floor(of/by)));
 },
 /** A random whole number from low to high (both included), from the secure random source. */
 RANDBETWEEN(low:unknown,high:unknown){
  const a=Math.ceil(num(low)),b=Math.floor(num(high));
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<a)throw Error('RANDBETWEEN needs low <= high');
  const span=b-a+1;
  if(span>2**32)throw Error('RANDBETWEEN range is too large');
  const buffer=new Uint32Array(1);
  // Reject the top sliver so every number is equally likely. The server isolate
  // supplies crypto from the host's secure source; a runtime without it (an
  // insecure browser context) falls back instead of failing the whole action.
  const limit=Math.floor(2**32/span)*span;
  const secure=(globalThis as {crypto?:{getRandomValues?:(a:Uint32Array)=>void}}).crypto;
  if(typeof secure?.getRandomValues==='function'){
   do secure.getRandomValues(buffer);while(buffer[0]>=limit);
  }else{
   do buffer[0]=Math.floor(Math.random()*2**32);while(buffer[0]>=limit);
  }
  return a+buffer[0]%span;
 },
 MIN:(...values:unknown[])=>Math.min(...values.map(num)),
 MAX:(...values:unknown[])=>Math.max(...values.map(num)),
 DATE(year:unknown,month:unknown,day:unknown){
  const y=Math.trunc(num(year)),m=Math.trunc(num(month)),d=Math.trunc(num(day));
  if(y<1||y>9999||m<1||m>12||d<1||d>31)throw Error('Invalid DATE arguments');
  const value=String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
  if(!isFormulaDate(value))throw Error('Invalid DATE arguments');
  return value;
 },
 DATEVALUE(clock:FormulaClock,value:unknown){
  const raw=text(value);
  if(isFormulaDate(raw))return raw;
  return formulaDateText(formulaDateParts(parseFormulaDateTime(raw,clock.timeZone()),clock.timeZone()));
 },
 TODAY:(clock:FormulaClock)=>formulaDateText(formulaDateParts(clock.now(),clock.timeZone())),
 /** Date and time to the minute (agreed: no seconds); TIMENOW keeps seconds. */
 NOW:(clock:FormulaClock)=>formulaNowIsoDateTime(clock.now()),
 TIMENOW:(clock:FormulaClock)=>formulaTimeText(clock.now(),clock.timeZone()),
 FORMAT:(clock:FormulaClock,value:unknown,pattern:unknown)=>formulaFormat(value,pattern,clock.timeZone()),
 DAY:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).day,
 MONTH:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).month,
 YEAR:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).year,
 HOUR:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).hour,
 MINUTE:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).minute,
 SECOND:(clock:FormulaClock,value:unknown)=>formulaDateTimeParts(text(value),clock.timeZone()).second,
 WEEKDAY:(clock:FormulaClock,value:unknown)=>formulaWeekday(formulaDateTimeParts(text(value),clock.timeZone())),
 TIMEVALUE(clock:FormulaClock,value:unknown){
  const raw=text(value);
  const time=/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?$/.exec(raw);
  if(time)return time[1]+':'+time[2]+':'+(time[3]??'00')+'.'+(time[4]??'').padEnd(3,'0');
  return formulaTimeText(parseFormulaDateTime(raw,clock.timeZone()),clock.timeZone());
 },
 ADDDAYS:(clock:FormulaClock,value:unknown,days:unknown)=>formulaAddDays(text(value),num(days),clock.timeZone()),
 ADDMONTHS:(clock:FormulaClock,value:unknown,months:unknown)=>formulaAddMonths(text(value),num(months),clock.timeZone()),
 GEOLOCATION(latitude:unknown,longitude:unknown){
  const lat=num(latitude),lon=num(longitude);
  if(lat< -90||lat>90||lon< -180||lon>180)throw Error('Invalid geolocation');
  return {latitude:lat,longitude:lon};
 },
 DISTANCE(first:unknown,second:unknown,unit:unknown){
  const point=(value:unknown)=>{
   const item=value as {latitude?:unknown;longitude?:unknown}|null;
   if(!item||typeof item!=='object')throw Error('Invalid geolocation');
   return F.GEOLOCATION(item.latitude,item.longitude);
  };
  const a=point(first),b=point(second),rad=(deg:number)=>deg*Math.PI/180;
  const lat=rad(b.latitude-a.latitude),lon=rad(b.longitude-a.longitude);
  const h=Math.sin(lat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(lon/2)**2;
  const km=6371.0088*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
  const which=text(unit).toLowerCase();
  if(which==='km')return km;
  if(which==='mi')return km/1.609344;
  throw Error('DISTANCE unit must be km or mi');
 },
 // A blank item (an empty page value) is no item; a collection of only blanks is empty.
 COLLECTION(name:unknown,...values:unknown[]){
  const given=values.filter(value=>!(isBlank(value)||typeof value==='string'&&!value.trim()));
  if(given.length)return createNamedFormulaCollection(name,given);
  if(!validFormulaCollectionName(name))return createNamedFormulaCollection(name,[]);
  return {name,items:[]};
 },
 /** SUM(collection), or SUM(a, b, ...) of numbers and collections as in Excel. */
 SUM:(...values:unknown[])=>values.length===1?sumFormulaCollection(values[0],{})
  :cleanFormulaNumber(finite(values.reduce<number>((total,value)=>total
   +(value&&typeof value==='object'?Number(sumFormulaCollection(value,{})):num(value)),0)))
};
export type FormulaFunctions=typeof F;
