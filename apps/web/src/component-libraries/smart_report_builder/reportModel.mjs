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
/** Says when a date range does nothing because an Object has no Date field ('' = all fine). */
export function dateFieldWarning(report,preset=report?.datePreset){
 if(!report||!preset||preset==="all")return "";
 const blocks=(report.blocks||[]).filter(block=>block.object);
 const missing=blocks.filter(block=>!block.dateField);
 if(!missing.length)return "";
 const which=blocks.length>1?" for "+missing.map(block=>block.label||block.object).join(", "):"";
 return "No Date field is chosen"+which+", so the dates are ignored and all-time figures are shown.";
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

/* ---- Builder: column order, sort and the field picker ---- */
/** The result key the server gives a column (table: c0, c1...; summary: b<block>_c<n>). */
export function columnKey(draft,blockIndex,index){
 return draft.kind==="table"?"c"+index:"b"+blockIndex+"_c"+index;
}
/** Move one column; the report's sort stays on the same column. */
export function moveColumn(draft,blockIndex,from,to){
 const block=draft.blocks[blockIndex];
 if(!block||from===to||from<0||to<0||from>=block.columns.length||to>=block.columns.length)return draft;
 const order=block.columns.map((_,index)=>index);
 const [moved]=order.splice(from,1);order.splice(to,0,moved);
 const keyOf=index=>columnKey(draft,blockIndex,index);
 const remap=Object.fromEntries(order.map((old,now)=>[keyOf(old),keyOf(now)]));
 return {...draft,sortBy:remap[draft.sortBy]??draft.sortBy,
  blocks:draft.blocks.map((item,at)=>at===blockIndex?{...item,columns:order.map(index=>item.columns[index])}:item)};
}
/** Columns the report can be sorted by, with readable names. */
export function sortChoices(draft,objects){
 const out=[];
 if(draft.kind!=="table"&&draft.blocks.some(block=>block.groupBy))out.push({value:"group",label:"Group"});
 const labels=new Map(),lookups=new Set();
 draft.blocks.forEach(block=>fieldChoices(objects,block.object).forEach(choice=>{
  labels.set(block.object+"|"+choice.path,choice.label);if(choice.lookup)lookups.add(block.object+"|"+choice.path);}));
 draft.blocks.forEach((block,blockIndex)=>block.columns.forEach((column,index)=>{
  // A table report is sorted by the database: only by the Object's own fields (not lookups).
  if(draft.kind==="table"&&(!column.field||column.field.includes(".")||lookups.has(block.object+"|"+column.field)))return;
  const field=column.field?labels.get(block.object+"|"+column.field)||column.field:"records";
  const named=column.label||(draft.kind==="table"?field:(SUMMARIES.find(([value])=>value===column.summary)?.[1]||"")+" of "+field);
  out.push({value:columnKey(draft,blockIndex,index),label:(draft.blocks.length>1?(block.label||block.object)+": ":"")+named});
 }));
 return out;
}
/** Field choices in groups for the picker: the Object's own fields, then each lookup path. */
export function fieldGroups(choices,objectLabel){
 const groups=new Map();
 for(const choice of choices){
  const parts=choice.label.split(" › ");
  const group=parts.length>1?parts.slice(0,-1).join(" › "):objectLabel;
  if(!groups.has(group))groups.set(group,{group,depth:parts.length-1,items:[]});
  groups.get(group).items.push({...choice,name:parts[parts.length-1]});
 }
 return [...groups.values()];
}
/** Choices whose label has every word of the search. */
export function searchChoices(choices,search){
 const words=String(search||"").toLowerCase().split(/\s+/).filter(Boolean);
 return words.length?choices.filter(choice=>words.every(word=>choice.label.toLowerCase().includes(word))):choices;
}

/* ---- Viewer: sort, filter and order columns on screen (this person's view only) ---- */
export const emptyView=()=>({sort:null,filters:{},order:null});
export const viewChanged=view=>Boolean(view&&(view.sort||view.order||Object.keys(view.filters||{}).length));
/** The columns in the order this person dragged them to. */
export function viewColumns(columns,view){
 if(!view?.order)return columns;
 const byKey=new Map(columns.map(column=>[column.key,column]));
 const ordered=view.order.map(key=>byKey.get(key)).filter(Boolean);
 return [...ordered,...columns.filter(column=>!view.order.includes(column.key))];
}
/** Text a cell is filtered by (what the person sees). */
const cellText=(value,type)=>value===null||value===undefined||value===""?"":formatCell(value,type);
export function viewRows(result,view){
 if(!result)return [];
 const types=new Map(result.columns.map(column=>[column.key,column.type]));
 // Subtotals only add up rows in their own order: they go while this person sorts or filters.
 const own=view?.sort||Object.keys(view?.filters||{}).length;
 let rows=result.rows.filter(row=>!(own&&row._subtotal)).filter(row=>Object.entries(view?.filters||{}).every(([key,filter])=>{
  const type=types.get(key);
  if(Array.isArray(filter))return filter.includes(cellText(row[key],type));
  const number=Number(row[key]);
  if(filter.min!==""&&filter.min!==undefined&&!(number>=Number(filter.min)))return false;
  if(filter.max!==""&&filter.max!==undefined&&!(number<=Number(filter.max)))return false;
  return true;
 }));
 if(view?.sort&&types.has(view.sort.key)){
  const {key,dir}=view.sort,sign=dir==="desc"?-1:1,number=types.get(key)==="number";
  rows=[...rows].sort((a,b)=>{
   const x=a[key],y=b[key];
   if(x===null||x===undefined||x==="")return 1;
   if(y===null||y===undefined||y==="")return -1;
   return (number?Number(x)-Number(y):String(x).localeCompare(String(y),undefined,{numeric:true,sensitivity:"base"}))*sign;
  });
 }
 return rows;
}
/** The different values of one column, as shown, for its filter list. */
export function columnValues(result,key){
 const type=result.columns.find(column=>column.key===key)?.type;
 return [...new Set(result.rows.map(row=>cellText(row[key],type)))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
}
/** Totals of the rows left after this person's filters (the server's totals cover every row). */
export function viewTotals(result,rows){
 const totals={};
 for(const column of result.columns)if(column.type==="number"&&result.totals[column.key]!==undefined)
  totals[column.key]=rows.filter(row=>!row._subtotal).reduce((sum,row)=>sum+(Number(row[column.key])||0),0);
 return totals;
}
