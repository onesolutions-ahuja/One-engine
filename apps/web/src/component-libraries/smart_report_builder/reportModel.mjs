/** Smart Report Builder: pure helpers (no fetching, no DOM). The server owns every rule;
 * these only shape what the builder offers and how values are shown. */

export const DATE_PRESETS=[
 ["all","All time"],["today","Today"],["yesterday","Yesterday"],["this_week","This week"],["last_week","Last week"],
 ["this_month","This month"],["last_month","Last month"],["this_year","This year"],["last_year","Last year"],
 ["last_7_days","Last 7 days"],["last_30_days","Last 30 days"],["custom","Custom range"]
];
export const SUMMARIES=[["COUNT","Count"],["SUM","Sum"],["AVG","Average"],["MIN","Min"],["MAX","Max"]];
export const OPERATORS=[
 ["eq","equals"],["ne","not equal to"],["lt","less than"],["lte","less or equal"],["gt","greater than"],
 ["gte","greater or equal"],["contains","contains"],["startsWith","starts with"],["in","is one of (a, b, c)"],
 ["isBlank","is blank"],["isNotBlank","is not blank"]
];
export const BUCKETS=[["","Each value"],["day","Day"],["week","Week"],["month","Month"]];
export const SHOW_AS=[["table","Table"],["bar","Bar chart"],["line","Line chart"],["donut","Donut chart"],["tiles","Number tiles"]];
export const SCREEN_ROWS=500;

const lookupOf=field=>typeof field?.lookup==="string"&&field.lookup?field.lookup:"";
export const isNumberField=field=>/^(?:Number|Currency|Percent|Roll-Up Summary)\b|^Formula\((?:Number|Currency|Percent)/i.test(String(field?.dataType??""));
export const isDateField=field=>/^(?:Date|Date\/Time)$|^Formula\(Date/i.test(String(field?.dataType??""));

/**
 * Field paths a person can pick from `object`: its own fields, then fields reached through
 * its lookups (Product › Category › Name), up to three steps. `only` narrows the list
 * (numbers for Sum, dates for the date field). At most `max` choices.
 */
export function fieldChoices(objects,object,{only="any",max=400,depth=3}={}){
 const byName=new Map((Array.isArray(objects)?objects:[]).map(item=>[item.apiName,item]));
 const out=[];
 const fits=field=>only==="number"?isNumberField(field):only==="date"?isDateField(field):true;
 const walk=(objectName,prefix,labels,level,seen)=>{
  const meta=byName.get(objectName);
  if(!meta||out.length>=max)return;
  for(const field of meta.fields??[]){
   if(out.length>=max)return;
   const path=prefix?prefix+"."+field.apiName:field.apiName;
   const label=[...labels,field.label||field.apiName].join(" › ");
   // Totals and the date field are fields of the Object itself.
   if(fits(field)&&(level===0||only==="any"))out.push({path,label,lookup:lookupOf(field)});
  }
  if(level+1>=depth||only!=="any")return;
  for(const field of meta.fields??[]){
   const target=lookupOf(field);
   if(!target||seen.has(target))continue;
   walk(target,prefix?prefix+"."+field.apiName:field.apiName,[...labels,field.label||field.apiName],level+1,new Set([...seen,target]));
  }
 };
 walk(object,"",[],0,new Set([object]));
 return out;
}

/** A new, empty report for the builder. */
export function blankReport(object=""){
 return {name:"",label:"",description:"",kind:"summary",datePreset:"all",dateFrom:"",dateTo:"",bucket:"",
  sortBy:"",sortDir:"asc",showAs:"table",
  blocks:[{object,label:"",dateField:"",groupBy:"",columns:[{field:"",summary:"COUNT",label:""}],filters:[]}]};
}
/** A report name from its label: "Sales by product" -> SalesByProduct. */
export function nameFromLabel(label){
 const words=String(label??"").replace(/[^A-Za-z0-9 ]+/g," ").trim().split(/\s+/).filter(Boolean);
 let name=words.map(word=>word[0].toUpperCase()+word.slice(1)).join("");
 if(!/^[A-Za-z]/.test(name))name="Report"+name;
 return name.slice(0,60);
}

/**
 * Inputs from the page's Filter Formula result: "Till=TILL1; Status=Paid" (also & or new line).
 * Names are letters, digits and _; values are kept as written.
 */
export function parseInputs(text){
 const out={};
 for(const part of String(text??"").split(/[;\n&]/)){
  const at=part.indexOf("=");
  if(at<1)continue;
  const name=part.slice(0,at).trim(),value=part.slice(at+1).trim();
  if(/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name))out[name]=value;
 }
 return out;
}

/** A cell as text: money-looking numbers with two decimals, dates as 18 Dec 2026. */
const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export function formatCell(value,type,currency="GBP"){
 if(value===null||value===undefined||value==="")return "";
 if(type==="number"){
  const n=Number(value);
  if(!Number.isFinite(n))return String(value);
  return Number.isInteger(n)?n.toLocaleString("en-GB"):n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
 }
 if(type==="date"&&/^\d{4}-\d{2}-\d{2}$/.test(String(value))){
  const [y,m,d]=String(value).split("-").map(Number);
  return d+" "+MONTHS[m-1]+" "+y;
 }
 if(type==="datetime"){
  const date=new Date(String(value));
  if(!Number.isNaN(date.getTime()))return date.toLocaleString("en-GB",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
 }
 if(type==="boolean"||typeof value==="boolean")return value===true||value==="true"?"Yes":"No";
 void currency;
 return String(value);
}

/** "Showing 500 of 12,340 rows" when the report has more rows than the screen shows. */
export function cutMessage(result){
 if(!result?.cut)return "";
 return "Showing "+result.rows.length.toLocaleString("en-GB")+" of "+Number(result.total).toLocaleString("en-GB")
  +(result.kind==="summary"?" groups":" rows")+". Add filters, or Export to get them all.";
}

/** The filters of a report the viewer may change (each has an input name). */
export function inputFilters(report){
 const seen=new Set();
 const out=[];
 for(const block of report?.blocks??[])for(const filter of block.filters??[]){
  if(!filter.input||seen.has(filter.input.toLowerCase()))continue;
  seen.add(filter.input.toLowerCase());
  out.push({name:filter.input,field:filter.field,value:filter.value});
 }
 return out;
}

/** Label and value columns a chart or tiles draw from a result. */
export function chartColumns(result){
 const columns=result?.columns??[];
 const label=columns.find(column=>column.key==="group")??columns.find(column=>column.type!=="number");
 const value=columns.find(column=>column.type==="number"&&column.key!==label?.key);
 return {label,value};
}

/** Library folders: "" = all reports, UNFILED = reports in no folder, else a folder name. */
export const UNFILED="\u0000unfiled";
/** Reports in a folder that match a search (label, name or description), in their list order. */
export function reportsIn(reports,folder,search){
 const words=String(search||"").toLowerCase().split(/\s+/).filter(Boolean);
 return (reports||[]).filter(report=>{
  if(folder===UNFILED?report.folder:folder&&String(report.folder||"").toLowerCase()!==folder.toLowerCase())return false;
  const text=(report.label+" "+report.name+" "+(report.description||"")).toLowerCase();
  return words.every(word=>text.includes(word));
 });
}
/** How many reports each folder holds, for the folder list ("" = all, UNFILED = none). */
export function folderCounts(reports,folders){
 const counts={"":(reports||[]).length,[UNFILED]:0};
 for(const folder of folders||[])counts[folder.toLowerCase()]=0;
 for(const report of reports||[]){
  const key=report.folder?String(report.folder).toLowerCase():UNFILED;
  counts[key]=(counts[key]||0)+1;
 }
 return counts;
}
export const SHARE_TYPES=[["role","Role"],["permission_set","Permission set"],["user","User"]];
/** The choices for one share type from the server's principals list. */
export function principalChoices(principals,type){
 if(!principals)return [];
 if(type==="user")return (principals.users||[]).map(user=>({value:user.id,label:user.name}));
 const list=type==="role"?principals.roles:principals.permissionSets;
 return (list||[]).map(item=>({value:item.apiName,label:item.label||item.apiName}));
}
/** Who can see a report, in a few words ("Everyone in the app", "Only shared · 2"). */
export function sharingSummary(report){
 if(!report)return "";
 return report.visibility==="private"?"Only shared":"Everyone in the app";
}
