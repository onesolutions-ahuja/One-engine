import {applyFillGradients,fillStyle} from "../smart/shared/fillGradient.mjs";
import {hiddenByShowWhen} from "../shared/showWhen.js";
import {runComponentFormula} from "../shared/formulaCodeLookup.js";
import {tenantCompanyValue} from "../shared/TenantBrand.js";
import SmartChart from "../smart_chart/SmartChart.jsx";
import SmartEmptyState from "../smart/shared/SmartEmptyState.jsx";
import {DATE_PRESETS,SUMMARIES,OPERATORS,BUCKETS,SHOW_AS,fieldChoices,blankReport,dateFieldWarning,nameFromLabel,parseInputs,
 formatCell,cutMessage,inputFilters,chartColumns,UNFILED,reportsIn,folderCounts,SHARE_TYPES,principalChoices,
 sharingSummary,moveColumn,sortChoices,fieldGroups,searchChoices,emptyView,viewChanged,viewColumns,viewRows,columnValues,
 viewTotals,isNumberField} from "./reportModel.mjs";

/**
 * Smart Report Builder, in two tabs:
 *  - Reports: the reports this person can see, in folders, with a search. Open one to change its
 *    dates and filters, see it as a table, chart or number tiles, and export every row.
 *  - Builder: only for people who can make reports (ManageReports / CreateReports) or edit at
 *    least one. Open a report to edit, or make a new one.
 * The owner of a report, report managers and anyone it is shared with for editing can change it,
 * move it to a folder and choose who sees it (everyone in the app, or only users, roles and
 * permission sets it is shared with).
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

/** One column's filter on screen: tick the values to keep, or a from-to range for numbers. */
function ColumnFilter({result,column,current,onApply,onClose}){
 const number=column.type==="number";
 const values=React.useMemo(()=>number?[]:columnValues(result,column.key),[result,column.key,number]);
 const [search,setSearch]=React.useState("");
 const [ticked,setTicked]=React.useState(()=>new Set(Array.isArray(current)?current:values));
 const [range,setRange]=React.useState(()=>current&&!Array.isArray(current)?current:{min:"",max:""});
 const shown=values.filter(value=>value.toLowerCase().includes(search.toLowerCase()));
 const apply=()=>{
  if(number)onApply(range.min===""&&range.max===""?null:range);
  else onApply(ticked.size===values.length?null:[...ticked]);
 };
 return <div className="smart-report-pop" role="dialog" aria-label={"Filter "+column.label} onClick={event=>event.stopPropagation()}>
  <strong>{column.label}</strong>
  {number?<div className="smart-report-line">
   <input className="smart-report-input" aria-label="From" placeholder="From" inputMode="decimal" value={range.min}
    onChange={event=>setRange(current=>({...current,min:event.target.value.trim()}))}/>
   <input className="smart-report-input" aria-label="To" placeholder="To" inputMode="decimal" value={range.max}
    onChange={event=>setRange(current=>({...current,max:event.target.value.trim()}))}/>
  </div>:<>
   <input className="smart-report-input" type="search" aria-label="Search values" placeholder="Search values" value={search}
    onChange={event=>setSearch(event.target.value)}/>
   <label className="smart-report-choice"><input type="checkbox" checked={shown.every(value=>ticked.has(value))}
    onChange={event=>setTicked(current=>{const next=new Set(current);shown.forEach(value=>event.target.checked?next.add(value):next.delete(value));return next;})}/> Select all</label>
   <div className="smart-report-values">{shown.map(value=><label key={value} className="smart-report-choice">
    <input type="checkbox" checked={ticked.has(value)} onChange={event=>setTicked(current=>{const next=new Set(current);
     if(event.target.checked)next.add(value);else next.delete(value);return next;})}/> {value||"(blank)"}</label>)}</div>
  </>}
  <div className="smart-report-actions smart-report-end">
   <button type="button" onClick={()=>{onApply(null);onClose();}}>Clear</button>
   <button type="button" className="is-primary" onClick={()=>{apply();onClose();}}>Apply</button>
  </div>
 </div>;
}

/**
 * A report's rows as a table, chart or tiles. With `setView`, people sort by clicking a heading,
 * filter with ▾ and drag headings to reorder: only their own screen changes, never the report.
 */
function ResultView({p,result,style,view,setView}){
 const [filterOf,setFilterOf]=React.useState("");
 const [dragKey,setDragKey]=React.useState("");
 React.useEffect(()=>{
  if(!filterOf)return;
  const close=()=>setFilterOf("");
  document.addEventListener("click",close);
  return ()=>document.removeEventListener("click",close);
 },[filterOf]);
 if(!result)return null;
 const interactive=typeof setView==="function";
 const columns=interactive?viewColumns(result.columns,view):result.columns;
 const rows=interactive?viewRows(result,view):result.rows;
 const filtered=interactive&&Object.keys(view?.filters||{}).length>0;
 // The server's totals cover every row; with filters on screen, a table shows totals of the rows left.
 const totals=filtered?(result.kind==="table"?viewTotals(result,rows):{}):result.totals;
 if(!result.rows.length)return <SmartEmptyState icon="table" title="No rows" subtitle="Nothing matches these dates and filters." designArea="Table"/>;
 const showAs=result.showAs||"table";
 if(showAs==="tiles"){
  const numbers=columns.filter(column=>column.type==="number");
  return <div className="smart-report-tiles" data-design-area="Summary">
   {numbers.map(column=><div className="smart-report-tile" key={column.key} style={style.summary}>
    <span>{column.label}</span><strong>{formatCell(result.totals[column.key],"number")}</strong></div>)}
  </div>;
 }
 if(showAs==="bar"||showAs==="line"||showAs==="donut"){
  const {label,value}=chartColumns(result);
  if(label&&value)return <div className="smart-report-chart" data-design-area="Table">
   <SmartChart p={{...p,chartType:showAs,chartMaxItems:50,label:"",chartShowValues:true}} records={rows.filter(row=>!row._subtotal)}
    labelOf={row=>formatCell(row[label.key],label.type)} valueOf={row=>Number(row[value.key])||0}/>
  </div>;
 }
 const hasTotals=result.showTotals!==false&&columns.some(column=>totals[column.key]!==undefined);
 // Pivot rows: a group's name shows once (on its first row); subtotal rows stand out.
 const levelKeys=["group","group2","group3"].slice(0,result.levels||0);
 const hideRepeat=(row,index,key)=>{
  if(!levelKeys.length||row._subtotal||index===0)return false;
  const before=rows[index-1];
  if(before._subtotal)return false;
  const level=levelKeys.indexOf(key);
  return level>=0&&level<levelKeys.length-1&&levelKeys.slice(0,level+1).every(item=>before[item]===row[item]);
 };
 const sortBy=key=>setView(current=>({...current,sort:current.sort?.key===key&&current.sort.dir==="asc"?{key,dir:"desc"}:{key,dir:"asc"}}));
 const drop=key=>{
  if(!dragKey||dragKey===key)return;
  const order=columns.map(column=>column.key).filter(item=>item!==dragKey);
  order.splice(order.indexOf(key),0,dragKey);
  setView(current=>({...current,order}));setDragKey("");
 };
 return <div className="smart-report-table" style={style.table} data-design-area="Table">
  {filtered&&result.kind!=="table"?<p className="smart-report-muted smart-report-pad">Totals are hidden while filters are on: they cover every row.</p>:null}
  <table>
   <thead><tr>{columns.map(column=>{
    const sorted=interactive&&view?.sort?.key===column.key?view.sort.dir:"";
    const hasFilter=interactive&&view?.filters?.[column.key];
    return <th key={column.key} style={style.th} className={(column.type==="number"?"is-number":"")+(dragKey===column.key?" is-dragging":"")}
     draggable={interactive} onDragStart={()=>setDragKey(column.key)} onDragOver={event=>{if(dragKey)event.preventDefault();}}
     onDrop={()=>drop(column.key)} onDragEnd={()=>setDragKey("")}
     aria-sort={sorted==="asc"?"ascending":sorted==="desc"?"descending":undefined}>
     {interactive?<span className="smart-report-th">
      <button type="button" className="smart-report-sort" onClick={()=>sortBy(column.key)} title="Sort">
       {column.label}{sorted==="asc"?" ▲":sorted==="desc"?" ▼":""}</button>
      <button type="button" className={"smart-report-icon smart-report-filter-btn"+(hasFilter?" is-on":"")} aria-label={"Filter "+column.label}
       onClick={event=>{event.stopPropagation();setFilterOf(filterOf===column.key?"":column.key);}}>▾</button>
      {filterOf===column.key?<ColumnFilter result={result} column={column} current={view?.filters?.[column.key]}
       onClose={()=>setFilterOf("")}
       onApply={value=>setView(current=>{const filters={...current.filters};if(value)filters[column.key]=value;else delete filters[column.key];return {...current,filters};})}/>:null}
     </span>:column.label}
    </th>;})}</tr></thead>
   <tbody>{rows.map((row,index)=><tr key={String(row._id??row._key??index)} style={row._subtotal?{...style.row,...style.summary}:style.row}
    className={row._subtotal?"is-subtotal":undefined} data-design-area={row._subtotal?"Summary":"Row"}>
    {columns.map(column=><td key={column.key} className={column.type==="number"?"is-number":""}>
     {hideRepeat(row,index,column.key)?"":formatCell(row[column.key],column.type)}</td>)}
   </tr>)}</tbody>
   {hasTotals?<tfoot><tr style={style.summary} data-design-area="Summary">
    {columns.map((column,index)=><td key={column.key} className={column.type==="number"?"is-number":""}>
     {totals[column.key]!==undefined?formatCell(totals[column.key],"number"):index===0?"Total":""}</td>)}
   </tr></tfoot>:null}
  </table>
  {interactive&&!rows.length?<p className="smart-report-muted smart-report-pad">No rows match these column filters.</p>:null}
 </div>;
}

/** Search every field of an Object and its lookups (up to three steps) and tick the ones to add. */
function FieldPicker({objects,object,only,chosen,onToggle,placeholder}){
 const [open,setOpen]=React.useState(false);
 const [search,setSearch]=React.useState("");
 const [closed,setClosed]=React.useState(()=>new Set());
 const box=React.useRef(null);
 React.useEffect(()=>{
  if(!open)return;
  const away=event=>{if(box.current&&!box.current.contains(event.target))setOpen(false);};
  document.addEventListener("mousedown",away);
  return ()=>document.removeEventListener("mousedown",away);
 },[open]);
 const choices=React.useMemo(()=>fieldChoices(objects,object,{only}),[objects,object,only]);
 const objectLabel=(objects||[]).find(item=>item.apiName===object)?.label||object;
 const groups=fieldGroups(searchChoices(choices,search),objectLabel);
 const picked=new Set(chosen);
 return <div className="smart-report-picker-box" ref={box}>
  <input className="smart-report-input" type="search" aria-label="Find fields" placeholder={placeholder||"Find fields, including related ones"}
   value={search} onFocus={()=>setOpen(true)} onChange={event=>{setSearch(event.target.value);setOpen(true);}}
   onKeyDown={event=>{if(event.key==="Escape")setOpen(false);}}/>
  {open?<div className="smart-report-dropdown" role="listbox" aria-multiselectable="true">
   {!groups.length?<p className="smart-report-muted">{object?"No fields match.":"Choose an Object first."}</p>:null}
   {groups.map(group=>{
    const shut=!search&&closed.has(group.group);
    const all=group.items.every(item=>picked.has(item.path));
    return <div key={group.group} className="smart-report-field-group">
     <div className="smart-report-field-head" style={{paddingLeft:6+group.depth*14}}>
      <button type="button" className="smart-report-icon" aria-label={(shut?"Show ":"Hide ")+group.group}
       onClick={()=>setClosed(current=>{const next=new Set(current);if(next.has(group.group))next.delete(group.group);else next.add(group.group);return next;})}>{shut?"▸":"▾"}</button>
      <label className="smart-report-choice"><input type="checkbox" checked={all}
       onChange={()=>group.items.filter(item=>all||!picked.has(item.path)).forEach(item=>onToggle(item.path,!all))}/>
       <strong>{group.group}</strong></label>
      {group.depth?<span className="smart-report-muted">related</span>:null}
     </div>
     {shut?null:group.items.map(item=><label key={item.path} className="smart-report-choice smart-report-field" style={{paddingLeft:30+group.depth*14}}>
      <input type="checkbox" checked={picked.has(item.path)} onChange={event=>onToggle(item.path,event.target.checked)}/>
      {item.name}{item.lookup?<span className="smart-report-muted"> (lookup)</span>:null}</label>)}
    </div>;})}
  </div>:null}
 </div>;
}

/** The builder: one report's Objects, grouping, totals, filters and look. */
function ReportEditor({api,draft,setDraft,objects,folders,onSaved,onCancel,onDeleted,isNew,style}){
 const [busy,setBusy]=React.useState(false);
 const [error,setError]=React.useState("");
 const [preview,setPreview]=React.useState(null);
 const update=changes=>setDraft(current=>({...current,...changes}));
 const updateBlock=(index,changes)=>setDraft(current=>({...current,blocks:current.blocks.map((block,at)=>at===index?{...block,...changes}:block)}));
 const listOf=(index,key,changer)=>updateBlock(index,{[key]:changer(draft.blocks[index][key])});
 const table=draft.kind==="table";
 const [drag,setDrag]=React.useState(null);
 // Pivot (more row fields, or a Columns field) works with one Object.
 const single=draft.blocks.length===1;
 const pivot=!table&&single&&Boolean(draft.blocks[0].groupBy2||draft.blocks[0].groupBy3||draft.blocks[0].across);
 const dateFieldOf=path=>fieldChoices(objects,draft.blocks[0].object,{only:"date"}).some(choice=>choice.path===path);
 // A removed column takes the report's sort with it; later columns move up one place.
 const removeColumn=(index,at)=>setDraft(current=>{
  const last=current.blocks[index].columns.length-1;
  const moved=moveColumn(current,index,at,last);
  const gone=table?"c"+last:"b"+index+"_c"+last;
  return {...moved,sortBy:moved.sortBy===gone?"":moved.sortBy,
   blocks:moved.blocks.map((block,i)=>i===index?{...block,columns:block.columns.slice(0,-1)}:block)};
 });
 // Ticking a field in the picker adds it as a column (a Sum for summary reports); unticking removes it.
 const toggleField=(index,path,on)=>setDraft(current=>{
  const block=current.blocks[index];
  const isIt=column=>column.field===path&&(table||column.summary==="SUM");
  let columns=block.columns;
  if(on){
   if(columns.some(isIt))return current;
   columns=[...columns.filter(column=>column.field||column.summary==="COUNT"),table?{field:path,summary:"",label:""}:{field:path,summary:"SUM",label:""}];
  }else{
   columns=columns.filter(column=>!isIt(column));
   if(!columns.length)columns=[table?{field:"",summary:"",label:""}:{field:"",summary:"COUNT",label:""}];
  }
  return {...current,sortBy:on?current.sortBy:"",blocks:current.blocks.map((item,i)=>i===index?{...item,columns:columns.slice(0,20)}:item)};
 });
 const switchKind=kind=>setDraft(current=>({...current,kind,acrossBucket:kind==="table"?"":current.acrossBucket,
  blocks:current.blocks.slice(0,kind==="table"?1:4).map(block=>({...block,
  groupBy:kind==="table"?"":block.groupBy,groupBy2:kind==="table"?"":block.groupBy2||"",groupBy3:kind==="table"?"":block.groupBy3||"",
  across:kind==="table"?"":block.across||"",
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
   {!table?<label>Group row dates by<select className="smart-report-input" value={draft.bucket} onChange={event=>update({bucket:event.target.value})}>
    {BUCKETS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>:null}
   <label>Show as<select className="smart-report-input" value={draft.showAs} onChange={event=>update({showAs:event.target.value})}>
    {SHOW_AS.filter(([value])=>!table||value==="table").map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>
   <label>Sort by<select className="smart-report-input" value={draft.sortBy||""} onChange={event=>update({sortBy:event.target.value})}>
    <option value="">{table?"Database order":"Group"}</option>
    {sortChoices(draft,objects).map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></label>
   {draft.sortBy?<label>Order<select className="smart-report-input" value={draft.sortDir||"asc"} onChange={event=>update({sortDir:event.target.value})}>
    <option value="asc">A → Z, low → high</option><option value="desc">Z → A, high → low</option></select></label>:null}
   <label className="smart-report-check"><input type="checkbox" checked={draft.showTotals!==false}
    onChange={event=>update({showTotals:event.target.checked})}/> Show totals</label>
   {pivot&&(draft.blocks[0].groupBy2||draft.blocks[0].groupBy3)?<label className="smart-report-check"><input type="checkbox"
    checked={draft.subtotals!==false} onChange={event=>update({subtotals:event.target.checked})}/> Subtotals</label>:null}
   {isNew?<label>Folder<select className="smart-report-input" value={draft.folder||""} onChange={event=>update({folder:event.target.value})}>
    <option value="">No folder</option>{(folders||[]).map(folder=><option key={folder} value={folder}>{folder}</option>)}</select></label>:null}
  </div>
  {draft.blocks.map((block,index)=><fieldset className="smart-report-block" key={index}>
   <legend>{draft.blocks.length>1?"Object "+(index+1):"Data"}</legend>
   <div className="smart-report-grid">
    <label>Object<select className="smart-report-input" value={block.object} onChange={event=>updateBlock(index,{object:event.target.value,
     dateField:"",groupBy:"",groupBy2:"",groupBy3:"",across:"",columns:[table?{field:"",summary:"",label:""}:{field:"",summary:"COUNT",label:""}],filters:[]})}>
     <option value="">Choose an Object</option>
     {objects.map(object=><option key={object.apiName} value={object.apiName}>{object.label||object.apiName}</option>)}</select></label>
    {draft.blocks.length>1?<label>Label<input className="smart-report-input" value={block.label} placeholder="Sales"
     onChange={event=>updateBlock(index,{label:event.target.value})}/></label>:null}
    <label>Date field<FieldSelect objects={objects} object={block.object} value={block.dateField} only="date" blank="No date filter"
     label="Date field" onChange={value=>updateBlock(index,{dateField:value})}/></label>
    {!table?<label>Rows<FieldSelect objects={objects} object={block.object} value={block.groupBy} blank="No grouping (grand totals)"
     label="Rows" onChange={value=>updateBlock(index,value?{groupBy:value}:{groupBy:"",groupBy2:"",groupBy3:""})}/></label>:null}
    {!table&&single&&block.groupBy?<label>Then rows by<FieldSelect objects={objects} object={block.object} value={block.groupBy2||""}
     blank="Nothing more" label="Then rows by" onChange={value=>updateBlock(index,value?{groupBy2:value}:{groupBy2:"",groupBy3:""})}/></label>:null}
    {!table&&single&&block.groupBy2?<label>Then rows by<FieldSelect objects={objects} object={block.object} value={block.groupBy3||""}
     blank="Nothing more" label="Then rows by (third)" onChange={value=>updateBlock(index,{groupBy3:value})}/></label>:null}
    {!table&&single?<label>Columns<FieldSelect objects={objects} object={block.object} value={block.across||""}
     blank="None (one column per value)" label="Columns" onChange={value=>{updateBlock(index,{across:value});if(!value)update({acrossBucket:""});}}/></label>:null}
    {!table&&single&&block.across&&dateFieldOf(block.across)?<label>Group column dates by<select className="smart-report-input"
     value={draft.acrossBucket||""} onChange={event=>update({acrossBucket:event.target.value})}>
     {BUCKETS.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>:null}
   </div>
   <div className="smart-report-list">
    <span className="smart-report-list-title">{table?"Columns":"Values"}</span>
    <FieldPicker objects={objects} object={block.object} only={table?"any":"number"}
     placeholder={table?"Find fields to show, including related ones":"Find number fields to add as Sum of…"}
     chosen={block.columns.filter(column=>table||column.summary==="SUM").map(column=>column.field).filter(Boolean)}
     onToggle={(path,on)=>toggleField(index,path,on)}/>
    {block.columns.map((column,at)=><div className={"smart-report-line"+(drag&&drag.block===index&&drag.at===at?" is-dragging":"")} key={at}
     draggable onDragStart={()=>setDrag({block:index,at})} onDragEnd={()=>setDrag(null)}
     onDragOver={event=>{if(drag&&drag.block===index)event.preventDefault();}}
     onDrop={()=>{if(drag&&drag.block===index)setDraft(current=>moveColumn(current,index,drag.at,at));setDrag(null);}}>
     <span className="smart-report-grip" aria-hidden="true">⋮⋮</span>
     <button type="button" className="smart-report-icon" aria-label="Move up" disabled={at===0}
      onClick={()=>setDraft(current=>moveColumn(current,index,at,at-1))}>↑</button>
     <button type="button" className="smart-report-icon" aria-label="Move down" disabled={at===block.columns.length-1}
      onClick={()=>setDraft(current=>moveColumn(current,index,at,at+1))}>↓</button>
     {!table?<select className="smart-report-input" aria-label="Summary" value={column.summary}
      onChange={event=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,summary:event.target.value,field:event.target.value==="COUNT"?"":item.field}:item))}>
      {SUMMARIES.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>:null}
     {table||column.summary!=="COUNT"?<FieldSelect objects={objects} object={block.object} value={column.field}
      only={!table&&(column.summary==="SUM"||column.summary==="AVG")?"number":!table?"own":"any"} label="Column field"
      onChange={value=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,field:value}:item))}/>:<span className="smart-report-muted">of records</span>}
     <input className="smart-report-input" aria-label="Column heading" placeholder="Heading (optional)" value={column.label}
      onChange={event=>listOf(index,"columns",list=>list.map((item,i)=>i===at?{...item,label:event.target.value}:item))}/>
     <button type="button" className="smart-report-icon" aria-label="Remove column" disabled={block.columns.length<2}
      onClick={()=>removeColumn(index,at)}>✕</button>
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
  {!table&&!pivot&&draft.blocks.length<4?<button type="button" className="smart-report-link"
   onClick={()=>setDraft(current=>({...current,blocks:[...current.blocks,{object:"",label:"",dateField:"",groupBy:"",
    columns:[{field:"",summary:"COUNT",label:""}],filters:[]}]}))}>+ Add another Object side by side (e.g. Refunds next to Sales)</button>:null}
  {dateFieldWarning(draft)?<p className="smart-report-note" role="status">{dateFieldWarning(draft)} Choose a Date field above.</p>:null}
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


/** Who can see one report: everyone in the app or only those it is shared with, plus its owner. */
function SharePanel({api,report,canManage,userIsOwner,onClose,onSaved}){
 const [sharing,setSharing]=React.useState(null);
 const [principals,setPrincipals]=React.useState(null);
 const [owner,setOwner]=React.useState("");
 const [busy,setBusy]=React.useState(false);
 const [error,setError]=React.useState("");
 React.useEffect(()=>{
  let live=true;
  Promise.all([api.access(report.name),api.principals()]).then(([answer,people])=>{
   if(!live)return;
   setSharing({visibility:answer.visibility,shares:answer.shares});setOwner(answer.ownerId);setPrincipals(people);
  }).catch(failure=>{if(live)setError(message(failure));});
  return ()=>{live=false;};
 },[api,report.name]);
 const change=(at,changes)=>setSharing(current=>({...current,shares:current.shares.map((share,i)=>i===at?{...share,...changes}:share)}));
 const save=async()=>{
  setBusy(true);setError("");
  try{
   await api.setAccess(report.name,{visibility:sharing.visibility,shares:sharing.shares.filter(share=>share.principal)});
   if((canManage||userIsOwner)&&owner&&owner!==report.ownerId)await api.setOwner(report.name,owner);
   onSaved();
  }catch(failure){setError(message(failure));}finally{setBusy(false);}
 };
 return <div className="smart-report-panel" role="dialog" aria-label={"Who can see "+(report.label||report.name)}>
  <div className="smart-report-header"><strong>Who can see “{report.label||report.name}”</strong>
   <button type="button" className="smart-report-icon" aria-label="Close" onClick={onClose}>✕</button></div>
  {!sharing?<p className="smart-report-muted">{error||"Loading…"}</p>:<>
   <label className="smart-report-choice"><input type="radio" checked={sharing.visibility==="app"}
    onChange={()=>setSharing(current=>({...current,visibility:"app"}))}/> Everyone who can open this app</label>
   <label className="smart-report-choice"><input type="radio" checked={sharing.visibility==="private"}
    onChange={()=>setSharing(current=>({...current,visibility:"private"}))}/> Only the owner, report managers and the people below</label>
   <div className="smart-report-list">
    <span className="smart-report-list-title">Shared with</span>
    {sharing.shares.map((share,at)=><div className="smart-report-line" key={at}>
     <select className="smart-report-input smart-report-short" aria-label="Share with" value={share.type}
      onChange={event=>change(at,{type:event.target.value,principal:""})}>
      {SHARE_TYPES.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
     <select className="smart-report-input" aria-label="Who" value={share.principal} onChange={event=>change(at,{principal:event.target.value})}>
      <option value="">Choose…</option>
      {principalChoices(principals,share.type).map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}</select>
     <select className="smart-report-input smart-report-short" aria-label="Access" value={share.access}
      onChange={event=>change(at,{access:event.target.value})}>
      <option value="read">Can view</option><option value="edit">Can edit</option></select>
     <button type="button" className="smart-report-icon" aria-label="Remove"
      onClick={()=>setSharing(current=>({...current,shares:current.shares.filter((_,i)=>i!==at)}))}>✕</button>
    </div>)}
    <button type="button" className="smart-report-link" disabled={sharing.shares.length>=50}
     onClick={()=>setSharing(current=>({...current,shares:[...current.shares,{type:"role",principal:"",access:"read"}]}))}>+ Share with a role, permission set or user</button>
   </div>
   {canManage||userIsOwner?<label className="smart-report-grid-label">Owner<select className="smart-report-input" value={owner}
    onChange={event=>setOwner(event.target.value)}>
    {!owner?<option value="">No owner</option>:null}
    {principalChoices(principals,"user").map(choice=><option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></label>
    :<p className="smart-report-muted">Owner: {report.ownerName||"none"}</p>}
   {error?<p className="smart-report-error" role="alert">{error}</p>:null}
   <div className="smart-report-actions smart-report-end">
    <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
    <button type="button" className="is-primary" disabled={busy} onClick={save}>Save</button>
   </div>
  </>}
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
 const [list,setList]=React.useState({reports:[],folders:[],canManage:false,canCreate:false,canBuild:false,loaded:false});
 const [tab,setTab]=React.useState("reports");
 const [folder,setFolder]=React.useState("");
 const [search,setSearch]=React.useState("");
 const [editSearch,setEditSearch]=React.useState("");
 const [picked,setPicked]=React.useState("");
 const name=fixedName||picked;
 const [report,setReport]=React.useState(null);
 const [canEdit,setCanEdit]=React.useState(false);
 const [inputs,setInputs]=React.useState({});
 const [result,setResult]=React.useState(null);
 const [state,setState]=React.useState({loading:false,error:""});
 const [mode,setMode]=React.useState("view");
 const [draft,setDraft]=React.useState(null);
 const [catalog,setCatalog]=React.useState(null);
 const [exporting,setExporting]=React.useState(false);
 const [sharingOf,setSharingOf]=React.useState(null);
 const [view,setView]=React.useState(emptyView);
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

 // The reports this person can see, the app's folders and what they may do.
 React.useEffect(()=>{
  if(!api||p.builderPreview)return;
  let live=true;
  api.list().then(answer=>{if(live)setList({reports:answer.reports??[],folders:answer.folders??[],canManage:answer.canManage===true,
   canCreate:answer.canCreate===true,canBuild:answer.canBuild===true,loaded:true});})
   .catch(error=>{if(live){setList(current=>({...current,loaded:true}));setState({loading:false,error:message(error)});}});
  return ()=>{live=false;};
 },[api,refresh,p.builderPreview]);
 // The chosen report's definition: its date range and the filters people may change.
 React.useEffect(()=>{
  if(!api||!name||p.builderPreview){setReport(null);return;}
  let live=true;
  api.get(name).then(answer=>{
   if(!live)return;
   setReport(answer.report);setCanEdit(answer.canEdit===true);setView(emptyView());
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

 const act=async action=>{
  setState(current=>({...current,error:""}));
  try{await action();}catch(error){setState(current=>({...current,loading:false,error:message(error)}));}
 };
 const openEditor=existing=>act(async()=>{
  setState({loading:true,error:""});
  const objects=catalog??(await api.catalog()).objects??[];
  setCatalog(objects);
  const definition=existing?(await api.get(existing)).report:null;
  setDraft(definition?JSON.parse(JSON.stringify(definition)):{...blankReport(objects[0]?.apiName??""),folder:folder&&folder!==UNFILED?folder:""});
  setMode(definition?"edit":"new");setTab("builder");
  setState({loading:false,error:""});
 });
 const doExport=async format=>{
  if(!report)return;
  setExporting(true);
  try{await api.exportFile(report.name,{inputs,timeZone:timeZone(),format});}
  catch(error){setState(current=>({...current,error:message(error)}));}
  finally{setExporting(false);}
 };
 const setInput=(key,value)=>setInputs(current=>({...current,[key]:value}));
 const reload=()=>setRefresh(n=>n+1);
 const listed=list.reports.find(item=>item.name.toLowerCase()===String(name).toLowerCase());
 const errorLine=state.error?<p className="smart-report-error" role="alert">{state.error}</p>:null;

 // One report: its dates, filters, rows and export. Used alone (Text Source) or opened from the list.
 const viewer=<>
  <div className="smart-report-header" style={style.header} data-design-area="Header">
   {fixedName?<strong style={style.title}>{report?.label||p.label||fixedName}</strong>
    :<span className="smart-report-title-line">
     <button type="button" className="smart-report-link" onClick={()=>{setPicked("");setReport(null);setResult(null);}}>‹ All reports</button>
     <strong style={style.title}>{report?.label||listed?.label||name}</strong>
     {report?.folder?<span className="smart-report-muted">{report.folder}</span>:null}</span>}
   <span className="smart-report-actions">
    {canEdit&&report?<button type="button" onClick={()=>openEditor(report.name)}>Edit</button>:null}
    {canEdit&&report&&!fixedName?<button type="button" onClick={()=>setSharingOf(listed||report)}>Share</button>:null}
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
  {report&&dateFieldWarning(report,inputs.DatePreset)?<p className="smart-report-note" role="status">{dateFieldWarning(report,inputs.DatePreset)}</p>:null}
  {errorLine}
  {result?<>
   {result.cut?<p className="smart-report-note">{cutMessage(result)}</p>:null}
   {viewChanged(view)?<p className="smart-report-muted smart-report-view-note">Sorted or filtered on your screen only
    {result.cut?" (the "+result.rows.length+" rows shown)":""}. <button type="button" className="smart-report-link"
     onClick={()=>setView(emptyView())}>Reset view</button></p>:null}
   <ResultView p={p} result={result} style={style} view={view} setView={setView}/>
  </>:state.loading&&name?<p className="smart-report-muted">Loading…</p>:null}
 </>;

 if(fixedName&&mode==="view")return <div className="smart-report" style={style.body} data-design-area="Body">{viewer}</div>;

 const counts=folderCounts(list.reports,list.folders);
 const shown=reportsIn(list.reports,folder,search);
 const editable=list.reports.filter(item=>item.canEdit);
 const library=<div className="smart-report-library">
  <nav className="smart-report-folders" aria-label="Folders">
   {[["","All reports"],[UNFILED,"No folder"],...list.folders.map(item=>[item,item])].map(([key,text])=>
    <div key={key||"all"} className={"smart-report-folder"+(folder===key?" is-on":"")}>
     <button type="button" className="smart-report-folder-name" onClick={()=>setFolder(key)}>{text}
      <span className="smart-report-muted">{counts[key===UNFILED||!key?key:key.toLowerCase()]??0}</span></button>
     {list.canManage&&key&&key!==UNFILED?<button type="button" className="smart-report-icon" aria-label={"Delete folder "+text}
      onClick={()=>act(async()=>{if(!window.confirm("Delete the folder "+text+"? Its reports stay, with no folder."))return;
       await api.deleteFolder(key);if(folder===key)setFolder("");reload();})}>✕</button>:null}
    </div>)}
   {list.canCreate?<button type="button" className="smart-report-link" onClick={()=>act(async()=>{
    const answer=window.prompt("Folder name");if(!answer||!answer.trim())return;
    const made=await api.createFolder(answer.trim());setFolder(made.folder);reload();})}>+ New folder</button>:null}
  </nav>
  <div className="smart-report-library-main">
   <input className="smart-report-input" type="search" aria-label="Search reports" placeholder="Search reports"
    value={search} onChange={event=>setSearch(event.target.value)}/>
   {errorLine}
   {!list.loaded?<p className="smart-report-muted">Loading reports…</p>
    :!shown.length?<SmartEmptyState icon="table" title={list.reports.length?"No reports match":"No reports yet"}
     subtitle={list.canCreate?"Make one in the Builder tab.":"Ask a manager to make one."} designArea="Table"/>
    :<div className="smart-report-table" style={style.table} data-design-area="Table"><table>
     <thead><tr><th style={style.th}>Report</th><th style={style.th}>Folder</th><th style={style.th}>Owner</th>
      <th style={style.th}>Who can see</th><th style={style.th}></th></tr></thead>
     <tbody>{shown.map(item=><tr key={item.name} style={style.row} data-design-area="Row">
      <td><button type="button" className="smart-report-link" onClick={()=>{setPicked(item.name);setResult(null);}}>{item.label||item.name}</button></td>
      <td>{item.canEdit?<select className="smart-report-input" aria-label={"Folder of "+(item.label||item.name)} value={item.folder||""}
       onChange={event=>act(async()=>{await api.moveToFolder(item.name,event.target.value);reload();})}>
       <option value="">No folder</option>{list.folders.map(each=><option key={each} value={each}>{each}</option>)}</select>
       :item.folder||<span className="smart-report-muted">No folder</span>}</td>
      <td>{item.ownerName||<span className="smart-report-muted">None</span>}</td>
      <td>{sharingSummary(item)}</td>
      <td className="smart-report-row-actions">{item.canEdit?<>
       <button type="button" onClick={()=>openEditor(item.name)}>Edit</button>
       <button type="button" onClick={()=>setSharingOf(item)}>Share</button></>:null}</td>
     </tr>)}</tbody>
    </table></div>}
  </div>
 </div>;

 const editing=(mode==="edit"||mode==="new")&&draft;
 const builder=editing?<ReportEditor api={api} draft={draft} setDraft={setDraft} objects={catalog??[]} folders={list.folders}
   isNew={mode==="new"} style={style}
   onCancel={()=>{setMode("view");setDraft(null);}}
   onSaved={saved=>{setMode("view");setDraft(null);setTab("reports");setPicked(saved.name);reload();}}
   onDeleted={()=>{setMode("view");setDraft(null);setTab("reports");setPicked("");setReport(null);setResult(null);reload();}}/>
  :<div className="smart-report-open">
   <div className="smart-report-header">
    <input className="smart-report-input" type="search" aria-label="Find a report to edit" placeholder="Find a report to edit"
     value={editSearch} onChange={event=>setEditSearch(event.target.value)}/>
    {list.canCreate?<button type="button" className="is-primary" onClick={()=>openEditor(null)}>New report</button>:null}
   </div>
   {errorLine}
   <div className="smart-report-pick-list">
    {reportsIn(editable,"",editSearch).map(item=><button type="button" key={item.name} onClick={()=>openEditor(item.name)}>
     <strong>{item.label||item.name}</strong><span className="smart-report-muted">{item.folder||"No folder"}</span></button>)}
    {!reportsIn(editable,"",editSearch).length?<p className="smart-report-muted">{editable.length?"No reports match.":"No reports you can edit yet."}</p>:null}
   </div>
  </div>;

 const showBuilder=list.canBuild&&tab==="builder";
 return <div className="smart-report" style={style.body} data-design-area="Body">
  {list.canBuild&&!fixedName?<div className="smart-report-tabs" role="tablist">
   <button type="button" role="tab" aria-selected={!showBuilder} className={!showBuilder?"is-on":""} onClick={()=>setTab("reports")}>Reports</button>
   <button type="button" role="tab" aria-selected={showBuilder} className={showBuilder?"is-on":""} onClick={()=>setTab("builder")}>Builder</button>
  </div>:null}
  {showBuilder||(fixedName&&editing)?builder:name?viewer:library}
  {sharingOf?<SharePanel api={api} report={sharingOf} canManage={list.canManage}
   userIsOwner={sharingOf.isOwner===true}
   onClose={()=>setSharingOf(null)} onSaved={()=>{setSharingOf(null);reload();}}/>:null}
 </div>;
}
