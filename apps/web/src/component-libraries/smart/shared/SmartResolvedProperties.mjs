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

const TEXT_COLOR='#1d1d1f';
const isGrid=kind=>GRID_KINDS.includes(kind);
const pos=ctx=>{
  const width=Number(ctx.position?.width),height=Number(ctx.position?.height);
  return {width:Number.isFinite(width)?Math.round(width):0,height:Number.isFinite(height)?Math.round(height):0};
};
const cardWidthOf=ctx=>isGrid(ctx.kind)?gridCardWidth(ctx.p,ctx.kind):pos(ctx).width;
const cardHeightOf=ctx=>isGrid(ctx.kind)?gridCardHeight(ctx.p,ctx.kind):pos(ctx).height;
const first=(...values)=>values.find(isTyped);
const defaultPlacement=ctx=>ctx.kind==='smart_id_card'||ctx.kind==='smart_cart'?'left':'top';
const placementOf=ctx=>isTyped(ctx.p.imagePlacement)?ctx.p.imagePlacement:defaultPlacement(ctx);
const headerAlignmentOf=ctx=>first(ctx.p.labelAlignment)??'left';
const buttonFillOf=ctx=>first(ctx.p.accentColor)??SMART_BLUE;

/** Keys whose final value follows the layout position (they are worked out again on every Save
 * while the saved value is still what the old position gave). */
export const POSITION_KEYS=new Set(['width','height','imageWidth']);

/** Rules for values that follow other properties, the position or the layout. */
const RULES={
  width:ctx=>pos(ctx).width,
  height:ctx=>pos(ctx).height,
  // Image on top/bottom spans the card: its width is the card width. Left/right: the builder splits the
  // card 50/50 (ID card 34%) when no width is typed, so the default is that share in px.
  imageWidth:ctx=>{
    if(ctx.kind==='smart_cart')return 22;
    const side=['left','right'].includes(placementOf(ctx));
    const width=ctx.kind==='smart_image'?pos(ctx).width:cardWidthOf(ctx);
    return side?Math.round(width*(ctx.kind==='smart_id_card'?0.34:0.5)):width;
  },
  imagePlacement:defaultPlacement,
  headerAlignment:headerAlignmentOf,
  supportingAlignment:ctx=>first(ctx.p.headerAlignment,ctx.p.labelAlignment)??'left',
  labelAlignment:ctx=>first(ctx.p.headerAlignment)??
    (['smart_tabs','smart_navigation','smart_button','smart_toggle'].includes(ctx.kind)?'center':'left'),
  headerWrapText:ctx=>typeof ctx.p.wrapText==='boolean'?ctx.p.wrapText:false,
  headerTextColor:ctx=>first(ctx.kind==='smart_image'?ctx.p.labelColor:ctx.p.defaultValueColor,
    ctx.kind==='smart_image'?ctx.p.defaultValueColor:ctx.p.labelColor)??TEXT_COLOR,
  labelColor:ctx=>first(ctx.p.defaultValueColor)??TEXT_COLOR,
  textSource:ctx=>first(ctx.p.title,ctx.p.label)??'',
  selectedDate:ctx=>first(ctx.p.defaultValue)??'',
  cardButtonFill:buttonFillOf,
  cardButtonBorderColor:ctx=>first(ctx.p.cardButtonFill,ctx.p.accentColor)??SMART_BLUE,
  cardButtonShape:()=>'shape:round-rectangle',
  cardButtonRadius:ctx=>ctx.p.cardButtonShape==='shape:rectangle'?0:8,
  cardButtonTextColor:()=>'#ffffff',
  imageBackgroundColor:ctx=>ctx.kind==='smart_image'?first(ctx.p.backgroundColor)??'transparent':'transparent',
  imageBorderColor:ctx=>ctx.kind==='smart_image'?first(ctx.p.borderColor)??'transparent':'transparent',
  // The size the grid gives a card when Card width/height is not typed (never read from the key itself).
  cardBodyWidth:ctx=>isGrid(ctx.kind)?gridCardWidth({...ctx.p,cardBodyWidth:undefined},ctx.kind):pos(ctx).width,
  cardBodyHeight:ctx=>isGrid(ctx.kind)?gridCardHeight({...ctx.p,cardBodyHeight:undefined},ctx.kind):pos(ctx).height,
  focusedCardWidth:cardWidthOf,
  focusedCardHeight:cardHeightOf,
  focusedTextSize:ctx=>number(ctx.p.textSize,16,8),
  focusedTextColor:ctx=>first(ctx.p.headerTextColor,ctx.p.labelColor)??TEXT_COLOR,
  backgroundColor:ctx=>isGrid(ctx.kind)?'#ffffff':'transparent',
  borderColor:ctx=>isGrid(ctx.kind)?'#e2e8f0':'transparent',
  badgeRadius:()=>999,
  badgeTextColor:()=>'#ffffff',
  badgeTextAlignment:()=>'center',
  cardPadding:()=>10,
  imageIconSize:()=>48,
  imageIconColor:()=>'#FFFFFF',
  cardMinWidth:()=>180,
  cardWidth:()=>180,
  displayMode:()=>'edit',
  imageSourceMode:()=>'url',
  selectedTextColor:()=>'#ffffff',
  headerTextSize:()=>16,
  supportingTextSize:()=>14,
  footerTextSize:()=>16,
  rowTextSize:()=>13,
  rowSupportingTextSize:()=>12,
  idCardLabelSize:()=>14,
  iconFillColor:()=>'#000000'
};
/** What a component draws for a property that is not set, where it differs from the general rules below
 * (read from the component's renderer). */
const KIND_DEFAULTS={
  smart_cart:{headerBodyColor:'#255d9d',headerTextColor:'#ffffff',headerTextSize:18,supportingTextColor:'#586a81',
    supportingTextSize:13,backgroundColor:'#ffffff',supportingBackgroundColor:'transparent',headerRadius:12},
  smart_numpad:{headerBodyColor:'#ffffff',headerBorderColor:'#cbd5e1',headerTextColor:'#0f172a',headerTextSize:26},
  smart_textbox:{labelColor:'#334155',supportingTextSize:14}
};
const BOX_PARTS=/^(header|supporting|footer|summary2?|row|rowSupporting|table|plot|grid)(Box)?(Width|Height)$/;

/** The value the builder draws when `key` is not set, as a plain value. */
export function smartDefault(kind,key,ctx){
  const constants=SMART_CONSTANTS[kind];
  if(constants&&Object.prototype.hasOwnProperty.call(constants,key))return constants[key];
  const own=KIND_DEFAULTS[kind];
  if(own&&Object.prototype.hasOwnProperty.call(own,key))return own[key];
  const rule=RULES[key];
  if(rule)return rule(ctx);
  const control=(manifest[kind]??{})[key]?.[1];
  const name=key.replace(/\d+/g,'#');
  if(control==='data')return '';
  if(control==='shadow'||/Shadow$/.test(name))return 'none';
  if(control==='boolean'||/(Bold|WrapText|Visible)$/.test(name))return /Visible$/.test(name);
  if(control==='align'||/Alignment$/.test(name))return /^customButton|^qty|^cartColumn|^field/.test(name)?'center':'left';
  if(control==='color'||/Color$/.test(name)||/(Fill|Background)$/.test(name)){
    if(/Border/.test(name))return 'transparent';
    if(/(Fill|Background|BodyColor|CellFill|HeaderFill|selected)/i.test(name)&&!/Text/.test(name))
      return /^customButton\d?Fill$|^qty\w+Fill$/.test(name)?SMART_BLUE:'transparent';
    if(/^(customButton|qty)/.test(name))return '#ffffff';
    return TEXT_COLOR;
  }
  if(control==='choice')return 'none';
  if(control==='position'||control==='number'){
    if(/Radius$/.test(name))return /^(customButton|qty)/.test(name)?8:0;
    if(/TextSize$|Size$/.test(name))return 16;
    if(BOX_PARTS.test(name)||/^(table|row|summary)(Width|Height)$/.test(name)){
      return /Width$/.test(name)?(isGrid(kind)?cardWidthOf(ctx):pos(ctx).width):0;
    }
    return 0;
  }
  return '';
}

/** What the plan says about a key: ['catalog'|'open', control kind]. */
export const smartPropertyPlan=kind=>manifest[kind]??{};

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/** A saved card size that is only what the grid gave for some number of columns/rows is a default,
 * not a typed size: it follows Cards per row/column again (as it did before values were saved). */
function followsGrid(kind,key,value,ctx){
  if(!isGrid(kind)||!['cardBodyWidth','cardBodyHeight','focusedCardWidth','focusedCardHeight'].includes(key))return false;
  const width=/Width$/.test(key);
  for(let n=1;n<=12;n++){
    const p={...ctx.p,cardBodyWidth:undefined,cardBodyHeight:undefined,cardsPerRow:n,cardsPerColumn:n};
    if(same(value,width?gridCardWidth(p,kind):gridCardHeight(p,kind)))return true;
  }
  return false;
}
const isDefault=(kind,key,value,ctx)=>same(value,smartDefault(kind,key,ctx))||followsGrid(kind,key,value,ctx);
const contextOf=(p,kind,position)=>({p,kind,position:position??{width:p.width,height:p.height}});

/** What the builder draws: a value equal to the default of an open property is "not set" (it draws the
 * same either way), so it is dropped before drawing. Everything typed is drawn as typed. */
export function smartRenderProperties(p){
  const kind=p?.kind;
  const plan=manifest[kind];
  if(!plan)return p;
  const ctx=contextOf(p,kind);
  let next=p;
  for(const [key,[cls]] of Object.entries(plan)){
    if(!Object.prototype.hasOwnProperty.call(p,key)||(cls!=='open'&&key!=='imageWidth')||key==='width'||key==='height')continue;
    if(isDefault(kind,key,p[key],ctx)){
      if(next===p)next={...p};
      delete next[key];
    }
  }
  return next;
}

/** All final values of one component: `base` = typed values plus catalog defaults. Every save works
 * the values out again: typed values stay; a value that is only the old default follows the position. */
export function resolveSmartValues(kind,base,position,layout){
  const plan=smartPropertyPlan(kind);
  const values={...base};
  const ctx={p:base,kind,position,layout};
  const stored=contextOf(base,kind);
  void layout;
  for(const key of Object.keys(plan)){
    const current=base[key];
    if(key==='width'||key==='height'){
      if(position||!isTyped(current))values[key]=smartDefault(kind,key,ctx);
      continue;
    }
    if(isTyped(current)){
      const old=POSITION_KEYS.has(key)&&smartDefault(kind,key,stored);
      const staleVertical=key==='imageWidth'&&!['left','right'].includes(placementOf(ctx));
      if(!(staleVertical||(old!==false&&same(current,old))||followsGrid(kind,key,current,stored)))continue;
    }
    values[key]=smartDefault(kind,key,ctx);
  }
  return {values};
}
