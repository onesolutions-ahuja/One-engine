import {applyFillGradients,fillStyle} from "../smart/shared/fillGradient.mjs";
import {hiddenByShowWhen} from "../shared/showWhen.js";
import {runComponentFormula} from "../shared/formulaCodeLookup.js";
import {tenantCompanyValue} from "../shared/TenantBrand.js";
import SmartChart from "../smart_chart/SmartChart.jsx";
import SmartEmptyState from "../smart/shared/SmartEmptyState.jsx";
import {DATE_PRESETS,SUMMARIES,OPERATORS,BUCKETS,SHOW_AS,fieldChoices,blankReport,nameFromLabel,parseInputs,
 formatCell,cutMessage,inputFilters,chartColumns} from "./reportModel.mjs";

/**
 * Smart Report Builder: pick a report of this app, change its dates and filters, see it as a
 * table, chart or number tiles, and export every row to Excel or CSV. People who manage
 * the app (or have the ManageReports permission) can also create and edit reports here.
 *
 * The page gives `reportApi` (the app's report routes); every rule and every number comes
 * from the server, which reads records as the signed-in person. At most 500 rows are shown.
 *
 * Properties: Text Source = the report to show (blank: a picker), Filter Formula = inputs from
 * the page ("Till=" & @ThisPage.TillCode.Value), Label = title; Body/Header/Table/Row/Summary
 * colours and sizes style each part.
 */
const colour=(value,fallback)=>typeof value==="string"&&value?value:fallback;
const size=(value,fallback)=>Number.isFinite(Number(value))&&value!==""&&value!==null?Number(value):fallback;
const shadow=value=>value==="large"?"0 8px 20px #0003":value==="medium"?"0 3px 9px #0003":value==="small"?"0 1px 4px #0002":"none";
const border=value=>value?"1px solid "+value:"1px solid transparent";
const weight=value=>value===true||value==="true"||value==="bold"||Number(value)>=600?700:undefined;
const timeZone=()=>{try{return String(tenantCompanyValue("Timezone")||"")||undefined;}catch{return undefined;}};
const message=error=>error instanceof Error?error.message:String(error||"Something went wrong");

/** A field picker for one Object (and the Objects its lookups reach). */
function FieldSelect({objects,object,value,onChange,only,blank,label}){
 const choices=React.useMemo(()=>fieldChoices(objects,object,{only}),[objects,object,only]);
 const known=!value||choices.some(choice=>choice.path===value);
 return <select className="smart-report-input" aria-label={label} value={value||""} onChange={event=>onChange(event.target.value)}>
  <option value="">{blank||"Choose a field"}</option>
  {!known?<option value={value}>{value}</option>:null}
  {choices.map(choice=><option key={choice.path} value={choice.path}>{choice.label}{choice.lookup?" (lookup)":""}</option>)}
 </select>;
}

function SampleReport({p,style}){
 return <div className="smart-report" style={style.body} data-design-area="Body">
  <div className="smart-report-header" style={style.header} data-design-area="Header">
   <strong style={style.title}>{p.label||"Reports"}</strong>
   <span className="smart-report-actions"><button type="button" disabled>This month</button><button type="button" disabled>Export</button></span>
  </div>
  <div className="smart-report-table" style={style.table} data-design-area="Table">
   <table><thead><tr><th style={style.th}>Product</th><th style={style.th} className="is-number">Count</th><th style={style.th} className="is-number">Sum of Total</th></tr></thead>
    <tbody>{[["BBQ Burger",12,"101.88"],["Classic",9,"62.91"],["Cola",21,"26.25"]].map(row=>
     <tr key={row[0]} style={style.row} data-design-area="Row"><td>{row[0]}</td><td className="is-number">{row[1]}</td><td className="is-number">{row[2]}</td></tr>)}</tbody>
    <tfoot><tr style={style.summary} data-design-area="Summary"><td>Total</td><td className="is-number">42</td><td className="is-number">191.04</td></tr></tfoot>
   </table>
  </div>
 </div>;
}

function ResultView({p,result,style}){
 if(!result)return null;
 const {columns,rows,totals}=result;
 if(!rows.length)return <SmartEmptyState icon="table" title="No rows" subtitle="Nothing matches these dates and filters." designArea="Table"/>;
 const showAs=result.showAs||"table";
 if(showAs==="tiles"){
  const numbers=columns.filter(column=>column.type==="number");
  return <div className="smart-report-tiles" data-design-area="Summary">
   {numbers.map(column=><div className="smart-report-tile" key={column.key} style={style.summary}>
    <span>{column.label}</span><strong>{formatCell(totals[column.key],"number")}</strong></div>)}
  </div>;
 }
 if(showAs==="bar"||showAs==="line"||showAs==="donut"){
  const {label,value}=chartColumns(result);
  if(label&&value)return <div className="smart-report-chart" data-design-area="Table">
   <SmartChart p={{...p,chartType:showAs,chartMaxItems:50,label:"",chartShowValues:true}} records={rows}
    labelOf={row=>formatCell(row[label.key],label.type)} valueOf={row=>Number(row[value.key])||0}/>
  </div>;
 }
 const hasTotals=columns.some(column=>totals[column.key]!==undefined);
 return <div className="smart-report-table" style={style.table} data-design-area="Table">
  <table>
   <thead><tr>{columns.map(column=><th key={column.key} style={style.th} className={column.type==="number"?"is-number":""}>{column.label}</th>)}</tr></thead>
   <tbody>{rows.map((row,index)=><tr key={String(row._id??row._key??index)} style={style.row} data-design-area="Row">
    {columns.map(column=><td key={column.key} className={column.type==="number"?"is-number":""}>{formatCell(row[column.key],column.type)}</td>)}
   </tr>)}</tbody>
   {hasTotals?<tfoot><tr style={style.summary} data-design-area="Summary">
    {columns.map((column,index)=><td key={column.key} className={column.type==="number"?"is-number":""}>
     {totals[column.key]!==undefined?formatCell(totals[column.key],"number"):index===0?"Total":""}</td>)}
   </tr></tfoot>:null}
  </table>
 </div>;
}

/** The builder: one report's Objects, grouping, totals, filters and look. */
function ReportEditor({api,draft,setDraft,objects,onSaved,onCancel,onDeleted,isNew,style}){
 const [busy,setBusy]=React.useState(false);
 const [error,setError]=React.useState("");
 const [preview,setPreview]=React.useState(null);
 const update=changes=>setDraft(current=>({...current,...changes}));
 const updateBlock=(index,changes)=>setDraft(current=>({...current,blocks:current.blocks.map((block,at)=>at===index?{...block,...changes}:block)}));
 const listOf=(index,key,changer)=>updateBlock(index,{[key]:changer(draft.blocks[index][key])});
 const table=draft.kind==="table";
 const switchKind=kind=>setDraft(current=>({...current,kind,blocks:current.blocks.slice(0,kind==="table"?1:4).map(block=>({...block,
  groupBy:kind==="table"?"":block.groupBy,
  columns:block.columns.map(column=>kind==="table"?{field:column.field,summary:"",label:column.label}
   :{field:column.field,summary:column.summary||(column.field?"SUM":"COUNT"),label:column.label})}))}));
 const run=async(action)=>{
  setBusy(true);setError("");
  try{await action();}catch(failure){setError(message(failure));}finally{setBusy(false);}
 };
 const name=draft.name||nameFromLabel(draft.label);
 return <div className="smart-report-editor">
  <div className="smart-report-grid">
   <label>Report name<input className="smart-report-input" value={draft.label} placeholder="Sales by product"
    onChange={event=>update({label:event.target.value})}/></label>
   <label>Type<select className="smart-report-input" value={draft.kind} onChange={event=>switchKind(event.target.value)}>
    <option value="summary">Summary (totals per group)</option><option value="table">Table (one row per record)</option></select></label>
   <label>Dates<select className="smart-report-input" value={draft.datePreset} onChange={event=>update({datePreset:event.target.value})}>
    {DATE_PRESETS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>
   {draft.datePreset==="custom"?<>
    <label>From<input type="date" className="smart-report-input" value={draft.dateFrom} onChange={event=>update({dateFrom:event.target.value})}/></label>
    <label>To<input type="date" className="smart-report-input" value={draft.dateTo} onChange={event=>update({dateTo:event.target.value})}/></label></>:null}
   {!table?<label>Group dates by<select className="smart-report-input" value={draft.bucket} onChange={event=>update({bucket:event.target.value})}>
    {BUCKETS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>:null}
   <label>Show as<select className="smart-report-input" value={draft.showAs} onChange={event=>update({showAs:event.target.value})}>
    {SHOW_AS.filter(([value])=>!table||value==="table").map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>
  </div>
  {draft.blocks.map((block,index)=><fieldset className="smart-report-block" key={index}>
   <legend>{draft.blocks.length>1?"Object "+(index+1):"Data"}</legend>
   <div className="smart-report-grid">
    <label>Object<select className="smart-report-input" value={block.object} onChange={event=>updateBlock(index,{object:event.target.value,
     dateField:"",groupBy:"",columns:[table?{field:"",summary:"",label:""}:{field:"",summary:"COUNT",label:""}],filters:[]})}>
     <option value="">Choose an Object</option>
     {objects.map(object=><option key={object.apiName} value={object.apiName}>{object.label||object.apiName}</option>)}</select></label>
    {draft.blocks.length>1?<label>Label<input className="smart-report-input" value={block.label} placeholder="Sales"
     onChange={event=>updateBlock(index,{label:event.target.value})}/></label>:null}
    <label>Date field<FieldSelect objects={objects} object={block.object} value={block.dateField} only="date" blank="No date filter"
     label="Date field" onChange={value=>updateBlock(index,{dateField:value})}/></label>
    {!table?<label>Group by<FieldSelect objects={objects} object={block.object} value={block.groupBy} blank="No grouping (grand totals)"
     label="Group by" onChange={value=>updateBlock(index,{groupBy:value})}/></label>:null}
   </div>
   <div className="smart-report-list">
    <span className="smart-report-list-title">{table?"Columns":"Totals"}</span>
    {block.columns.map((column,at)=><div className="smart-report-line" key={at}>
     {!table?<select className="smart-report-input" aria-label="Summary" value={column.summary}
      onChange={event=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,summary:event.target.value,field:event.target.value==="COUNT"?"":item.field}:item))}>
      {SUMMARIES.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>:null}
     {table||column.summary!=="COUNT"?<FieldSelect objects={objects} object={block.object} value={column.field}
      only={!table&&(column.summary==="SUM"||column.summary==="AVG")?"number":!table?"own":"any"} label="Column field"
      onChange={value=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,field:value}:item))}/>:<span className="smart-report-muted">of records</span>}
     <input className="smart-report-input" aria-label="Column heading" placeholder="Heading (optional)" value={column.label}
      onChange={event=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,label:event.target.value}:item))}/>
     <button type="button" className="smart-report-icon" aria-label="Remove column" disabled={block.columns.length<2}
      onClick={()=>listOf(index,"columns",list=>list.filter((_,i)=>i!==at))}>✕</button>
    </div>)}
    <button type="button" className="smart-report-link" disabled={block.columns.length>=20}
     onClick={()=>listOf(index,"columns",list=>[...list,table?{field:"",summary:"",label:""}:{field:"",summary:"SUM",label:""}])}>+ Add {table?"column":"total"}</button>
   </div>
   <div className="smart-report-list">
    <span className="smart-report-list-title">Filters</span>
    {block.filters.map((filter,at)=><div className="smart-report-line" key={at}>
     <FieldSelect objects={objects} object={block.object} value={filter.field} label="Filter field"
      onChange={value=>listOf(index,"filters",list=>list.map((item,i)=>i===at?{...item,field:value}:item))}/>
     <select className="smart-report-input" aria-label="Operator" value={filter.operator}
      onChange={event=>listOf(index,"filters",list=>list.map((item,i)=>i===at?{...item,operator:event.target.value}:item))}>
      {OPERATORS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
     {filter.operator!=="isBlank"&&filter.operator!=="isNotBlank"?<input className="smart-report-input" aria-label="Filter value"
      placeholder="Value (blank = all)" value={filter.value}
      onChange={event=>listOf(index,"filters",list=>list.map((item,i)=>i===at?{...item,value:event.target.value}:item))}/>:null}
     <input className="smart-report-input smart-report-short" aria-label="Viewer can change it as" placeholder="Changeable as (e.g. Till)"
      value={filter.input} title="Give this filter a name to let people (or the page) change its value"
      onChange={event=>listOf(index,"filters",list=>list.map((item,i)=>i===at?{...item,input:event.target.value.replace(/[^A-Za-z0-9_]/g,"")}:item))}/>
     <button type="button" className="smart-report-icon" aria-label="Remove filter"
      onClick={()=>listOf(index,"filters",list=>list.filter((_,i)=>i!==at))}>✕</button>
    </div>)}
    <button type="button" className="smart-report-link" disabled={block.filters.length>=10}
     onClick={()=>listOf(index,"filters",list=>[...list,{field:"",operator:"eq",value:"",input:""}])}>+ Add filter</button>
   </div>
   {draft.blocks.length>1?<button type="button" className="smart-report-link is-danger"
    onClick={()=>setDraft(current=>({...current,blocks:current.blocks.filter((_,i)=>i!==index)}))}>Remove this Object</button>:null}
  </fieldset>)}
  {!table&&draft.blocks.length<4?<button type="button" className="smart-report-link"
   onClick={()=>setDraft(current=>({...current,blocks:[...current.blocks,{object:"",label:"",dateField:"",groupBy:"",
    columns:[{field:"",summary:"COUNT",label:""}],filters:[]}]}))}>+ Add another Object side by side (e.g. Refunds next to Sales)</button>:null}
  {error?<p className="smart-report-error" role="alert">{error}</p>:null}
  <div className="smart-report-footer">
   <span className="smart-report-muted">{name?"Use on any page as @Reports."+api.app+"."+name:""}</span>
   <span className="smart-report-actions">
    {!isNew?<button type="button" className="is-danger" disabled={busy}
     onClick={()=>run(async()=>{if(!window.confirm("Delete the report "+(draft.label||draft.name)+"? Pages that show it will show nothing."))return;
      await api.remove(draft.name);onDeleted();})}>Delete</button>:null}
    <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
    <button type="button" disabled={busy} onClick={()=>run(async()=>{
     const answer=await api.preview({...draft,name},{timeZone:timeZone()});setPreview(answer.result);})}>Preview</button>
    <button type="button" className="is-primary" disabled={busy||!name} onClick={()=>run(async()=>{
     const answer=await api.save(name,{...draft,name,...(isNew?{}:{expectedVersion:draft.version})});onSaved(answer.report);})}>Save</button>
   </span>
  </div>
  {preview?<div className="smart-report-preview"><p className="smart-report-muted">{cutMessage(preview)||"Preview"}</p>
   <ResultView p={{}} result={preview} style={style}/></div>:null}
 </div>;
}

export default function SmartComponent(rawProps){const p=applyFillGradients(rawProps);
 const api=p.reportApi&&typeof p.reportApi.list==="function"?p.reportApi:null;
 const formulaValue=source=>{
  if(typeof source!=="string"||!source.trim())return "";
  if(!/^\s*=/.test(source))return source.trim();
  // ="SalesByProduct" or =@Reports.app.Name: read as written (no formula run needed).
  const literal=/^\s*=\s*"([^"]*)"\s*$/.exec(source)?.[1]??/^\s*=\s*(@?Reports\.[A-Za-z0-9_.]+)\s*$/.exec(source)?.[1];
  if(literal!==undefined)return literal;
  try{
   const value=runComponentFormula(p,source,null).value;
   // A formula the page has not converted comes back as its own text: nothing to use yet.
   return value===undefined||value===null||value===source?"":String(value);
  }catch{return "";}
 };
 const fixedName=formulaValue(p.textSource).replace(/^@?Reports\.(?:[A-Za-z][A-Za-z0-9_]*\.)?/,"");
 const pageInputs=parseInputs(formulaValue(p.filterFormula));
 const pageInputsKey=JSON.stringify(pageInputs);
 const [list,setList]=React.useState({reports:[],canManage:false,loaded:false});
 const [picked,setPicked]=React.useState("");
 const name=fixedName||picked;
 const [report,setReport]=React.useState(null);
 const [inputs,setInputs]=React.useState({});
 const [result,setResult]=React.useState(null);
 const [state,setState]=React.useState({loading:false,error:""});
 const [mode,setMode]=React.useState("view");
 const [draft,setDraft]=React.useState(null);
 const [catalog,setCatalog]=React.useState(null);
 const [exporting,setExporting]=React.useState(false);
 const [refresh,setRefresh]=React.useState(0);

 const style={
  body:{...fillStyle(colour(p.backgroundColor,"#ffffff")),border:border(p.borderColor),borderRadius:size(p.radius,14),
   boxShadow:shadow(p.shadow),color:colour(p.labelColor,"#1d1d1f")},
  header:{...fillStyle(colour(p.headerBodyColor,"transparent"))},
  title:{color:colour(p.headerTextColor,"#1d1d1f"),fontSize:size(p.headerTextSize,17),fontWeight:weight(p.headerBold)??700},
  table:{...fillStyle(colour(p.tableBackgroundColor,"transparent")),border:border(p.tableBorderColor),borderRadius:size(p.tableRadius,10)},
  th:{color:colour(p.headerTextColor,"#6e6e73")},
  row:{height:size(p.rowHeight,undefined),color:colour(p.rowLabelColor,undefined),fontSize:size(p.rowTextSize,undefined),
   fontWeight:weight(p.rowBold),borderBottom:p.rowBorderColor?"1px solid "+p.rowBorderColor:undefined},
  summary:{...fillStyle(colour(p.summaryBackgroundColor,"#f5f5f7")),color:colour(p.summaryTextColor,"#1d1d1f"),
   fontSize:size(p.summaryTextSize,undefined),fontWeight:weight(p.summaryTextWeight)??700}
 };

 // The app's reports and whether this person may change them.
 React.useEffect(()=>{
  if(!api||p.builderPreview)return;
  let live=true;
  api.list().then(answer=>{if(live)setList({reports:answer.reports??[],canManage:answer.canManage===true,loaded:true});})
   .catch(error=>{if(live){setList(current=>({...current,loaded:true}));setState({loading:false,error:message(error)});}});
  return ()=>{live=false;};
 },[api,refresh,p.builderPreview]);
 // The chosen report's definition: its date range and the filters people may change.
 React.useEffect(()=>{
  if(!api||!name||p.builderPreview){setReport(null);return;}
  let live=true;
  api.get(name).then(answer=>{
   if(!live)return;
   setReport(answer.report);
   setInputs({DatePreset:answer.report.datePreset,From:answer.report.dateFrom,To:answer.report.dateTo,
    ...Object.fromEntries(inputFilters(answer.report).map(item=>[item.name,item.value])),...pageInputs});
  }).catch(error=>{if(live){setReport(null);setResult(null);setState({loading:false,error:message(error)});}});
  return ()=>{live=false;};
 },[api,name,refresh,p.builderPreview]);
 // Values the page gives (Till = this till) win over the report's own.
 React.useEffect(()=>{if(report)setInputs(current=>({...current,...pageInputs}));},[pageInputsKey]);
 const inputsKey=JSON.stringify(inputs);
 React.useEffect(()=>{
  if(!api||!report||mode!=="view")return;
  let live=true;
  setState({loading:true,error:""});
  const timer=setTimeout(()=>{
   api.run(report.name,{inputs,timeZone:timeZone()})
    .then(answer=>{if(live){setResult(answer.result);setState({loading:false,error:""});}})
    .catch(error=>{if(live){setResult(null);setState({loading:false,error:message(error)});}});
  },250);
  return ()=>{live=false;clearTimeout(timer);};
 },[api,report,inputsKey,mode,p.viewRevision]);

 if(hiddenByShowWhen(p))return <span data-smart-hidden="true" hidden/>;
 if(p.builderPreview||!api)return <SampleReport p={p} style={style}/>;

 const openEditor=async(existing)=>{
  setState({loading:true,error:""});
  try{
   const objects=catalog??(await api.catalog()).objects??[];
   setCatalog(objects);
   setDraft(existing?JSON.parse(JSON.stringify(existing)):blankReport(objects[0]?.apiName??""));
   setMode(existing?"edit":"new");
   setState({loading:false,error:""});
  }catch(error){setState({loading:false,error:message(error)});}
 };
 const doExport=async format=>{
  if(!report)return;
  setExporting(true);
  try{await api.exportFile(report.name,{inputs,timeZone:timeZone(),format});}
  catch(error){setState(current=>({...current,error:message(error)}));}
  finally{setExporting(false);}
 };
 const setInput=(key,value)=>setInputs(current=>({...current,[key]:value}));
 const title=report?.label||p.label||"Reports";
 const editable=list.canManage;

 if((mode==="edit"||mode==="new")&&draft)return <div className="smart-report" style={style.body} data-design-area="Body">
  <div className="smart-report-header" style={style.header} data-design-area="Header">
   <strong style={style.title}>{mode==="new"?"New report":"Edit report"}</strong>
  </div>
  <ReportEditor api={api} draft={draft} setDraft={setDraft} objects={catalog??[]} isNew={mode==="new"} style={style}
   onCancel={()=>setMode("view")}
   onSaved={saved=>{setMode("view");setPicked(saved.name);setRefresh(n=>n+1);}}
   onDeleted={()=>{setMode("view");setPicked("");setReport(null);setResult(null);setRefresh(n=>n+1);}}/>
 </div>;

 return <div className="smart-report" style={style.body} data-design-area="Body">
  <div className="smart-report-header" style={style.header} data-design-area="Header">
   {fixedName?<strong style={style.title}>{title}</strong>
    :<select className="smart-report-input smart-report-picker" aria-label="Report" value={name}
      style={{color:style.title.color,fontWeight:style.title.fontWeight}} onChange={event=>{setPicked(event.target.value);setResult(null);}}>
      <option value="">{list.reports.length?"Choose a report":list.loaded?"No reports yet":"Loading reports…"}</option>
      {list.reports.map(item=><option key={item.name} value={item.name}>{item.label||item.name}</option>)}
     </select>}
   <span className="smart-report-actions">
    {editable&&report?<button type="button" onClick={()=>openEditor(report)}>Edit</button>:null}
    {editable&&!fixedName?<button type="button" onClick={()=>openEditor(null)}>New report</button>:null}
    {report?<><button type="button" disabled={exporting} onClick={()=>doExport("xlsx")}>{exporting?"Exporting…":"Export Excel"}</button>
     <button type="button" disabled={exporting} onClick={()=>doExport("csv")}>CSV</button></>:null}
   </span>
  </div>
  {report?<div className="smart-report-filters">
   <select className="smart-report-input" aria-label="Dates" value={inputs.DatePreset||"all"} onChange={event=>setInput("DatePreset",event.target.value)}>
    {DATE_PRESETS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
   {inputs.DatePreset==="custom"?<>
    <input type="date" className="smart-report-input" aria-label="From" value={inputs.From||""} onChange={event=>setInput("From",event.target.value)}/>
    <input type="date" className="smart-report-input" aria-label="To" value={inputs.To||""} onChange={event=>setInput("To",event.target.value)}/></>:null}
   {inputFilters(report).map(item=><label key={item.name} className="smart-report-filter">{item.name}
    <input className="smart-report-input" value={inputs[item.name]??""} placeholder="All" onChange={event=>setInput(item.name,event.target.value)}/></label>)}
  </div>:null}
  {state.error?<p className="smart-report-error" role="alert">{state.error}</p>:null}
  {!name&&list.loaded&&!state.error?<SmartEmptyState icon="table" title={list.reports.length?"Choose a report":"No reports yet"}
   subtitle={editable?"Make one with New report.":"Ask a manager to make one."} designArea="Table"/>:null}
  {result?<>
   {result.cut?<p className="smart-report-note">{cutMessage(result)}</p>:null}
   <ResultView p={p} result={result} style={style}/>
  </>:state.loading&&name?<p className="smart-report-muted">Loading…</p>:null}
 </div>;
}
