/** Smart Chart data shaping. Pure functions: no fetching, no formulas, no DOM.
 * Records arrive from the shared Page Runtime (Object records or a TABLE()
 * Items-source formula); the renderer passes label/value readers that use the
 * shared formula engine. This module only groups, sorts, limits and formats.
 */
export const CHART_TYPES=['bar','horizontal','line','donut'];
export const CHART_SORTS=['none','desc','asc'];
export const DEFAULT_CHART_COLOURS=['#007aff','#34c759','#ff9500','#af52de','#ff3b30','#5ac8fa'];

const bounded=(value,fallback,min,max)=>{
 const n=Number(value);
 return value!==''&&value!==null&&value!==undefined&&Number.isFinite(n)
  ?Math.max(min,Math.min(max,Math.round(n))):fallback;
};
const flag=(value,fallback)=>value===true||value==='true'?true:
 value===false||value==='false'?false:fallback;
const colour=(value,fallback)=>typeof value==='string'&&value.trim()?value.trim():fallback;

export function chartSettings(p={}){
 const type=CHART_TYPES.includes(p.chartType)?p.chartType:'bar';
 return {
  type,
  sort:CHART_SORTS.includes(p.chartSort)?p.chartSort:'none',
  maxItems:bounded(p.chartMaxItems,12,1,50),
  // Last N days (0 = off): one bar per day ending today, in date order, £0 on days
  // with no rows. The label formula must give "DD MMM" (13 Nov), as FORMAT does.
  days:bounded(p.chartDays,0,0,60),
  decimals:bounded(p.chartDecimals,0,0,4),
  showValues:flag(p.chartShowValues,true),
  showGrid:flag(p.chartShowGrid,type!=='donut'),
  showLegend:flag(p.chartShowLegend,type==='donut'),
  prefix:p.chartValuePrefix===undefined||p.chartValuePrefix===null?'':String(p.chartValuePrefix),
  colours:DEFAULT_CHART_COLOURS.map((fallback,i)=>colour(p['chartColor'+(i+1)],fallback))
 };
}

/** Turn any value (number, "£12.50", "1,200") into a number; blanks become 0. */
export function chartNumber(value){
 if(typeof value==='number')return Number.isFinite(value)?value:0;
 if(typeof value==='boolean')return value?1:0;
 const text=String(value??'').replace(/[^0-9.\-]/g,'');
 const n=Number(text);
 return text&&Number.isFinite(n)?n:0;
}

/** Group rows by label (summing values), then sort and limit. */
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function dayLabels(days,today=new Date()){
 return Array.from({length:days},(_,i)=>{
  const d=new Date(today.getFullYear(),today.getMonth(),today.getDate()-(days-1-i));
  return String(d.getDate()).padStart(2,'0')+' '+MONTHS[d.getMonth()];
 });
}
export function chartPoints(rows,labelOf,valueOf,settings,today){
 const groups=new Map();
 for(const row of Array.isArray(rows)?rows:[]){
  const raw=labelOf(row);
  const label=raw===undefined||raw===null||raw===''?'(blank)':String(raw);
  groups.set(label,(groups.get(label)??0)+chartNumber(valueOf(row)));
 }
 if(settings.days>0){
  const key=label=>label.trim().toLowerCase();
  const byDay=new Map([...groups].map(([label,value])=>[key(label),value]));
  return dayLabels(settings.days,today).map(label=>({label,value:byDay.get(key(label))??0,colour:settings.colours[0]}));
 }
 let points=[...groups].map(([label,value])=>({label,value}));
 if(settings.sort==='desc')points.sort((a,b)=>b.value-a.value);
 if(settings.sort==='asc')points.sort((a,b)=>a.value-b.value);
 points=points.slice(0,settings.maxItems);
 return points.map((point,index)=>({...point,
  colour:settings.type==='donut'?settings.colours[index%settings.colours.length]:settings.colours[0]}));
}

export function formatChartValue(value,settings){
 const fixed=Number(value).toLocaleString('en-GB',{
  minimumFractionDigits:settings.decimals,maximumFractionDigits:settings.decimals});
 return settings.prefix+fixed;
}

/** Nice axis maximum: 0..max rounded up to 1, 2, 2.5 or 5 x 10^n. */
export function chartAxisMax(points){
 const top=Math.max(0,...points.map(point=>point.value));
 if(top<=0)return 1;
 const power=10**Math.floor(Math.log10(top));
 const step=[1,2,2.5,5,10].find(m=>m*power>=top)??10;
 return step*power;
}

/** Signed axis: 0..max, or min..max when a value is below 0 (a refund day). `zero` is where 0
 * sits as a fraction of the axis (0 = the bottom); `at(v)` is a value's place on it. */
export function chartAxis(points){
 const max=chartAxisMax(points);
 const lowest=Math.min(0,...points.map(point=>point.value));
 const min=lowest<0?-chartAxisMax(points.map(point=>({value:-point.value}))):0;
 const range=max-min||1;
 return {max,min,zero:min<0?-min/range:0,at:value=>(value-min)/range,size:value=>Math.abs(value)/range};
}
/** Donut arcs as fractions of the whole, for an SVG stroke-dasharray. */
export function donutSegments(points){
 const total=points.reduce((sum,point)=>sum+Math.max(0,point.value),0);
 if(total<=0)return [];
 let start=0;
 return points.map(point=>{
  const share=Math.max(0,point.value)/total;
  const segment={...point,share,start};
  start+=share;
  return segment;
 });
}

export const CHART_PREVIEW_ROWS=[
 {Id:'preview-1',Label:'Mon',Value:820},{Id:'preview-2',Label:'Tue',Value:640},
 {Id:'preview-3',Label:'Wed',Value:910},{Id:'preview-4',Label:'Thu',Value:760},
 {Id:'preview-5',Label:'Fri',Value:1240},{Id:'preview-6',Label:'Sat',Value:1480}
];

/* Totals per bar from the server (POST /page-code/groups): over ALL rows the list matches,
 * not only the rows the page has loaded. Only for label/value formulas the database can do:
 *  Label  @Field (text, picklist, checkbox, date) or FORMAT(@DateField,"DD MMM") / ("MMM YYYY")
 *         (one bar per day / month; Date/Time fields are cut in the business time zone),
 *  Value  @NumberField (SUM), or 1 (COUNT; one per row). Blank label/value: Name / Value fields.
 * Anything else (lookups, formulas, number labels, field rules) returns null: the chart then
 * groups the rows it has loaded, as before. */
const typeOf=field=>String(field?.dataType??"").toLowerCase().replace(/\(.*$/,"").replace(/[^a-z]/g,"");
const LABEL_TYPES=new Set(["text","textarea","picklist","checkbox","boolean","email","phone","url","date","datetime"]);
const VALUE_TYPES=new Set(["number","currency","percent"]);
const DATE_TOKENS=/YYYY|YY|MMMM|MMM|MM|DD|D/g;
export function chartServerPlan(p={},fields=[]){
 const field=name=>fields.find(item=>item.apiName===name);
 const formula=value=>String(value??"").trim().replace(/^=\s*/,"");
 const label=formula(p.textSource),value=formula(p.column2Source);
 let groupBy="",bucket,format="";
 const plain=/^@([A-Za-z][A-Za-z0-9_]*)$/.exec(label);
 const dated=/^FORMAT\(\s*@([A-Za-z][A-Za-z0-9_]*)\s*,\s*"([^"]{1,20})"\s*\)$/i.exec(label);
 if(!label)groupBy=field("Name")?"Name":field("Label")?"Label":"";
 else if(plain)groupBy=plain[1];
 else if(dated){
  groupBy=dated[1];format=dated[2];
  // Only day / month formats with nothing but date parts and separators.
  if(format.replace(DATE_TOKENS,"").replace(/[\s\/\-.,]/g,""))return null;
  bucket=/D/.test(format)?"day":/M/.test(format)?"month":"";
  if(!bucket)return null;
 }
 const group=field(groupBy);
 if(!group||!LABEL_TYPES.has(typeOf(group)))return null;
 if(bucket&&!["date","datetime"].includes(typeOf(group)))return null;
 // A Date/Time label without a FORMAT would be one bar per instant: not done on the server.
 if(!bucket&&typeOf(group)==="datetime")return null;
 let kind="SUM",sum="";
 const numberValue=/^@([A-Za-z][A-Za-z0-9_]*)$/.exec(value);
 if(value==="1")kind="COUNT";
 else if(numberValue)sum=numberValue[1];
 else if(!value&&field("Value"))sum="Value";
 else return null;
 if(kind==="SUM"&&!VALUE_TYPES.has(typeOf(field(sum))))return null;
 return {request:{groupBy,kind,...(sum?{field:sum}:{}),...(bucket?{bucket}:{})},format,
  dateTime:typeOf(group)==="datetime"};
}
const MONTH_NAMES=["January","February","March","April","May","June","July","August","September","October","November","December"];
/** A bucket key (YYYY-MM-DD, the first day) in the label's FORMAT (DD MMM, MMM YYYY, ...). */
export function formatBucketLabel(key,format){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key??""));
 if(!m)return "";
 const [,y,mo,d]=m;
 const parts={YYYY:y,YY:y.slice(2),MMMM:MONTH_NAMES[Number(mo)-1],MMM:MONTH_NAMES[Number(mo)-1].slice(0,3),
  MM:mo,DD:d,D:String(Number(d))};
 return format.replace(DATE_TOKENS,token=>parts[token]??token);
}
/** Server groups as chart rows ({label,value}); chartPoints then sorts, limits and fills days. */
export function serverChartRows(groups,plan){
 return (Array.isArray(groups)?groups:[]).map(group=>({
  label:plan.format?formatBucketLabel(group.key,plan.format):group.key,
  value:chartNumber(group.value)}));
}
