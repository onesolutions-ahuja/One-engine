import {fillStyle} from "../smart/shared/fillGradient.mjs";

/** Cart is presentation-only; expressions and actions use the existing shared runtimes. */
import {groupCartRows} from './cartGrouping.js';
import {cartRowScrollTarget} from './cartRowScroll.js';
import SmartEmptyState from '../smart/shared/SmartEmptyState.jsx';
import {smartCustomButtonAppearance} from '../smart/shared/SmartCustomButtonAppearance.js';
import {smartPartOffsetStyle,smartPartOrderStyle,smartPartSide} from '../smart/shared/SmartPartPlacement.js';
import icons from '../smart_icon/iconCatalog.json';
import {smartIconPaint} from '../smart_icon/iconPaint.js';

const knownIcons=new Set(icons.map(icon=>icon.id));
/** Builder area of each row button: Custom 1-2 = Button / Button 2, Custom 3 = Button 3,
 * Custom 4 = Button 6 (Button 4/5 are the cart's + and −). */
const ACTION_AREA={customButton1:"Button",customButton2:"Button 2",customButton3:"Button 3",customButton4:"Button 6"};
/** Quantity box: the quantity as a typing box. Enter (or leaving the box) with a new whole
 * number fires the cart's On Change with that number as its value. */
function QtyBox({value,disabled,label,onCommit,style}){
 const [draft,setDraft]=React.useState(String(value??""));
 React.useEffect(()=>setDraft(String(value??"")),[value]);
 const commit=()=>{
  const text=draft.trim();
  const next=Number(text);
  if(text===""||!Number.isInteger(next)||next<0||next>99999||next===Number(value)){setDraft(String(value??""));return;}
  onCommit(next);
 };
 return <input type="text" inputMode="numeric" pattern="[0-9]*" className="smart-cart-qty-input" aria-label={label}
  value={draft} disabled={disabled} style={style}
  onChange={event=>setDraft(event.target.value.replace(/[^0-9]/g,"").slice(0,5))}
  onFocus={event=>event.target.select()}
  onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();event.currentTarget.blur();}
   else if(event.key==="Escape"){setDraft(String(value??""));event.currentTarget.blur();}}}
  onBlur={commit} onClick={event=>event.stopPropagation()}/>;
}

const n=(v,f,min=0,max=2000)=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):f;
const shadow=v=>v==="large"?"0 8px 20px #0003":v==="medium"?"0 3px 9px #0003":v==="small"?"0 1px 4px #0002":"none";
const border=v=>v?"1px solid "+v:"1px solid transparent";
const align=v=>["left","center","right"].includes(v)?v:"left";
const summaryJustify=v=>v==="left"?"flex-start":v==="center"?"center":v==="right"?"flex-end":undefined;

const names=['Column 1','Column 2','Column 3','Column 4','Column 5'];
const headings=['Product','Unit price','Quantity','Total','Discount'];
const tracks=['minmax(0,2.2fr)','minmax(0,1fr)','minmax(78px,1.35fr)','minmax(0,1fr)','minmax(0,1fr)'];
const numericType=/^(Number|Currency|Percent|Integer|Decimal|Double|Float|Long|Short|Int)$/i;

// A direct field is @Field or @Object.Field (not a relationship path or formula).
const directField=source=>/^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$/.exec(typeof source==="string"?source.trim():"")?.[1]??null;
const display=value=>value===null||value===undefined||value===""?"—":String(value);
/** One currency formatter per currency (building Intl.NumberFormat per amount per render is slow). */
const formatters=new Map();
function currencyFormatter(code){
 let format=formatters.get(code);
 if(!format){
  try{format=new Intl.NumberFormat("en-GB",{style:"currency",currency:code});}
  catch{format=new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP"});}
  formatters.set(code,format);
 }
 return format;
}
/** Most cart lines shown; a longer cart says so (never a silent cut). */
const MAX_LINES=200;

export default function SmartCart({p,records,Picture,expression,resolveImage,fieldAllowed,fire}){
 const allows=(key,row)=>typeof fieldAllowed!=='function'||fieldAllowed(key,row);
 const fieldExpression=(key,source,row)=>allows(key,row)?expression(source,row):'';
 const demo=p.builderPreview===true&&!records.length;
 const actions=p.actionFlows&&typeof p.actionFlows==="object"&&!Array.isArray(p.actionFlows)?p.actionFlows:{};
 const canClick=Boolean(actions.click)&&!p.previewOnly&&!p.builderPreview;

 // Per-button metadata actions; legacy qtyIcon is a compatibility fallback.
 const showIncrease=p.qtyIncreaseVisible!==false;
 const showDecrease=p.qtyDecreaseVisible!==false;
 const canIncrease=showIncrease&&Boolean(actions.qtyIncrease||actions.qtyIcon)&&!p.previewOnly&&!p.builderPreview;
 const canDecrease=showDecrease&&Boolean(actions.qtyDecrease||actions.qtyIcon)&&!p.previewOnly&&!p.builderPreview;
 // Quantity side: "selected" puts − qty + in the selected row's button bar (the column shows the
 // number only); blank/"row" keeps them in the Quantity column of every row, as before.
 const qtyInSelected=p.qtyPlacement==="selected";
 const canTypeQty=p.qtyInput===true&&Boolean(actions.change)&&!p.previewOnly&&!p.builderPreview;

 // Group the full authorised collection before limiting the visible rows.
 // Preserve the source records: row actions still use their real record IDs.
 // Grouped once per change of the lines (not on every render).
 const groupQuantityField=directField(p.column3Source)||'Quantity';
 const grouped=React.useMemo(()=>demo?Array.from({length:3},(_,i)=>({id:"preview-"+i,Quantity:1,__preview:true}))
   :groupCartRows(records,{quantityField:groupQuantityField}),[demo,records,groupQuantityField]);
 const rows=grouped.length>MAX_LINES?grouped.slice(0,MAX_LINES):grouped;
 const hiddenLines=grouped.length-rows.length;

 // Select the most recently appended item by default. Preserve a manually
 // selected row until it is removed, and automatically follow newly added rows.
 // Both effects run before the browser paints: the new line is there, selected and in view
 // in one picture (after the paint, a slow till showed the old list first: a flicker).
 // __rowKey: a line shown before its save finished keeps its key when the saved one replaces
 // it, so the row (and its picture) stays on screen instead of being drawn again.
 const rowKeys=rows.map((row,i)=>String(row?.__rowKey??row?.Id??row?.id??i));
 const rowSignature=rowKeys.join("\\u001f");
 const [selectedKey,setSelectedKey]=React.useState(()=>rowKeys.at(-1)??null);
 const previousKeys=React.useRef(rowKeys);
 const rowsRef=React.useRef(null);

 React.useLayoutEffect(()=>{
   const before=previousKeys.current;
   const added=rowKeys.filter(key=>!before.includes(key));
   setSelectedKey(current=>added.length?added.at(-1):
     current&&rowKeys.includes(current)?current:rowKeys.at(-1)??null);
   previousKeys.current=rowKeys;
 },[rowSignature]);

 // Keep the selected cart row visible as new products are added.
 // Only scroll the cart rows, not the entire page or summary.
 React.useLayoutEffect(()=>{
   if(p.builderPreview)return;
   const container=rowsRef.current;
   if(!container||!selectedKey)return;

   // Scroll a whole row at a time, so the top row is never cut in half.
   // The last rows may need a little room below them to do that.
   container.style.paddingBottom="";
   const rowEls=[...container.children].filter(row=>row.dataset.rowKey);
   const selected=rowEls.findIndex(row=>row.dataset.rowKey===selectedKey);
   if(selected<0)return;
   const target=cartRowScrollTarget({
     rows:rowEls.map(row=>({top:row.offsetTop-container.offsetTop,height:row.offsetHeight})),
     selected,scrollTop:container.scrollTop,viewHeight:container.clientHeight
   });
   if(target===null)return;
   const room=target-(container.scrollHeight-container.clientHeight);
   if(room>0)container.style.paddingBottom=Math.ceil(room)+"px";
   container.scrollTop=target;
 },[selectedKey,rowSignature,p.builderPreview]);

 // Custom Button 1-2 show unless switched off; 3-4 are new, so they show once switched on
 // (or once they have an action). Each can show text, an icon, or both (… shows).
 const expandedActions=[1,2,3,4].map(index=>{
  const key="customButton"+index;
  const visible=index<=2?p[key+"Visible"]!==false
   :p[key+"Visible"]===true||(p[key+"Visible"]!==false&&Boolean(actions[key]));
  const icon=knownIcons.has(p[key+"Icon"])?p[key+"Icon"]:"";
  return {key,label:String(p[key+"Label"]||"Custom Button "+index),visible,icon,
   display:icon?(p[key+"Display"]||"icon+text"):"text"};
 }).filter(action=>action.visible);

 // Row buttons set to the right side move to the far end of the row;
 // the first of them takes the free space. Blank keeps them on the left.
 const firstRightAction=expandedActions.find(action=>
  smartPartSide(p[action.key+"Placement"],"left")==="right")?.key;

 // Financial amounts come from explicit permission-checked Page State/Flow
 // bindings. Do not infer VAT, discounts or a payable total from line prices.
 const money=value=>{
  if(value===null||value===undefined||value==="")return null;
  const amount=Number(value);
  if(!Number.isFinite(amount))return null;
  return currencyFormatter(/^[A-Z]{3}$/.test(p.currencyCode||"")?p.currencyCode:"GBP").format(amount);
 };

 // The same existing ribbon expression evaluator resolves @Field, formulas,
 // literals and Flow-bound Page State values; all fields come from authorised rows.
 const summaryRecord=records[0]??{};
 const summarySource=(source,key)=>{
  if(!allows(key,summaryRecord))return null;
  const saved=typeof source==='string'
   ?/^@ThisPage\.(?!Session\.)[A-Za-z_][A-Za-z0-9_]{0,79}\.([A-Za-z][A-Za-z0-9_]{0,63})$/i.exec(source):null;
  if(saved&&!['value','recordId','text','textSource','imageSource','badgeText'].includes(saved[1])){
   const key=saved[1];
   return p.pageState&&Object.prototype.hasOwnProperty.call(p.pageState,key)
    ?p.pageState[key]:null;
  }
  return expression(source,summaryRecord);
 };

 // Summary slots accept free-form text as well as numeric bindings. Only
 // numeric results (and explicitly numeric Object fields) receive the default
 // currency formatter; user-authored text must never be coerced to a number.
 const summaryValue=(source,key)=>{
  const value=summarySource(source,key);
  if(value===null||value===undefined||value==="")return null;
  const fieldName=directField(source);
  const sourceObject=Array.isArray(p.objects)
   ?p.objects.find(item=>item.apiName===p.objectApiName):null;
  const field=fieldName?sourceObject?.fields?.find(item=>item.apiName===fieldName):null;
  if(field){
   if(numericType.test(field.dataType))return money(value);
   return typeof value==="string"||typeof value==="number"||typeof value==="boolean"
    ?String(value):null;
  }
  if(typeof value==="number"||typeof value==="string"&&value.trim()!==""
    &&Number.isFinite(Number(value)))return money(value);
  return typeof value==="string"||typeof value==="boolean"?String(value):null;
 };
 const displayFormula=(key,source,fallback)=>typeof source==='string'&&source.trim()
  ?fieldExpression(key,source,{}):fallback;
 const summaryLabel=(key,fallback)=>displayFormula(key,p[key],fallback);
 const summaryLabels={
  Subtotal:summaryLabel('subtotalLabel','Subtotal'),
  Discount:summaryLabel('discountLabel','Discount'),
  Tax:summaryLabel('taxLabel','Tax'),
  Total:summaryLabel('totalLabel','Total')
 };
 const summaryAmounts={Subtotal:summaryValue(p.subtotalValue,'subtotalValue'),
  Discount:summaryValue(p.discountValue,'discountValue'),
  Tax:summaryValue(p.taxValue,'taxValue'),
  Total:summaryValue(p.totalValue,'totalValue')};

 const rowHeight=n(p.rowHeight,64,24);
 // Table side padding is the whole left/right inset of the item table: from the
 // table edge to the first and last column (header and every row), e.g. 5px.
 // Default 6px, the value the Padding control shows when nothing is set.
 const sidePaddingSet=true;
 const visible=Array.isArray(p.columnVisibility)
   ?names.flatMap((name,index)=>p.columnVisibility.includes(name)?[index]:[])
   :[0,1,2,3,4];
 const columnWidth=index=>{
  const width=n(p['cartColumn'+(index+1)+'Width'],0,0,10000);
  return width>0?'minmax(0,'+width+'px)':tracks[index];
 };
 const columns=visible.length?visible.map(columnWidth).join(' '):'1fr';
 const columnStyle=(index,header)=>{
  const prefix='cartColumn'+(index+1)+(header?'Header':'Cell');
  const bold=p['cartColumn'+(index+1)+'Bold'];
  const alignment=p['cartColumn'+(index+1)+'Alignment'];
  return {...fillStyle(p[prefix+'Fill']||undefined),color:p[prefix+'TextColor']||undefined,
   fontSize:n(p['cartColumn'+(index+1)+'TextSize'],header?11:n(p.rowTextSize,13,8,96),8,96),
   fontWeight:bold===true?700:bold===false?400:header?undefined:p.rowBold===true?700:undefined,
   textAlign:alignment?align(alignment):undefined,
   ...(header?{}:{width:'100%',justifySelf:'stretch'}),
   ...(index===0&&alignment?{justifyContent:alignment==='left'?'flex-start':alignment==='right'?'flex-end':'center'}:{})};
 };
 const columnHeadings=headings.map((heading,index)=>
  displayFormula('cartColumn'+(index+1)+'Header',p['cartColumn'+(index+1)+'Header'],heading));
 const supportingDefault=demo?'Preview items (3)':
  rows.reduce((sum,row)=>sum+Number(row.Quantity||0),0)+' items';
 const supportingText=displayFormula('cartSupportingSource',p.cartSupportingSource,supportingDefault);

 const sources=[null,p.column2Source,p.column3Source,p.column4Source,p.column5Source];
 const object=Array.isArray(p.objects)?p.objects.find(item=>item.apiName===p.objectApiName):null;
 const quantityField=directField(p.column3Source);
 const field=quantityField?object?.fields?.find(item=>item.apiName===quantityField):null;

 const renderQuantity=(record,name,payload,bar=false)=>{
  const legacy=!p.column3Source;
  const legacyKey=['Quantity','quantity','Qty','qty'].find(key=>record?.[key]!==undefined);
  const fieldName=legacy?legacyKey:quantityField;
  const raw=fieldName?record?.[fieldName]:undefined;
  const computed=legacy?raw:fieldExpression('column3Source',p.column3Source,record);
  // A calculated number is not a writable numeric field: suppress +/- for formulas.
  const numeric=allows('column3Source',record)&&Boolean(fieldName)&&(legacy
   ?(typeof raw==='number'&&Number.isFinite(raw)||
     typeof raw==='string'&&raw.trim()!==''&&Number.isFinite(Number(raw)))
   :field?numericType.test(field.dataType):typeof raw==='number'&&Number.isFinite(raw));
  const quantity=numeric&&computed!==null&&computed!==undefined&&computed!==''&&Number.isFinite(Number(computed))
    ?Number(computed):null;
  if(!numeric||(qtyInSelected&&!bar))return <span className="smart-cart-qty-value">{display(computed)}</span>;
  return <div className="smart-cart-qty-controls" data-in-bar={bar?"true":undefined} aria-label={"Quantity controls for "+String(name||"Product")}>
   {showDecrease&&<button type="button" data-design-area={p.builderPreview?"Button 5":undefined} className="smart-cart-qty-button" style={{...smartCustomButtonAppearance(p,"qtyDecrease"),...smartPartOrderStyle(p.qtyDecreasePlacement,"left"),...smartPartOffsetStyle(p,"qtyDecrease")}}
    aria-label={"Decrease quantity for "+String(name||"Product")}
    disabled={demo||!canDecrease||payload.recordId===null||quantity===null||quantity<=0}
    onClick={()=>fire?.(actions.qtyDecrease?'qtyDecrease':'qtyIcon',{...payload,delta:-1,operation:"decrement",fieldApiName:fieldName,quantity:Number(payload.record?.[fieldName]??quantity)})}>−</button>}
   {p.qtyInput===true&&quantity!==null
    ?<QtyBox value={quantity} disabled={demo||!canTypeQty||payload.recordId===null}
      label={"Quantity for "+String(name||"Product")} style={smartPartOffsetStyle(p,"qtyBox")}
      onCommit={next=>fire?.("change",{...payload,value:next,quantity:next,delta:next-quantity,
       operation:"set",fieldApiName:fieldName})}/>
    :<span className="smart-cart-qty-value" aria-label={quantity===null?"Quantity not bound":"Quantity "+quantity}>{display(computed)}</span>}
   {showIncrease&&<button type="button" data-design-area={p.builderPreview?"Button 4":undefined} className="smart-cart-qty-button" style={{...smartCustomButtonAppearance(p,"qtyIncrease"),...smartPartOrderStyle(p.qtyIncreasePlacement,"right"),...smartPartOffsetStyle(p,"qtyIncrease")}}
    aria-label={"Increase quantity for "+String(name||"Product")}
    disabled={demo||!canIncrease||payload.recordId===null||quantity===null}
    onClick={()=>fire?.(actions.qtyIncrease?'qtyIncrease':'qtyIcon',{...payload,delta:1,operation:"increment",fieldApiName:fieldName,quantity:Number(payload.record?.[fieldName]??quantity)})}>+</button>}
  </div>;
 };

 return <section className="smart-cart-root" aria-label="Smart Cart" style={{
  ...fillStyle(p.backgroundColor||"#fff"),border:border(p.borderColor),
  borderRadius:n(p.radius,12),boxShadow:shadow(p.shadow)}}>
  <header data-design-area={p.builderPreview?"Header":undefined} className="smart-cart-header" style={{
   ...smartPartOffsetStyle(p,"header"),
   ...fillStyle(p.headerBodyColor??"#255d9d"),
   borderRadius:n(p.headerRadius,12,0,600),
   height:n(p.headerBoxHeight,52,24),minHeight:n(p.headerBoxHeight,52,24),
   width:p.headerBoxWidth!==undefined&&p.headerBoxWidth!==null&&p.headerBoxWidth!==''
    ?Math.min(10000,Math.max(0,Number(p.headerBoxWidth)))+'px':undefined,maxWidth:'100%',
   boxShadow:shadow(p.headerShadow),whiteSpace:p.headerWrapText===false?'nowrap':undefined,
   border:border(p.headerBorderColor),textAlign:align(p.headerAlignment),
    fontSize:n(p.headerTextSize,18,8,96),
   fontWeight:p.headerBold===false?400:700,color:p.headerTextColor||"#fff"}}><span data-md-bind={p.builderPreview?"label":undefined} data-md-bind-titles={p.builderPreview?"Cart title":undefined}>{displayFormula("label",p.label,"Smart Cart")}</span></header>
  <div data-md-bind={p.builderPreview?"cartSupportingSource":undefined} data-md-bind-titles={p.builderPreview?"Item count or supporting text":undefined} className="smart-cart-supporting" data-design-area={p.builderPreview?"Header Supporting":undefined} style={{
   height:n(p.supportingBoxHeight,36,18),minHeight:n(p.supportingBoxHeight,36,18),
   width:p.supportingBoxWidth!==undefined&&p.supportingBoxWidth!==null&&p.supportingBoxWidth!==''
    ?Math.min(10000,Math.max(0,Number(p.supportingBoxWidth)))+'px':undefined,maxWidth:'100%',
   borderRadius:n(p.supportingRadius,0,0,600),boxShadow:shadow(p.supportingShadow),
   whiteSpace:p.supportingWrapText===false?'nowrap':p.supportingWrapText===true?'pre-line':undefined,
   ...fillStyle(p.supportingBackgroundColor??undefined),
   fontSize:n(p.supportingTextSize,13,8,96),
   border:border(p.supportingBorderColor),textAlign:align(p.supportingAlignment),
   fontWeight:p.supportingBold===true?700:400,color:p.supportingTextColor||"#586a81"}}>
   {supportingText}
  </div>
  <div data-design-area={p.builderPreview?"Table":undefined} className={"smart-cart-table"+(sidePaddingSet?" has-side-padding":"")} style={{
   ...fillStyle(p.tableBackgroundColor||"#fff"),border:border(p.tableBorderColor),
   borderRadius:n(p.tableRadius,8),boxShadow:shadow(p.tableShadow),'--smart-cart-columns':columns,
   ...(sidePaddingSet?{'--smart-cart-side-padding':n(p.tableSidePadding,6,0,80)+'px'}:{}),
   ...(p.tableWidth!==undefined&&p.tableWidth!==null&&p.tableWidth!==""
     ?{width:n(p.tableWidth,0,0,10000)+"px",maxWidth:"100%",alignSelf:"flex-start"}:{}),
   ...(p.tableHeight!==undefined&&p.tableHeight!==null&&p.tableHeight!==""
     ?{height:n(p.tableHeight,0,0,10000)+"px",flex:"0 0 auto"}:{})
   }}>
   {visible.length===0?<p className="smart-cart-no-columns">No columns selected</p>:<>
    <div className="smart-cart-columns" aria-label="Cart columns">
     {visible.map(index=>{
      const heading='cartColumn'+(index+1)+'Header';
      // Empty carts still have a visible column header. It is the exact
      // anchor for the corresponding row-value formula until rows exist.
      const pending=rows.length===0
        ?index===0?' imageSource textSource rowSupportingSource':' column'+(index+1)+'Source'
        :'';
      const titles=[
       'Product heading|Product image|Product name|Product supporting text',
       'Unit price heading|Unit price value','Quantity heading|Quantity value',
       'Total column heading|Row total value','Discount column heading|Discount value'
      ];
      return <span data-md-cart-column={p.builderPreview?index+1:undefined}
       data-md-bind={p.builderPreview?heading+pending:undefined}
       data-md-bind-titles={p.builderPreview?titles[index]:undefined}
       key={index} style={columnStyle(index,true)}>{columnHeadings[index]}</span>;
     })}
    </div>
    <div ref={rowsRef} className="smart-cart-rows" role="region" tabIndex={0} aria-label="Cart item rows">
     {rows.length===0&&!demo&&!p.builderPreview&&<SmartEmptyState className="smart-cart-empty" icon="bag"
      title={String(displayFormula('emptyText',p.emptyText,'No items yet')||'No items yet')}
      subtitle={String(displayFormula('emptySubtitle',p.emptySubtitle,'Tap a product to add it to the sale.')??'')}/>}
     {hiddenLines>0&&<div className="smart-cart-cut" role="status">{"Showing "+rows.length+" of "+grouped.length+" lines"}</div>}
     {rows.map((record,i)=>{
      const name=demo?"Sample item "+(i+1):(p.textSource?fieldExpression('textSource',p.textSource,record):"Product "+(i+1));
      const src=p.imageSource?(typeof resolveImage==='function'?resolveImage(record):fieldExpression('imageSource',p.imageSource,record)):"";
      const rowSupporting=!demo&&p.rowSupportingSource
       ?fieldExpression('rowSupportingSource',p.rowSupportingSource,record):"";
      const itemId=record?.Id??record?.id??null;
      // Target an actual persisted line; never pass a synthetic merged ID to a Flow.
      const actionRecord=record.__cartSourceRows?.[0]??record;
      const payload={record:actionRecord,recordId:actionRecord?.Id??actionRecord?.id??null,
       groupedRecord:record,groupedQuantity:record.Quantity};
      const rowKey=rowKeys[i];
      const selected=selectedKey===rowKey;
      const selectRow=()=>setSelectedKey(rowKey);
      return <div key={rowKey} data-row-key={rowKey} className={"smart-cart-row-wrap"+(selected?" is-selected":"")}
       style={{boxShadow:shadow(p.rowShadow),
        ...(p.rowWidth!==undefined&&p.rowWidth!==null&&p.rowWidth!==""
         ?{width:n(p.rowWidth,0,0,10000)+"px",maxWidth:"100%"}:{}),
        // Selected Row Border is retired: a selected row keeps its normal border.
        ...(selected?fillStyle(p.selectedRowColor??"#f2f7ff")
          :p.rowBackgroundColor?fillStyle(p.rowBackgroundColor):{})
       }} data-design-area={p.builderPreview?"Row":undefined}>
       <div className="smart-cart-row" role="button" tabIndex={0}
        aria-selected={selected} aria-expanded={selected}
        aria-label={"Select cart row "+String(name||i+1)}
        onClick={event=>{if(event.target.closest("button"))return;selectRow();}}
        onKeyDown={event=>{
         if(event.target!==event.currentTarget)return;
         if(event.key==="Enter"||event.key===" "){event.preventDefault();selectRow();}
        }} style={{
        minHeight:rowHeight,border:border(p.rowBorderColor),
        borderRadius:n(p.rowRadius,4),color:p.rowLabelColor||"#263b56",
         fontSize:n(p.rowTextSize,13,8,96),
         fontWeight:p.rowBold===true?700:undefined,
         whiteSpace:p.rowWrapText===false?"nowrap":undefined,
         textAlign:p.rowAlignment?align(p.rowAlignment):undefined}}>
       {visible.map(index=>{
        if(index===0)return <div key={index} className={"smart-cart-product "+(p.imagePlacement==="right"?"image-right":"image-left")} style={columnStyle(index,false)}>
         <span data-md-bind={p.builderPreview?"imageSource":undefined} data-md-bind-titles={p.builderPreview?"Product image":undefined} className="smart-cart-image-binding" data-design-area={p.builderPreview?"Image":undefined} style={smartPartOffsetStyle(p,"image")}><Picture src={src} alt={String(name||"Product")} loadAsset={p.loadAsset}
          style={{width:p.imageWidth!==undefined&&p.imageWidth!==null&&p.imageWidth!==''
           ?n(p.imageWidth,44,0,1200):n(p.imageHeight,44,16),height:n(p.imageHeight,44,16),
           border:border(p.imageBorderColor),borderRadius:n(p.imageRadius,4,0,600),
           boxShadow:shadow(p.imageShadow),
           ...fillStyle(p.imageBackgroundColor||undefined),
           objectFit:p.imageFill==="fit"?"contain":p.imageFill==="stretch"?"fill":"cover",
           flex:"0 0 auto",overflow:"hidden"}}/></span>
         <div className="smart-cart-product-text">
          {canClick&&!demo&&itemId!==null?
           <button data-md-bind={p.builderPreview?"textSource":undefined} data-md-bind-titles={p.builderPreview?"Product name":undefined} type="button" className="smart-cart-product-name smart-cart-product-click"
            aria-label={"Select "+String(name||"Product")} onClick={()=>fire?.("click",payload)}>{name||"Product"}</button>:
           <span data-md-bind={p.builderPreview?"textSource":undefined} data-md-bind-titles={p.builderPreview?"Product name":undefined} className="smart-cart-product-name">{name||"Product"}</span>}
          {rowSupporting!==null&&rowSupporting!==undefined&&rowSupporting!==""&&
           <span data-md-bind={p.builderPreview?"rowSupportingSource":undefined} data-md-bind-titles={p.builderPreview?"Product supporting text":undefined} className="smart-cart-row-supporting" style={{
            ...fillStyle(p.rowSupportingBackgroundColor??undefined),
            border:p.rowSupportingBorderColor?"1px solid "+p.rowSupportingBorderColor:undefined,
            borderRadius:n(p.rowSupportingRadius,0,0,128),
            minHeight:p.rowSupportingHeight===undefined?undefined:n(p.rowSupportingHeight,0,0,600),
            boxShadow:p.rowSupportingShadow?shadow(p.rowSupportingShadow):undefined,
            color:p.rowSupportingTextColor||undefined,
            fontSize:n(p.rowSupportingTextSize,11,8,96),
            fontWeight:p.rowSupportingBold===true?700:400,
            textAlign:align(p.rowSupportingAlignment),
            whiteSpace:p.rowSupportingWrapText===false?"nowrap":"pre-line",
            overflowWrap:"anywhere"
           }}>{rowSupporting}</span>}
         </div>
        </div>;
        if(index===2)return <div data-md-bind={p.builderPreview?"column3Source":undefined} data-md-bind-titles={p.builderPreview?"Quantity value":undefined} key={index} className="smart-cart-cell-qty" style={{...columnStyle(index,false),justifyContent:p.cartColumn3Alignment?({left:'flex-start',center:'center',right:'flex-end'}[p.cartColumn3Alignment]):undefined}}>
         {renderQuantity(record,name,payload)}</div>;
        const value=demo||!sources[index]?"—":fieldExpression('column'+(index+1)+'Source',sources[index],record);
        return <span data-md-bind={p.builderPreview?("column"+(index+1)+"Source"):undefined} key={index} className="smart-cart-cell" style={columnStyle(index,false)} aria-label={value==="—"?headings[index]+" not bound":undefined}>
         {display(value)}</span>;
       })}
       </div>
       {selected&&(expandedActions.length>0||qtyInSelected)&&<div className="smart-cart-expanded-actions" role="group"
         aria-label={"Actions for "+String(name||"selected item")}>
         {qtyInSelected&&<div className="smart-cart-expanded-qty">{renderQuantity(record,name,payload,true)}</div>}
         {expandedActions.map(action=>{
          const raw=p[action.key+"Label"];
          const label=typeof raw==="string"&&raw.trim()
           ?fieldExpression(action.key+"Label",raw,record)
           :action.label;
          const iconOnly=action.icon&&action.display==="icon";
          return <button data-md-bind={p.builderPreview?(action.key+"Label"):undefined} data-md-bind-titles={p.builderPreview?("Custom Button "+action.key.slice(-1)+" text"):undefined} type="button" key={action.key}
           data-design-area={p.builderPreview?ACTION_AREA[action.key]:undefined}
           title={iconOnly?String(label||action.label):undefined}
           className={"smart-cart-custom-action"+(action.icon?" has-icon":"")}
           style={{...smartCustomButtonAppearance(p,action.key),
            ...smartPartOrderStyle(p[action.key+"Placement"],"left"),
            ...smartPartOffsetStyle(p,action.key),
            ...(action.key===firstRightAction&&!qtyInSelected?{marginLeft:"auto"}:{})}}
           disabled={demo||!actions[action.key]||itemId===null}
           aria-label={String(label||action.label)}
           onClick={()=>fire?.(action.key,{...payload,selectedRowIndex:i})}>
           {action.icon&&<span className="smart-cart-action-icon" aria-hidden="true" style={smartIconPaint(action.icon,"currentColor")}/>}
           {!iconOnly&&<span>{label||action.label}</span>}
          </button>;
         })}
       </div>}
      </div>;
     })}
    </div>
   </>}
  </div>
  {/* A cart used as a list (sales, purchase history, held sales) hides its totals. */}
  {p.summaryVisible!==false&&<section data-design-area={p.builderPreview?"Summary":undefined} className="smart-cart-summary" aria-label="Cart summary" style={{...smartPartOffsetStyle(p,"summary"),
   ...fillStyle(p.summaryBackgroundColor||"#f7f9fc"),
   border:border(p.summaryBorderColor),borderRadius:n(p.summaryRadius,8),
   boxShadow:shadow(p.summaryShadow),minHeight:n(p.summaryHeight,148,40),
   width:p.summaryWidth?n(p.summaryWidth,600,1,10000):"100%",maxWidth:"100%",
   // The cart's Padding is also the totals box's left/right inset, so labels
   // and amounts line up with the item columns above.
   paddingLeft:n(p.tableSidePadding,6,0,80),paddingRight:n(p.tableSidePadding,6,0,80)}}>
   {["Subtotal","Discount","Tax"].map(label=><div key={label} className="smart-cart-summary-line"
    style={{fontSize:n(p.summaryTextSize,14,8,96),
     textAlign:p.summaryAlignment?align(p.summaryAlignment):undefined,
     justifyContent:summaryJustify(p.summaryAlignment),
     fontWeight:p.summaryTextWeight===true?700:400,color:p.summaryTextColor||"#52657d",
     whiteSpace:p.summaryWrapText===false?"nowrap":undefined}}>
    <span data-md-bind={p.builderPreview?(label.toLowerCase()+"Label"):undefined} data-md-bind-titles={p.builderPreview?(label+" summary heading"):undefined}>{summaryLabels[label]}</span><span data-md-bind={p.builderPreview?(label.toLowerCase()+"Value"):undefined} data-md-bind-titles={p.builderPreview?(label+" amount"):undefined} aria-label={summaryAmounts[label]===null?summaryLabels[label]+" not bound":undefined}>{summaryAmounts[label]??"—"}</span></div>)}
   <div data-design-area={p.builderPreview?"Footer":undefined} className="smart-cart-summary-line smart-cart-total" style={{...smartPartOffsetStyle(p,"footer"),
    fontSize:n(p.footerTextSize,p.summary2TextSize===undefined?18:n(p.summary2TextSize,18,8,96),8,96),
    fontWeight:typeof p.footerBold==="boolean"?(p.footerBold?700:400):
      p.summary2TextWeight===false?400:700,
    textAlign:p.footerAlignment?align(p.footerAlignment):
      p.summary2Alignment?align(p.summary2Alignment):undefined,
    justifyContent:summaryJustify(p.footerAlignment||p.summary2Alignment),
    color:p.footerTextColor||p.summary2TextColor||"#1c3558",
    ...fillStyle(p.footerBackgroundColor||undefined),
    borderTopColor:p.footerBorderColor||undefined,
    whiteSpace:p.footerWrapText===false?"nowrap":undefined,
    borderRadius:p.footerRadius!==undefined?n(p.footerRadius,0,0,600):undefined,
    boxShadow:shadow(p.footerShadow),
    ...(p.footerWidth!==undefined&&p.footerWidth!==null&&p.footerWidth!==""
     ?{width:n(p.footerWidth,0,0,10000)+"px",maxWidth:"100%"}:{}),
    ...(p.footerHeight!==undefined&&p.footerHeight!==null&&p.footerHeight!==""
     ?{minHeight:n(p.footerHeight,0,0,10000)+"px"}:{})
   }}>
    <span data-md-bind={p.builderPreview?"totalLabel":undefined} data-md-bind-titles={p.builderPreview?"Total summary heading":undefined}>{summaryLabels.Total}</span><span data-md-bind={p.builderPreview?"totalValue":undefined} data-md-bind-titles={p.builderPreview?"Total amount":undefined} aria-label={summaryAmounts.Total===null?summaryLabels.Total+" not bound":undefined}>{summaryAmounts.Total??"—"}</span>
   </div>
  </section>}
 </section>;
}
