/**
 * The shared Page Builder metadata contract: one saved key per enabled control.
 * Applied after the individual Smart component migrations on every startup.
 * Do not alter the immutable historical SQL baseline or tenant-authored pages.
 */
import {addSharedProperties} from './smart-chart.js';
type Query={query:(sql:string,params?:unknown[])=>Promise<unknown>};
type Spec=[string,string,'Design2',string,string,string|null,string,number|null,number|null];
const setting=(key:string,label:string,kind:string,area:string,min:number|null=null,max:number|null=null):Spec=>
 [key,label,'Design2',area,kind,null,
  kind==='align'?'["left","center","right"]':kind==='shadow'?'["none","small","medium","large"]':'[]',min,max];
const PROPERTIES:Spec[]=[
 setting('cardBodyHeight','Card height','number','Card Body',24,1200),
 setting('cardBodyWidth','Card width','number','Card Body',96,1200),
 setting('imageRadius','Image radius','number','Image',0,600),
 setting('imageShadow','Image shadow','shadow','Image'),
 setting('headerShadow','Header shadow','shadow','Header'),
 setting('headerWrapText','Header wrap','boolean','Header'),
 setting('headerRadius','Header radius','number','Header',0,600),
 setting('headerBoxWidth','Header width','number','Header',0,1200),
 setting('supportingRadius','Supporting radius','number','Header Supporting',0,600),
 setting('supportingBoxWidth','Supporting width','number','Header Supporting',0,1200),
 setting('supportingShadow','Supporting shadow','shadow','Header Supporting'),
 setting('supportingWrapText','Supporting wrap','boolean','Header Supporting'),
 setting('badgeShadow','Badge shadow','shadow','Badge'),
 setting('badgeWrapText','Badge wrap','boolean','Badge'),
 setting('badgeTextAlignment','Badge text alignment','align','Badge'),
 setting('footerRadius','Footer radius','number','Footer',0,600),
 setting('footerShadow','Footer shadow','shadow','Footer'),
 setting('rowShadow','Row shadow','shadow','Row'),
 setting('gridBorderColor','Grid border','color','Body'),
 setting('gridRadius','Grid radius','number','Body',0,600),
 setting('gridShadow','Grid shadow','shadow','Body'),
 setting('plotBackgroundColor','Plot fill','color','Body'),
 setting('plotBorderColor','Plot border','color','Body'),
 setting('plotRadius','Plot radius','number','Body',0,600),
 setting('plotShadow','Plot shadow','shadow','Body'),
 ...['customButton1','customButton2','cardButton','qtyIncrease','qtyDecrease']
  .map(key=>setting(key+'Shadow',key+' shadow','shadow','Button')),
 // Panel blank-box fixes (Dec 2026 audit): shared definitions for keys the
 // panel binds to but that never got a row in md_builder_shared_properties.
 setting('rowHeight','Row height','number','Row',0,1200),
 setting('summaryBackgroundColor','Summary fill','color','Summary'),
 setting('summaryBorderColor','Summary border','color','Summary'),
 setting('summaryHeight','Summary height','number','Summary',0,1200),
 setting('summaryRadius','Summary radius','number','Summary',0,600),
 setting('summaryShadow','Summary shadow','shadow','Summary'),
 setting('summaryWidth','Summary width','number','Summary',0,1200),
 setting('summary2TextWeight','Summary 2 bold','boolean','Summary 2'),
 setting('summary2TextSize','Summary 2 text size','number','Summary 2'),
 setting('summary2TextColor','Summary 2 text colour','color','Summary 2'),
 setting('tableBackgroundColor','Table fill','color','Table'),
 setting('tableBorderColor','Table border','color','Table'),
 setting('tableRadius','Table radius','number','Table',0,600),
 setting('tableShadow','Table shadow','shadow','Table'),
 setting('accentColor','Accent colour','color','Focused')
];
export const BUILDER_SMART_APIS=[
 'smart_numpad','smart_button','smart_toggle','smart_lookup','smart_search',
 'smart_selector','smart_tabs','smart_text','smart_textbox','smart_label',
 'smart_card_grid','smart_image','smart_calendar','smart_navigation','smart_container',
 'smart_cart','smart_icon','smart_table','smart_keyboard','smart_dock','smart_chart',
 'smart_qr','smart_scanner','smart_video','smart_line_items','smart_id_card','smart_paired_screens','smart_multipage',
 'smart_profile_grid'
] as const;
type Mapping=[string,string,string,string];
const map=(api:string,area:string,slot:string,key:string):Mapping=>[api,area,slot,key];
const part=(api:string,area:string,prefix:string,slots:Array<[string,string]>):Mapping[] =>
 slots.map(([slot,suffix])=>map(api,area,slot,prefix+suffix));
const standard=['smart_numpad','smart_button','smart_toggle','smart_lookup','smart_search',
 'smart_selector','smart_tabs','smart_text','smart_textbox','smart_label',
 'smart_calendar','smart_navigation','smart_container','smart_cart',
 'smart_icon','smart_table','smart_keyboard','smart_dock','smart_chart',
 'smart_qr','smart_scanner','smart_video','smart_line_items','smart_paired_screens','smart_multipage'];
const body=standard.flatMap(api=>[
 map(api,'Body','fill','backgroundColor'),
 map(api,'Body','border','borderColor'),map(api,'Body','radius','radius'),
 map(api,'Body','shadow','shadow')
]);
const geometry=BUILDER_SMART_APIS.flatMap(api=>[
 map(api,'Body','width','width'),map(api,'Body','height','height')
]);
const grid=['smart_card_grid','smart_id_card','smart_profile_grid'].flatMap(api=>[
 map(api,'Body','fill','gridBackgroundColor'),map(api,'Body','border','gridBorderColor'),
 map(api,'Body','radius','gridRadius'),map(api,'Body','shadow','gridShadow'),
 ...part(api,'Image','image',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],
  ['shadow','Shadow'],['height','Height'],['width','Width']]),
 ...part(api,'Header','header',[
  ['fill','BodyColor'],['border','BorderColor'],['radius','Radius'],
  ['height','BoxHeight'],['width','BoxWidth'],['shadow','Shadow'],
  ['text','TextColor'],['alignment','Alignment'],['bold','Bold'],
  ['wrap','WrapText'],['size','TextSize']]),
 ...part(api,'Header Supporting','supporting',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],
  ['height','BoxHeight'],['width','BoxWidth'],['shadow','Shadow'],['wrap','WrapText']]),
 ...part(api,'Badge','badge',[
  ['fill','BodyColor'],['border','BorderColor'],['radius','Radius'],
  ['height','Height'],['width','Width'],['shadow','Shadow'],
  ['text','TextColor'],['alignment','TextAlignment'],['bold','Bold'],
  ['wrap','WrapText'],['size','TextSize']]),
 ...part(api,'Footer','footer',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],
  ['height','Height'],['width','Width'],['shadow','Shadow'],
  ['text','TextColor'],['alignment','Alignment'],['bold','Bold'],
  ['wrap','WrapText'],['size','TextSize']]),
 ...part(api,'Grid','grid',[
  ['fill','BackgroundColor'],['border','BorderColor'],
  ['radius','Radius'],['shadow','Shadow']]),
 ...part(api,'Focused','focused',[
  ['height','CardHeight'],['width','CardWidth'],['border','CardBorderColor'],
  ['shadow','CardShadow'],['text','TextColor'],['bold','TextBold'],['size','TextSize']]),
 map(api,'Focused','fill','selectedCardColor')
]);
const btnSlots:Array<[string,string]>=[
 ['fill','Fill'],['border','BorderColor'],['radius','Radius'],
 ['height','Height'],['width','Width'],['text','TextColor'],
 ['alignment','Alignment'],['size','TextSize'],['bold','Bold'],
 ['wrap','WrapText'],['shape','Shape'],['shadow','Shadow']
];
const actions=[
 ...part('smart_card_grid','Button','customButton1',btnSlots),
 ...part('smart_card_grid','Button 2','customButton2',btnSlots),
 ...part('smart_card_grid','Button 3','cardButton',btnSlots),
 ...part('smart_cart','Button','customButton1',btnSlots),
 ...part('smart_cart','Button 2','customButton2',btnSlots),
 ...part('smart_cart','Button 4','qtyIncrease',btnSlots),
 ...part('smart_cart','Button 5','qtyDecrease',btnSlots)
];
const special:Mapping[]=[
 ...part('smart_image','Image','image',[
  ['fill','BackgroundColor'],['border','BorderColor'],
  ['radius','Radius'],['shadow','Shadow'],['height','Height'],['width','Width']]),
 ...part('smart_image','Header','header',[
  ['fill','BodyColor'],['border','BorderColor'],['height','BoxHeight'],
  ['width','BoxWidth'],['shadow','Shadow'],['wrap','WrapText']]),
 map('smart_image','Header','alignment','labelAlignment'),
 ...part('smart_image','Badge','badge',[
  ['fill','BodyColor'],['border','BorderColor'],['height','Height'],
  ['width','Width'],['shadow','Shadow'],['wrap','WrapText'],
  ['alignment','TextAlignment']]),
 ...part('smart_cart','Header','header',[
  ['radius','Radius'],['height','BoxHeight'],['width','BoxWidth'],
  ['shadow','Shadow'],['wrap','WrapText']]),
 ...part('smart_cart','Header Supporting','supporting',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],
  ['height','BoxHeight'],['width','BoxWidth'],['shadow','Shadow'],
  ['text','TextColor'],['wrap','WrapText']]),
 ...part('smart_cart','Image','image',[
  ['radius','Radius'],['shadow','Shadow'],['width','Width']]),
 ...part('smart_cart','Footer','footer',[
  ['alignment','Alignment'],['radius','Radius'],['shadow','Shadow']]),
 map('smart_cart','Row','shadow','rowShadow'),
 map('smart_cart','Focused','fill','selectedRowColor'),
 ...part('smart_table','Header','header',[['shadow','Shadow']]),
 ...part('smart_table','Row','row',[['shadow','Shadow']]),
 map('smart_table','Footer','alignment','footerAlignment'),
 ...part('smart_textbox','Header','header',[
  ['border','BorderColor'],['radius','Radius'],
  ['height','BoxHeight'],['width','BoxWidth']]),
 ...part('smart_textbox','Header Supporting','supporting',[
  ['width','BoxWidth'],['shadow','Shadow'],['wrap','WrapText']]),
 ...part('smart_navigation','Image','image',[
  ['fill','BackgroundColor'],['border','BorderColor'],
  ['radius','Radius'],['shadow','Shadow'],['height','Height'],['width','Width']]),
 map('smart_navigation','Body','bold','headerBold'),
 map('smart_tabs','Body','bold','headerBold'),
 map('smart_lookup','Body','bold','headerBold'),
 ...part('smart_chart','Body','plot',[
  ['fill','BackgroundColor'],['border','BorderColor'],
  ['radius','Radius'],['shadow','Shadow']]),
 map('smart_tabs','Focused','fill','selectedTabColor'),
 map('smart_tabs','Focused','text','selectedTextColor'),
 map('smart_numpad','Focused','border','numpadFocusedBorderColor'),
 map('smart_numpad','Focused','radius','numpadFocusedRadius'),
 map('smart_numpad','Focused','shadow','numpadFocusedShadow'),
 map('smart_numpad','Focused','bold','numpadFocusedBold'),
 map('smart_numpad','Focused','size','numpadFocusedTextSize'),
 map('smart_calendar','Focused','fill','defaultValueColor'),
 ...['smart_numpad','smart_keyboard','smart_dock'].flatMap(api=>[
  map(api,'Focused','fill','numpadFocusedFill'),
  map(api,'Focused','text','numpadFocusedTextColor')])
];
// Panel blank-box fixes (Dec 2026 audit, 103 template slots): one binding per
// panel cell that showed blank while the component saves a value for it.
// Appended last in `mappings` below so these win the (component, area, slot)
// dedup. Cart Body wrap follows the Smart Table precedent: Body wrap edits
// wrapText, which the renderer reads as the header-wrap fallback.
// Smart Table Summary edits the summary* keys the table reads as footer
// fallbacks (SmartTable.jsx:184-192).
const blankBoxFixes: Mapping[] = [
 // Body shape for the grid/image components (no Body shape rule yet).
 map('smart_card_grid','Body','shape','shapeId'),
 map('smart_id_card','Body','shape','shapeId'),
 map('smart_image','Body','shape','shapeId'),
 map('smart_cart','Body','wrap','wrapText'),
 map('smart_dock','Body','orientation','navigationDirection'),
 // Numpad digit keys and custom buttons, mirroring KEYBOARD_DESIGN for
 // smart_keyboard (smart-ios-keyboard-dock.ts).
 ...part('smart_numpad','Button','numpadKey',[
  ['fill','Fill'],['border','BorderColor'],['radius','Radius'],
  ['height','Height'],['shadow','Shadow'],['text','TextColor'],
  ['bold','Bold'],['size','TextSize']]),
 ...part('smart_numpad','Button 2','customButton1',[
  ['fill','Fill'],['border','BorderColor'],['radius','Radius'],
  ['text','TextColor'],['size','TextSize']]),
 ...part('smart_numpad','Button 4','customButton3',[
  ['fill','Fill'],['border','BorderColor'],['radius','Radius'],
  ['text','TextColor'],['bold','Bold'],['size','TextSize']]),
 ...part('smart_numpad','Header','header',[
  ['fill','BodyColor'],['border','BorderColor'],['height','BoxHeight'],
  ['text','TextColor'],['alignment','Alignment'],['size','TextSize']]),
 // Ticket board: explicit part bindings (its generic copy only bound slots
 // whose key already matched).
 ...part('smart_ticket_board','Badge','badge',[
  ['text','TextColor'],['size','TextSize']]),
 ...part('smart_ticket_board','Button','customButton1',[
  ['shape','Shape'],['shadow','Shadow'],['text','TextColor'],
  ['alignment','Alignment'],['wrap','WrapText'],['size','TextSize']]),
 ...part('smart_ticket_board','Button 2','customButton2',[
  ['shape','Shape'],['text','TextColor'],['alignment','Alignment'],
  ['wrap','WrapText'],['size','TextSize']]),
 ...part('smart_ticket_board','Header','header',[
  ['text','TextColor'],['size','TextSize']]),
 ...part('smart_ticket_board','Header Supporting','supporting',[
  ['text','TextColor'],['size','TextSize']]),
 ...part('smart_ticket_board','Row','row',[
  ['text','LabelColor'],['size','TextSize']]),
 // Cart: Header / Header Supporting / Row / Summary / Summary 2 / Table.
 map('smart_cart','Header','text','headerTextColor'),
 ...part('smart_cart','Header Supporting','supporting',[
  ['alignment','Alignment'],['bold','Bold']]),
 ...part('smart_cart','Row','row',[
  ['border','BorderColor'],['radius','Radius'],['height','Height'],['text','LabelColor']]),
 ...part('smart_cart','Summary','summary',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],
  ['height','Height'],['width','Width'],['shadow','Shadow'],
  ['text','TextColor'],['bold','TextWeight'],['size','TextSize']]),
 ...part('smart_cart','Summary 2','summary2',[
  ['text','TextColor'],['bold','TextWeight'],['size','TextSize']]),
 ...part('smart_cart','Table','table',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],['shadow','Shadow']]),
 // Table: Header / Row / Summary / Table.
 map('smart_table','Header','text','headerTextColor'),
 ...part('smart_table','Row','row',[
  ['border','BorderColor'],['radius','Radius'],['height','Height'],['text','LabelColor']]),
 ...part('smart_table','Summary','summary',[
  ['text','TextColor'],['alignment','Alignment'],['size','TextSize']]),
 ...part('smart_table','Table','table',[
  ['fill','BackgroundColor'],['border','BorderColor'],['radius','Radius'],['shadow','Shadow']]),
 // Textbox Header / Header Supporting.
 map('smart_textbox','Header','text','headerTextColor'),
 ...part('smart_textbox','Header Supporting','supporting',[
  ['border','BorderColor'],['text','TextColor'],['alignment','Alignment'],['bold','Bold']]),
 // Toggle focused fill.
 map('smart_toggle','Focused','fill','accentColor')
];
// A later, more-specific part binding replaces a generic Body binding. PostgreSQL
// must never receive duplicate (component,area,slot) UPSERT input rows.
// ID Card renders fields instead of Card Grid's supporting/footer DOM. Never expose
// a control with no actual target, even if Card Grid shares the underlying engine.
const mappings=[...new Map([...body,...geometry,...grid,...actions,...special,...blankBoxFixes]
 .filter(item=>!(item[0]==='smart_id_card'&&
   (item[1]==='Header Supporting'||item[1]==='Footer')))
 // Profile Grid draws no footer (no value, no buttons).
 .filter(item=>!(item[0]==='smart_profile_grid'&&item[1]==='Footer'))
 .map(item=>[item.slice(0,3).join(':'),item] as const)).values()];
const rows=(values:readonly (readonly string[])[])=>values.map(row=>
 '('+row.map(v=>"'"+v.replaceAll("'","''")+"'").join(',')+')').join(',\n');

/** One catalog for current tenants and fresh installations; never rewrites page properties. */
export async function applySmartBuilderPropertyParity(client:Query){
 await addSharedProperties(client,PROPERTIES);
 // The Grid is a real independently selectable canvas area, not a Body alias.
 // Clone the fixed Body glyph positions, then use Grid-specific SQL bindings.
 await client.query(`INSERT INTO md_builder_design2_slots
  (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT 'Grid',COALESCE((SELECT MIN(area_order) FROM md_builder_design2_slots WHERE area='Grid'),8),
   slot_key,row_no,100+ROW_NUMBER() OVER(ORDER BY row_no,order_no,slot_key),
   width_px,height_px,property_key,fallback_key
  FROM md_builder_design2_slots WHERE area='Body' AND row_no BETWEEN 1 AND 3
   AND slot_key NOT LIKE 'extra_%'
  ON CONFLICT(area,slot_key) DO NOTHING`);
 // The Button area has no shadow slot row (Button 2/3/4 do), so the parity
 // mappings for Button shadow are JOIN-gated out. Mirror Button 2's shadow
 // row (row 2, order 2, 40x26) so those bindings take effect.
 await client.query(`INSERT INTO md_builder_design2_slots
  (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT 'Button',area_order,'shadow',2,2,40,26,'shadow','shadow'
  FROM md_builder_design2_slots WHERE area='Button' AND slot_key='fill'
  ON CONFLICT(area,slot_key) DO NOTHING`);
 // Button 2/4 have only fill/border/shape/radius/height/width slot rows, so
 // the parity mappings for their text/size/bold/alignment/wrap cells are
 // JOIN-gated out the same way. Mirror Button's rows for exactly the slots
 // the new mappings need (same row, order, size and fallback key; each area
 // keeps its own area_order). Without these rows the numpad Button 2/4 and
 // ticket-board Button 2 text/size/bold/alignment/wrap boxes stay blank.
 await client.query(`INSERT INTO md_builder_design2_slots
  (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  VALUES
   ('Button 2',10,'text',3,1,40,26,'labelColor','labelColor'),
   ('Button 2',10,'alignment',3,2,40,26,'labelAlignment','labelAlignment'),
   ('Button 2',10,'wrap',3,4,40,26,'wrapText','wrapText'),
   ('Button 2',10,'size',3,5,80,26,'textSize','textSize'),
   ('Button 4',12,'text',3,1,40,26,'labelColor','labelColor'),
   ('Button 4',12,'bold',3,3,40,26,'headerBold','headerBold'),
   ('Button 4',12,'size',3,5,80,26,'textSize','textSize')
  ON CONFLICT(area,slot_key) DO NOTHING`);
 await client.query(`INSERT INTO md_builder_ribbon_components(component_api)
  VALUES ${rows(BUILDER_SMART_APIS.map(api=>[api]))}
  ON CONFLICT(component_api) DO NOTHING`);
 await client.query(`INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT c.component_api,p.property_key,true FROM md_builder_ribbon_components c
  CROSS JOIN md_builder_shared_properties p
  WHERE c.component_api=ANY($1::text[]) AND p.property_key IN ('x','y','width','height')
  ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true`,[BUILDER_SMART_APIS]);
 await client.query(`WITH candidate(component_api,area,slot_key,property_key) AS
  (VALUES ${rows(mappings)}), supported AS (
   SELECT DISTINCT c.* FROM candidate c
   JOIN md_builder_ribbon_components b ON b.component_api=c.component_api
   JOIN md_builder_shared_properties p ON p.property_key=c.property_key
   JOIN md_builder_design2_slots s ON s.area=c.area AND s.slot_key=c.slot_key)
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT DISTINCT component_api,property_key,true FROM supported
  ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true`);
 await client.query(`WITH candidate(component_api,area,slot_key,property_key) AS
  (VALUES ${rows(mappings)})
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT DISTINCT c.component_api,c.area,c.slot_key,c.property_key FROM candidate c
  JOIN md_builder_ribbon_components b ON b.component_api=c.component_api
  JOIN md_builder_shared_properties p ON p.property_key=c.property_key
  JOIN md_builder_design2_slots s ON s.area=c.area AND s.slot_key=c.slot_key
  ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key`);
 // There is no Cart Button 3 DOM target: keep the icon disabled.
 await client.query(`DELETE FROM md_builder_design2_slot_rules
  WHERE component_api='smart_cart' AND area='Button 3'`);
 await client.query(`INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT c.api,p.property_key,true FROM
   (VALUES ('smart_id_card'),('smart_card_grid'),('smart_profile_grid')) c(api)
  CROSS JOIN (VALUES ('cardBodyHeight'),('cardBodyWidth')) v(property_key)
  JOIN md_builder_shared_properties p ON p.property_key=v.property_key
  ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true`);
 // Panel blank-box fixes (Dec 2026 audit): the Image area has no height slot
 // row by design (the grid Image height/width/radius/shadow bindings stay
 // unbound), so the cart's Image height rule cannot come from the mappings
 // above — create it directly.
 await client.query(`INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  VALUES ('smart_cart','Image','height','imageHeight')
  ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key`);
 // Same audit: enable every component rule the panel needs for a saved value,
 // including the ones whose slot rows are missing (Footer/Row/Summary/Table
 // radius and shadow), so the fix does not depend on slot-row coverage.
 // (smart_numpad, numpadPadding) is the Size & spacing Padding box.
 await client.query(`INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT c.api,p.property_key,true FROM (VALUES
   ('smart_cart','headerTextColor'),('smart_cart','supportingAlignment'),
   ('smart_cart','supportingBold'),('smart_cart','imageHeight'),
   ('smart_cart','rowBorderColor'),('smart_cart','rowRadius'),
   ('smart_cart','rowLabelColor'),('smart_cart','summaryTextWeight'),
   ('smart_cart','summaryTextSize'),('smart_cart','summaryTextColor'),
   ('smart_cart','rowHeight'),('smart_cart','summaryBorderColor'),
   ('smart_cart','summaryBackgroundColor'),('smart_cart','summaryHeight'),
   ('smart_cart','summaryRadius'),('smart_cart','summaryShadow'),
   ('smart_cart','summaryWidth'),('smart_cart','summary2TextWeight'),
   ('smart_cart','summary2TextSize'),('smart_cart','summary2TextColor'),
   ('smart_cart','tableBorderColor'),('smart_cart','tableBackgroundColor'),
   ('smart_cart','tableRadius'),('smart_cart','tableShadow'),
   ('smart_table','headerTextColor'),('smart_table','rowBorderColor'),
   ('smart_table','rowRadius'),('smart_table','rowLabelColor'),
   ('smart_table','summaryRadius'),('smart_table','summaryShadow'),
   ('smart_table','rowHeight'),('smart_table','tableBorderColor'),
   ('smart_table','tableBackgroundColor'),('smart_table','tableRadius'),
   ('smart_table','tableShadow'),
   ('smart_textbox','headerTextColor'),('smart_textbox','supportingBorderColor'),
   ('smart_textbox','supportingTextColor'),('smart_textbox','supportingAlignment'),
   ('smart_textbox','supportingBold'),
   ('smart_toggle','accentColor'),('smart_numpad','numpadPadding')
  ) c(api,property_key)
  JOIN md_builder_shared_properties p ON p.property_key=c.property_key
  ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true`);
 await client.query(`UPDATE md_builder_ribbon_component_rules SET enabled=false
  WHERE property_key='shapeFill' AND component_api=ANY($1::text[])`,[BUILDER_SMART_APIS]);
}
