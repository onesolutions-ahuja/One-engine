// One place that decides the final value of a Smart property.
// The Page Builder saves these values (Save and Publish) and the runtime reads the same functions,
// so the saved file and what the builder draws cannot differ.
import manifest from './savedPropertyManifest.mjs';

const number=(v,f,min=0,max=2000)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Number(v))):f;
/** True when a value was typed (not missing, not blank). */
export const isTyped=value=>value!==undefined&&value!==null&&value!=='';
export const SMART_BLUE='#007aff';
export const gridCardFootprint={smart_card_grid:[600,350],smart_id_card:[720,420],smart_profile_grid:[600,350]};
export const GRID_KINDS=['smart_card_grid','smart_id_card','smart_profile_grid'];
const CARD_KINDS=[...GRID_KINDS,'smart_image'];

/** Width of one card in a grid: Card width when typed, otherwise what Columns/Gap leave of the footprint. */
export function gridCardWidth(p,kind){
  const columns=Math.max(1,Math.floor(number(p.cardsPerRow,3,1,12)));
  const gap=number(p.gap,12,0,160);
  const minimum=number(p.cardMinWidth??p.cardWidth,180,96,1200);
  if(isTyped(p.cardBodyWidth))return number(p.cardBodyWidth,180,96,1200);
  return Math.max(minimum,Math.floor((gridCardFootprint[kind][0]-8-(columns-1)*gap)/columns));
}
/** Height of one card in a grid (same rule as the width). */
export function gridCardHeight(p,kind){
  const rows=Math.max(1,Math.floor(number(p.cardsPerColumn,3,1,40)));
  const gap=number(p.gap,12,0,160);
  const minimum=number(p.cardMinHeight,rows===1?24:96,24,1200);
  if(isTyped(p.cardBodyHeight))return number(p.cardBodyHeight,96,24,1200);
  return Math.max(minimum,Math.floor((gridCardFootprint[kind][1]-8-(rows-1)*gap)/rows));
}

/** Values the runtime has always used when a property is missing (verified in the Smart code).
 * Only where the code uses the value unconditionally, so saving it changes nothing on screen. */
const CARD_PART={badgeAlignment:'image-top-right',badgeBodyColor:SMART_BLUE,shadow:'none'};
export const SMART_CONSTANTS={
  smart_card_grid:{...CARD_PART,imageIconColor:'#FFFFFF',customButton1Visible:true,customButton2Visible:true},
  smart_id_card:{...CARD_PART,imageIconColor:'#FFFFFF'},
  smart_profile_grid:{...CARD_PART},
  smart_image:{...CARD_PART},
  smart_cart:{currencyCode:'GBP',emptyText:'No items yet',emptySubtitle:'Tap a product to add it to the sale.',
    selectedRowColor:'#f2f7ff',rowLabelColor:'#263b56',summaryBackgroundColor:'#f7f9fc',summaryTextColor:'#52657d',
    summary2TextColor:'#1c3558',tableBackgroundColor:'#fff',customButton1Visible:true,customButton2Visible:true,
    qtyIncreaseVisible:true,qtyDecreaseVisible:true,customButton1Label:'Custom Button 1',customButton2Label:'Custom Button 2'},
  smart_table:{emptyText:'No records found',emptySubtitle:'Try changing the filters or add a new record.'},
  smart_ticket_board:{emptyText:'No open tickets'},
  smart_tabs:{tabColor:'#fff',selectedTabColor:SMART_BLUE,shadow:'none'},
  smart_numpad:{numpadKeyBorderColor:'#cbd5e1',numpadKeyTextColor:'#0f172a'},
  smart_keyboard:{numpadKeyTextColor:'#000',customButton1Fill:'#abb0ba',customButton3Fill:SMART_BLUE,customButton3TextColor:'#fff'},
  smart_search:{searchMinChars:3}
};

/** Values worked out from other properties, the position or the layout. `ctx` is
 * {p, kind, position, layout}; p already holds the typed values and the catalog defaults.
 * Returning undefined means "nothing to work out": the value stays unset. */
const placementOf=({p,kind})=>isTyped(p.imagePlacement)?p.imagePlacement:kind==='smart_id_card'?'left':'top';
const headerAlignmentOf=({p})=>isTyped(p.headerAlignment)?p.headerAlignment:isTyped(p.labelAlignment)?p.labelAlignment:'left';
const buttonFillOf=({p})=>isTyped(p.cardButtonFill)?p.cardButtonFill:isTyped(p.accentColor)?p.accentColor:SMART_BLUE;
export const SMART_DERIVED={
  width:({position})=>Number.isFinite(position?.width)?Math.round(position.width):undefined,
  height:({position})=>Number.isFinite(position?.height)?Math.round(position.height):undefined,
  imagePlacement:ctx=>CARD_KINDS.includes(ctx.kind)?placementOf(ctx):undefined,
  // Image width: typed value as it is. Image on top/bottom spans the card, so it is the card width.
  // Left/right with nothing typed has no fixed number in the builder (it splits the card): left unset.
  imageWidth:ctx=>{
    if(!CARD_KINDS.includes(ctx.kind))return undefined;
    if(isTyped(ctx.p.imageWidth))return number(ctx.p.imageWidth,0,0,1200);
    if(['left','right'].includes(placementOf(ctx)))return undefined;
    if(ctx.kind==='smart_image')return Number.isFinite(ctx.position?.width)?Math.round(ctx.position.width):undefined;
    return gridCardWidth(ctx.p,ctx.kind);
  },
  headerAlignment:ctx=>GRID_KINDS.includes(ctx.kind)?headerAlignmentOf(ctx):undefined,
  supportingAlignment:ctx=>GRID_KINDS.includes(ctx.kind)?(isTyped(ctx.p.supportingAlignment)?ctx.p.supportingAlignment:headerAlignmentOf(ctx)):undefined,
  labelAlignment:ctx=>ctx.kind==='smart_image'?(isTyped(ctx.p.labelAlignment)?ctx.p.labelAlignment:isTyped(ctx.p.headerAlignment)?ctx.p.headerAlignment:'left'):undefined,
  headerWrapText:ctx=>CARD_KINDS.includes(ctx.kind)?(typeof ctx.p.headerWrapText==='boolean'?ctx.p.headerWrapText:typeof ctx.p.wrapText==='boolean'?ctx.p.wrapText:undefined):undefined,
  cardButtonFill:ctx=>CARD_KINDS.includes(ctx.kind)?buttonFillOf(ctx):undefined,
  cardButtonBorderColor:ctx=>CARD_KINDS.includes(ctx.kind)?(isTyped(ctx.p.cardButtonBorderColor)?ctx.p.cardButtonBorderColor:buttonFillOf(ctx)):undefined,
  cardButtonShape:ctx=>CARD_KINDS.includes(ctx.kind)?(isTyped(ctx.p.cardButtonShape)?ctx.p.cardButtonShape:'shape:round-rectangle'):undefined,
  cardButtonRadius:ctx=>CARD_KINDS.includes(ctx.kind)?(isTyped(ctx.p.cardButtonRadius)?number(ctx.p.cardButtonRadius,8,0,200)
    :ctx.p.cardButtonShape==='shape:rectangle'?0:8):undefined,
  imageBackgroundColor:ctx=>ctx.kind==='smart_image'?(isTyped(ctx.p.imageBackgroundColor)?ctx.p.imageBackgroundColor
    :isTyped(ctx.p.backgroundColor)?ctx.p.backgroundColor:'transparent'):undefined,
  imageBorderColor:ctx=>ctx.kind==='smart_image'?(isTyped(ctx.p.imageBorderColor)?ctx.p.imageBorderColor:isTyped(ctx.p.borderColor)?ctx.p.borderColor:undefined):undefined,
  selectedDate:ctx=>ctx.kind==='smart_calendar'?(isTyped(ctx.p.selectedDate)?ctx.p.selectedDate:isTyped(ctx.p.defaultValue)?ctx.p.defaultValue:undefined):undefined
};

/** What the manifest says about every property of a component: key -> how it gets its value
 * ('catalog' | 'constant' | 'derived' | 'unset'). */
export const smartPropertyPlan=kind=>manifest[kind]??{};

/** Drop what is not typed, so the runtime draws exactly what it drew before values were saved:
 * every value the resolver wrote itself is listed in derivedProperties (key -> value) and is
 * ignored while it still has that value. A value changed in the builder no longer matches, so it counts. */
export function smartRenderProperties(p){
  const derived=p?.derivedProperties;
  if(!derived||typeof derived!=='object')return p;
  const next={...p};
  delete next.derivedProperties;
  for(const key of Object.keys(derived)){
    if(Object.prototype.hasOwnProperty.call(next,key)&&JSON.stringify(next[key])===JSON.stringify(derived[key]))delete next[key];
  }
  return next;
}

/** The typed values of a saved component: the saved value stays unless the resolver worked it out. */
export function typedProperties(properties){
  const derived=properties?.derivedProperties;
  const next={};
  for(const [key,value] of Object.entries(properties??{})){
    if(key==='derivedProperties')continue;
    if(derived&&Object.prototype.hasOwnProperty.call(derived,key)&&JSON.stringify(derived[key])===JSON.stringify(value))continue;
    next[key]=value;
  }
  return next;
}

/** All final values of one component. `base` = typed values + catalog defaults.
 * values has every property of the manifest as a plain value. `written` lists what the resolver
 * wrote because nothing was typed and no constant exists (worked out or blank): saved as derivedProperties. */
export function resolveSmartValues(kind,base,position,layout){
  const plan=smartPropertyPlan(kind);
  const values={...base};
  const written={};
  const ctx={p:base,kind,position,layout};
  const constants=SMART_CONSTANTS[kind]??{};
  for(const key of Object.keys(plan)){
    const rule=SMART_DERIVED[key];
    // The 100% or auto the catalog gives width/height is not a typed size: the layout's position is.
    const blank=!isTyped(base[key])||((key==='width'||key==='height')&&['100%','auto'].includes(base[key]));
    const worked=rule&&blank?rule(ctx):undefined;
    if(worked!==undefined){values[key]=worked;written[key]=worked;continue;}
    if(base[key]!==undefined&&base[key]!==null)continue;
    if(Object.prototype.hasOwnProperty.call(constants,key)){values[key]=constants[key];continue;}
    values[key]='';
    written[key]=values[key];
  }
  return {values,written};
}
