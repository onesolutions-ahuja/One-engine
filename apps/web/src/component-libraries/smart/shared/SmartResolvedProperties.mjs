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

/** Text colour a part inherits when nothing sets one: the workspace theme's text colour
 * (appleTheme.css --md-text, applied by `body{color:var(--text)}`; the light theme value). */
const INHERITED='#1d1d1f';
/** Browser defaults of a native <button> where the Smart CSS sets nothing: text colour `buttontext`,
 * fill `buttonface`, font 13.3333px. */
const BUTTON_TEXT='#000000';
const BUTTON_FILL='#efefef';
const BUTTON_FONT=13.3333;
const SOFT_FILL='rgba(118, 118, 128, 0.12)';
const round1=value=>Math.round(value*10)/10;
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
/** A Smart Button whose Shape is a library icon (not a plain shape). */
const hasButtonIcon=p=>isTyped(p.shapeId)&&!String(p.shapeId).startsWith('shape:');
const textSizeOf=(ctx,fallback)=>number(ctx.p.textSize,fallback,8,96);

/** Colour that is readable on a fill (the same rule the card button, badge and tabs use). */
const hexRgb=c=>{const m=/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c||'').trim());if(!m)return null;
  const h=m[1].length===3?m[1].replace(/./g,x=>x+x):m[1];return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));};
const luminance=rgb=>rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;})
  .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
/** Text colour of a selected tab on `fill`: the explicit colour, else white or near-black. */
export function selectedTabText(fill,explicit){
  if(typeof explicit==='string'&&explicit)return explicit;
  const bg=hexRgb(fill);
  return bg&&luminance(bg)>0.45?'#1d1d1f':'#fff';
}
/** The authored text colour when it is readable on `fill` (contrast >= 3), else white or near-black. */
export function readableText(fill,preferred){
  const bg=hexRgb(fill);
  if(!bg)return preferred||undefined;
  const own=hexRgb(preferred);
  if(own&&contrast(bg,own)>=3)return preferred;
  return contrast(bg,[255,255,255])>=contrast(bg,[29,29,31])?'#fff':'#1d1d1f';
}

/** Keys whose final value follows the layout position (they are worked out again on every Save
 * while the saved value is still what the old position gave). */
export const POSITION_KEYS=new Set(['imageWidth']);

const HEADER_FOLLOWS_LABEL=['smart_card_grid','smart_id_card','smart_profile_grid','smart_image','smart_table'];

/** Rules for values that follow other properties, the position or the layout. */
const RULES={
  width:ctx=>pos(ctx).width,
  height:ctx=>pos(ctx).height,
  // Image on top/bottom spans the card: its width is the card width. Left/right: the builder splits the
  // card 50/50 (ID card 34%) when no width is typed, so the default is that share in px.
  imageWidth:ctx=>{
    if(ctx.kind==='smart_cart')return number(ctx.p.imageHeight,44,16);
    if(ctx.kind==='smart_navigation')return 22;
    const side=['left','right'].includes(placementOf(ctx));
    const width=ctx.kind==='smart_image'?pos(ctx).width:cardWidthOf(ctx);
    return side?Math.round(width*(ctx.kind==='smart_id_card'?0.34:0.5)):width;
  },
  imagePlacement:defaultPlacement,
  // Card Grid / ID Card / Profile Grid / Image / Table: the header takes the Label Alignment when it has none.
  headerAlignment:ctx=>HEADER_FOLLOWS_LABEL.includes(ctx.kind)?first(ctx.p.labelAlignment)??'left':'left',
  labelAlignment:ctx=>['smart_tabs','smart_navigation'].includes(ctx.kind)?'center':'left',
  headerWrapText:ctx=>typeof ctx.p.wrapText==='boolean'?ctx.p.wrapText:true,
  headerTextColor:ctx=>first(ctx.kind==='smart_image'?ctx.p.labelColor:ctx.p.defaultValueColor,
    ctx.kind==='smart_image'?ctx.p.defaultValueColor:ctx.p.labelColor)??INHERITED,
  textSource:ctx=>first(ctx.p.title,ctx.p.label)??'',
  selectedDate:ctx=>first(ctx.p.defaultValue)??'',
  cardButtonFill:ctx=>first(ctx.p.accentColor)??SMART_BLUE,
  cardButtonBorderColor:ctx=>first(ctx.p.cardButtonFill,ctx.p.accentColor)??SMART_BLUE,
  cardButtonShape:()=>'shape:round-rectangle',
  cardButtonRadius:ctx=>ctx.p.cardButtonShape==='shape:rectangle'?0:8,
  cardButtonTextColor:ctx=>readableText(first(ctx.p.cardButtonFill,ctx.p.accentColor)??SMART_BLUE,undefined)??'#fff',
  imageBackgroundColor:ctx=>ctx.kind==='smart_image'?first(ctx.p.backgroundColor)??'transparent':'transparent',
  imageBorderColor:ctx=>ctx.kind==='smart_image'?first(ctx.p.borderColor)??'none':'none',
  // The size the grid gives a card when Card width/height is not typed (never read from the key itself).
  cardBodyWidth:ctx=>isGrid(ctx.kind)?gridCardWidth({...ctx.p,cardBodyWidth:undefined},ctx.kind):pos(ctx).width,
  cardBodyHeight:ctx=>isGrid(ctx.kind)?gridCardHeight({...ctx.p,cardBodyHeight:undefined},ctx.kind):pos(ctx).height,
  focusedCardWidth:cardWidthOf,
  focusedCardHeight:cardHeightOf,
  focusedTextSize:ctx=>textSizeOf(ctx,16),
  focusedTextColor:ctx=>first(ctx.p.headerTextColor,ctx.p.labelColor)??INHERITED,
  // A focused card keeps the card's own border and shadow, and a selected one its own fill, until set.
  focusedCardBorderColor:ctx=>first(ctx.p.borderColor)??(isGrid(ctx.kind)?'#e2e8f0':'none'),
  focusedCardShadow:ctx=>first(ctx.p.shadow)??'none',
  selectedCardColor:ctx=>first(ctx.p.backgroundColor)??(isGrid(ctx.kind)?'#ffffff':'transparent'),
  focusedTextBold:ctx=>ctx.p.headerBold!==false,
  badgeRadius:()=>999,
  badgeTextColor:ctx=>readableText(first(ctx.p.badgeBodyColor)??SMART_BLUE,undefined)??'#fff',
  cardPadding:()=>10,
  imageIconSize:()=>'50%',
  imageIconColor:()=>'#FFFFFF',
  cardMinWidth:()=>180,
  cardWidth:()=>180,
  displayMode:()=>'edit',
  imageSourceMode:()=>'url',
  idCardLabelSize:ctx=>round1(textSizeOf(ctx,16)*0.875*0.85),
  // .smart-id-card-label colour.
  idCardLabelColor:()=>'#6b7280',
  headerTextSize:ctx=>textSizeOf(ctx,16)
};

/** Parts of a card (Card Grid, ID Card, Profile Grid, standalone Image): what the card code and
 * smart.css draw when the part is not set. */
const CARD_PARTS={
  backgroundColor:'#ffffff',borderColor:'#e2e8f0',
  headerBodyColor:'transparent',headerBorderColor:'none',headerRadius:0,headerShadow:'none',headerBoxWidth:'auto',
  supportingBackgroundColor:'transparent',supportingBorderColor:'none',supportingBoxWidth:'auto',supportingRadius:0,
  supportingShadow:'none',supportingWrapText:true,supportingAlignment:'left',
  // .smart-card-description: colour var(--md-secondary-text,#667085) (variable not defined anywhere), 0.85em.
  supportingTextColor:'#667085',supportingTextSize:ctx=>round1(textSizeOf(ctx,16)*0.85),
  // .smart-card-footer: space-between; .smart-card-value: 1.2em, inherited colour.
  footerAlignment:'space-between',footerBackgroundColor:'transparent',footerBorderColor:'none',footerHeight:'auto',
  footerRadius:0,footerShadow:'none',footerTextColor:INHERITED,footerTextSize:ctx=>round1(textSizeOf(ctx,16)*1.2),footerWidth:'auto',
  gridBackgroundColor:'transparent',gridBorderColor:'none',gridRadius:0,gridShadow:'none',
  imageRadius:ctx=>ctx.kind==='smart_image'?number(ctx.p.radius,12,0,600):0,imageShadow:'none',imageShape:'none',
  badgeBorderColor:'none',badgeHeight:'auto',badgeShadow:'none',badgeWidth:'auto',badgeWrapText:true,badgeTextAlignment:'left',
  cardButtonAlignment:'center',cardButtonBold:true,cardButtonHeight:'auto',cardButtonShadow:'none',cardButtonWidth:'auto',cardButtonWrapText:true,
  selectionMode:'none'
};
/** .smart-card-button / smart-ios.css: what a Card Grid custom button draws with nothing set. */
const CARD_CUSTOM_BUTTON={Fill:BUTTON_FILL,BorderColor:'transparent',Radius:10,Shape:'none',TextColor:BUTTON_TEXT,TextSize:BUTTON_FONT,
  Bold:true,WrapText:true,Width:'auto',Height:'auto',Alignment:'center'};
const CART_CUSTOM_BUTTON={Fill:'#ffffff',BorderColor:'#8badd8',Radius:6,Shape:'none',TextColor:'#245d9f',TextSize:12,
  Bold:true,WrapText:true,Width:'auto',Height:'auto',Alignment:'center'};
const TABLE_CUSTOM_BUTTON={Fill:SOFT_FILL,BorderColor:'none',Radius:999,Shape:'none',TextColor:SMART_BLUE,TextSize:12,
  Bold:true,WrapText:false,Width:'auto',Height:'auto',Alignment:'center'};
const TICKET_CUSTOM_BUTTON={Fill:index=>index===1?'#0a84ff':'#f2f2f5',BorderColor:'transparent',Radius:11,Shape:'none',
  TextColor:index=>index===1?'#ffffff':'#1c1c1e',TextSize:14,Bold:true,WrapText:false,Width:'auto',Height:'auto',Alignment:'center'};
const NUMPAD_CUSTOM_BUTTON={Fill:ctx=>first(ctx.p.numpadKeyFill)??'#f1f5f9',BorderColor:ctx=>first(ctx.p.numpadKeyBorderColor)??'#cbd5e1',
  Radius:9,Shape:'shape:rectangle',TextColor:ctx=>first(ctx.p.numpadKeyTextColor)??'#0f172a',TextSize:16,Bold:false,
  Width:'100%',Height:52,Alignment:'center'};
const KEYBOARD_CUSTOM_BUTTON={Bold:false,BorderColor:ctx=>first(ctx.p.numpadKeyBorderColor)??'none'};
const CUSTOM_BUTTONS={smart_card_grid:CARD_CUSTOM_BUTTON,smart_cart:CART_CUSTOM_BUTTON,smart_table:TABLE_CUSTOM_BUTTON,
  smart_ticket_board:TICKET_CUSTOM_BUTTON,smart_numpad:NUMPAD_CUSTOM_BUTTON,smart_keyboard:KEYBOARD_CUSTOM_BUTTON};
/** Cart quantity buttons (smart_cart CSS + smart-ios.css: round). */
const QTY_BUTTON={Alignment:'center',Bold:false,BorderColor:'#bdccdc',Fill:'#ffffff',Height:26,Radius:999,Shape:'none',
  TextColor:'#255d9d',TextSize:17,Width:24,Shadow:'none'};

/** Cart column cells and headers (smart_cart CSS). */
const cartColumn=(ctx,suffix,index)=>{
  switch(suffix){
    case 'Alignment':return index===3?'right':'left';
    case 'Bold':return false;
    case 'CellFill':case 'HeaderFill':return 'transparent';
    case 'CellTextColor':return first(ctx.p.rowLabelColor)??'#263b56';
    case 'HeaderTextColor':return '#6b7a8e';
    case 'TextSize':return number(ctx.p.rowTextSize,13,8,96);
    case 'Width':return 'auto';
    default:return undefined;
  }
};
/** Smart ID Card fields (idCardFields.mjs + smart.css .smart-id-card-field). */
const idCardField=(ctx,suffix)=>{
  switch(suffix){
    case 'Alignment':return 'left';
    case 'BackgroundColor':return 'transparent';
    case 'Bold':return false;
    case 'BorderColor':return 'none';
    case 'TextColor':return INHERITED;
    case 'TextSize':return round1(textSizeOf(ctx,16)*0.875);
    case 'WrapText':return true;
    default:return undefined;
  }
};

/** What a component draws for a property that is not set, where it differs from the general rules
 * (read from the component's renderer and CSS). A function gets the same context as a rule. */
const KIND_DEFAULTS={
  smart_card_grid:{...CARD_PARTS},
  smart_id_card:{...CARD_PARTS},
  smart_profile_grid:{...CARD_PARTS},
  smart_image:{...CARD_PARTS,backgroundColor:'transparent',borderColor:'none',
    selectedCardColor:ctx=>first(ctx.p.backgroundColor)??'transparent'},
  smart_cart:{headerBodyColor:'#255d9d',headerTextColor:'#ffffff',headerTextSize:18,headerAlignment:'left',headerBorderColor:'transparent',
    headerShadow:'none',headerBoxWidth:'auto',headerRadius:12,headerWrapText:true,
    supportingTextColor:'#586a81',supportingTextSize:13,supportingAlignment:'left',supportingBackgroundColor:'transparent',
    supportingBorderColor:'transparent',supportingBoxWidth:'auto',supportingRadius:0,supportingShadow:'none',supportingWrapText:true,
    backgroundColor:'#ffffff',borderColor:'transparent',
    imageBackgroundColor:'transparent',imageBorderColor:'transparent',imageRadius:4,imageShadow:'none',
    footerAlignment:ctx=>first(ctx.p.summary2Alignment)??'space-between',footerBackgroundColor:'transparent',footerBorderColor:'#dce4ee',
    footerHeight:'auto',footerRadius:0,footerShadow:'none',footerTextColor:ctx=>first(ctx.p.summary2TextColor)??'#1c3558',
    footerTextSize:ctx=>number(ctx.p.summary2TextSize,18,8,96),footerWidth:'auto',
    rowAlignment:'left',rowBackgroundColor:'transparent',rowBold:false,rowBorderColor:'transparent',rowLabelColor:'#263b56',rowShadow:'none',
    rowTextSize:13,rowWidth:'auto',
    rowSupportingAlignment:'left',rowSupportingBackgroundColor:'transparent',rowSupportingBold:false,rowSupportingBorderColor:'none',
    rowSupportingHeight:'auto',rowSupportingRadius:0,rowSupportingShadow:'none',
    rowSupportingTextColor:ctx=>first(ctx.p.rowLabelColor)??'#263b56',rowSupportingTextSize:11,rowSupportingWrapText:true,
    summaryAlignment:'space-between',summaryBackgroundColor:'#f7f9fc',summaryBorderColor:'transparent',summaryShadow:'none',
    summaryTextColor:'#52657d',summaryWidth:'100%',summary2Alignment:'space-between',summary2TextColor:'#1c3558',
    tableBackgroundColor:'#ffffff',tableBorderColor:'transparent',tableHeight:'auto',tableShadow:'none',tableWidth:'auto'},
  smart_table:{backgroundColor:'#ffffff',borderColor:'transparent',
    footerAlignment:ctx=>first(ctx.p.summaryAlignment)??'left',footerBackgroundColor:ctx=>first(ctx.p.summaryBackgroundColor)??'#f9f9fb',
    footerBorderColor:ctx=>first(ctx.p.summaryBorderColor)??'transparent',footerHeight:ctx=>number(ctx.p.summaryHeight,36,22,300),
    footerTextColor:ctx=>first(ctx.p.summaryTextColor)??'#8e8e93',footerTextSize:ctx=>number(ctx.p.summaryTextSize,12,9,96),
    footerWidth:'100%',
    headerBodyColor:'#f9f9fb',headerBorderColor:'transparent',headerShadow:'none',headerTextColor:'#6e6e73',
    headerTextSize:ctx=>number(ctx.p.textSize,13,9,96),
    rowAlignment:'left',rowBackgroundColor:'transparent',rowBold:false,rowBorderColor:'rgba(60, 60, 67, 0.12)',rowLabelColor:'#27374d',
    rowShadow:'none',rowTextSize:13,rowWidth:'100%',selectedRowColor:'#e7f1ff',
    summaryAlignment:'left',summaryBackgroundColor:'#f9f9fb',summaryBorderColor:'transparent',summaryShadow:'none',
    summaryTextColor:'#8e8e93',summaryWidth:'100%',
    tableBackgroundColor:'#ffffff',tableBorderColor:'transparent',tableShadow:'none'},
  smart_ticket_board:{backgroundColor:'#ffffff',borderColor:'rgba(0, 0, 0, 0.06)',badgeBodyColor:'#1c1c1e',badgeBorderColor:'none',
    badgeRadius:999,badgeTextColor:'#ffffff',cardPadding:12,headerTextColor:'#1c1c1e',headerTextSize:17,rowBold:true,
    rowBorderColor:'transparent',rowLabelColor:'#1c1c1e',rowSupportingTextColor:'#6e6e73',rowSupportingTextSize:13,rowTextSize:15,
    selectedRowColor:'#f3f8ff',supportingTextColor:'#8e8e93',supportingTextSize:13,shadow:'0 1px 2px rgba(0, 0, 0, 0.06)'},
  smart_numpad:{backgroundColor:'transparent',borderColor:'none',headerAlignment:'right',headerBodyColor:'#ffffff',headerBorderColor:'#cbd5e1',
    headerTextColor:'#0f172a',headerTextSize:26},
  smart_keyboard:{borderColor:'none',numpadKeyBorderColor:'none'},
  smart_dock:{borderColor:'none',labelColor:'#3c3c43',numpadKeyBorderColor:'none'},
  smart_textbox:{backgroundColor:'#f1f5f9',borderColor:'#d2dbe5',labelColor:'#334155',labelAlignment:'left',
    headerAlignment:'left',headerBodyColor:'#ffffff',headerBorderColor:'none',headerBoxWidth:'auto',headerRadius:0,
    headerTextColor:'#1e293b',headerTextSize:ctx=>textSizeOf(ctx,14),
    supportingAlignment:ctx=>first(ctx.p.headerAlignment)??'left',supportingBackgroundColor:'transparent',supportingBorderColor:'transparent',
    supportingBoxWidth:'100%',supportingRadius:3,supportingTextColor:ctx=>first(ctx.p.headerTextColor)??'#1e293b',
    supportingTextSize:ctx=>number(ctx.p.headerTextSize,textSizeOf(ctx,14),8,96)},
  // A button with an icon draws its text on the left with the icon beside it; typing "left" moves the icon
  // to the far end, so no stored value draws that look (see the PR): its Label Alignment stays blank.
  smart_button:{backgroundColor:SMART_BLUE,borderColor:'transparent',labelColor:'#ffffff',
    labelAlignment:ctx=>hasButtonIcon(ctx.p)?'':'left',
    iconFillColor:ctx=>first(ctx.p.labelColor)??'#ffffff'},
  smart_icon:{backgroundColor:'transparent',borderColor:'transparent',iconFillColor:SMART_BLUE},
  smart_label:{backgroundColor:'transparent',borderColor:'transparent',labelColor:INHERITED,defaultValueColor:INHERITED},
  smart_text:{backgroundColor:ctx=>first(ctx.p.textSource)||ctx.p.displayMode==='display'?'transparent':'#f2f2f7',borderColor:'transparent',
    labelColor:INHERITED,defaultValueColor:ctx=>first(ctx.p.labelColor)??INHERITED},
  smart_selector:{backgroundColor:'#ffffff',borderColor:'#b8c7d7',labelColor:'#263b56',defaultValueColor:SMART_BLUE},
  smart_lookup:{backgroundColor:'#ffffff',borderColor:'transparent',labelColor:INHERITED,selectedRowColor:'#f2f2f7'},
  smart_search:{backgroundColor:'#e9e9ee',borderColor:'transparent',labelColor:INHERITED,selectedRowColor:'#f2f2f7'},
  smart_calendar:{backgroundColor:'#ffffff',borderColor:'#e2e8f0',calendarShadowColor:'none',defaultValueColor:'#2563eb',
    headerBodyColor:'transparent',headerBorderColor:'transparent',headerTextColor:ctx=>first(ctx.p.labelColor)??'#172a45',
    headerTextSize:16,labelColor:'#263b56'},
  smart_chart:{borderColor:'transparent',plotBackgroundColor:'transparent',plotBorderColor:'none',plotRadius:0,plotShadow:'none'},
  smart_container:{backgroundColor:ctx=>first(ctx.p.imageBackgroundColor)??'transparent',borderColor:'none',imageBackgroundColor:'transparent'},
  smart_toggle:{backgroundColor:'#34c759',borderColor:'none'},
  smart_tabs:{backgroundColor:SOFT_FILL,
    borderColor:ctx=>first(ctx.p.backgroundColor)?'#c9d7e5':'transparent',
    labelColor:ctx=>readableText(first(ctx.p.tabColor)??'#fff',undefined)??INHERITED,
    selectedTextColor:ctx=>selectedTabText(first(ctx.p.selectedTabColor)??SMART_BLUE,undefined)},
  smart_navigation:{backgroundColor:'rgba(255, 255, 255, 0.82)',borderColor:'rgba(60, 60, 67, 0.14)',labelColor:BUTTON_TEXT,
    imageBackgroundColor:'transparent',imageBorderColor:'none',
    // Not drawn by Navigation (only Tabs draw a selected item); the Tabs defaults are written.
    selectedTabColor:SMART_BLUE,selectedTextColor:'#ffffff'},
  smart_line_items:{backgroundColor:'transparent',borderColor:'none',rowBold:false},
  smart_multipage:{backgroundColor:'#ffffff',borderColor:'none'},
  smart_paired_screens:{borderColor:'none'},
  smart_qr:{borderColor:'none'},
  smart_scanner:{backgroundColor:'#f2f2f7',borderColor:'none',labelColor:'#3a3a3c'},
  smart_spacemap:{backgroundColor:'#ffffff',borderColor:'#dddddd',labelColor:INHERITED,shadow:'0 2px 6px #0002'},
  smart_video:{backgroundColor:'#000000',borderColor:'none'}
};

/** The value the builder draws when `key` is not set, as a plain value. */
export function smartDefault(kind,key,ctx){
  const constants=SMART_CONSTANTS[kind];
  if(constants&&Object.prototype.hasOwnProperty.call(constants,key))return constants[key];
  const own=KIND_DEFAULTS[kind];
  if(own&&Object.prototype.hasOwnProperty.call(own,key))return typeof own[key]==='function'?own[key](ctx):own[key];
  const control=(manifest[kind]??{})[key]?.[1];
  const name=key.replace(/\d+/g,'#');
  if(control==='data')return '';
  // customButton1, qtyIncrease, cartColumn2Width, field3Bold: parts with an index or a name.
  const part=/^(customButton)(\d+)(.+)$/.exec(key);
  if(part){
    const value=(CUSTOM_BUTTONS[kind]??{})[part[3]];
    if(value!==undefined)return typeof value==='function'?value(ctx.kind?ctx:{...ctx,kind},Number(part[2])):value;
  }
  const qty=/^(qtyIncrease|qtyDecrease)(.+)$/.exec(key);
  if(qty&&kind==='smart_cart'&&QTY_BUTTON[qty[2]]!==undefined)return QTY_BUTTON[qty[2]];
  const column=/^cartColumn(\d)(.+)$/.exec(key);
  if(column&&kind==='smart_cart'){const v=cartColumn(ctx,column[2],Number(column[1]));if(v!==undefined)return v;}
  const field=/^field(\d+)(.+)$/.exec(key);
  if(field&&kind==='smart_id_card'){const v=idCardField(ctx,field[2]);if(v!==undefined)return v;}
  const rule=RULES[key];
  if(rule)return rule(ctx);
  if(control==='shadow'||/Shadow$/.test(name))return 'none';
  if(control==='boolean'||/(Bold|WrapText|Visible)$/.test(name))return /Visible$/.test(name);
  if(control==='align'||/Alignment$/.test(name))return 'left';
  if(control==='color'||/Color$/.test(name))return INHERITED;
  if(control==='choice')return 'none';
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

/** All final values of one component: `base` = the properties plus catalog defaults, `previous` = the
 * properties before the change that led here (when there is one). Only typed values stay fixed: a value
 * that is blank, or is just the default the previous properties gave (it was following another setting,
 * the position or the grid), is worked out again from the current ones. Chains settle in two passes. */
export function resolveSmartValues(kind,base,position,layout,previous){
  const plan=smartPropertyPlan(kind);
  const values={...base};
  void layout;
  const before=contextOf(previous??base,kind);
  for(let pass=0;pass<2;pass++){
    const ctx={p:values,kind,position};
    for(const key of Object.keys(plan)){
      if(key==='width'||key==='height'){
        if(position||!isTyped(values[key]))values[key]=smartDefault(kind,key,ctx);
        continue;
      }
      const current=base[key];
      // Image width of an image on top/bottom is not used by the builder: it is always the card width.
      const unused=key==='imageWidth'&&!['left','right'].includes(placementOf(ctx));
      const follows=unused||!isTyped(current)||same(current,smartDefault(kind,key,before))||followsGrid(kind,key,current,before);
      if(follows)values[key]=smartDefault(kind,key,ctx);
    }
  }
  return {values};
}
