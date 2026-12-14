/** Smart Button icon side + underline, Smart Cart row buttons 3-4, icons and quantity box —
 * upgrade-safe SQL metadata (additive, idempotent; runs on every start, before the parity pass).
 *
 * Button: Icon side (left / top / right / bottom of the caption; blank = as before) and an
 * underline bar (colour + thickness; blank colour = none).
 * Cart: Custom Button 3 and 4 in the selected row's bar, with every setting Custom Button 1
 * has (text, size, colours, shape, side); an icon for each row button (… icon / … shows);
 * Quantity side (every row, or the selected row's bar) and Quantity box (type the quantity;
 * fires the cart's On Change with the number). Nothing changes until a builder sets them. */
import {addSharedProperties,addOthersSlots,type Query,type Spec} from './smart-chart.js';

const json=(value:unknown)=>JSON.stringify(value);
const values=(rows:unknown[][])=>rows.map(row=>'('+row.map(value=>value===null?'NULL'
 :typeof value==='number'?String(value):"'"+String(value).replaceAll("'","''")+"'").join(',')+')').join(',\n');

export const SMART_TILL_LOOK_SPECS:Spec[]=[
 ['iconPlacement','Icon side','Design2','Others','choice',null,json(['left','top','right','bottom']),null,null],
 ['underlineColor','Underline colour','Design2','Others','color',null,'[]',null,null],
 ['underlineWidth','Underline thickness','Design2','Others','number','3','[]',0,24],
 ['qtyPlacement','Quantity side','Design2','Others','choice',json('row'),json(['row','selected']),null,null],
 ['qtyInput','Quantity box','Design2','Others','boolean','false','[]',null,null]
];
const BUTTON_KEYS=['iconPlacement','underlineColor','underlineWidth'];
const CART_KEYS=['qtyPlacement','qtyInput'];

/** Custom Button style keys (they already exist: Smart Table made them). Placement is mapped here;
 * the parity pass maps the other cells of Button 3 / Button 6. */
const STYLE_SUFFIXES=['Fill','BorderColor','Radius','Width','Height','TextColor','TextSize',
 'Alignment','Bold','Shape','Shadow','WrapText','Placement'];
/** Cart areas: Custom 3 = Button 3, Custom 4 = Button 6 (Button 4/5 are + and −). */
export const CART_BUTTON_AREA:Record<number,string>={3:'Button 3',4:'Button 6'};

export async function applySmartTillLook(client:Query){
 // 1) New shared settings, in the Others section.
 await addSharedProperties(client,SMART_TILL_LOOK_SPECS);
 await addOthersSlots(client,SMART_TILL_LOOK_SPECS,2100);
 // 2) Which component uses which.
 const rules=[
  ...BUTTON_KEYS.map(key=>['smart_button',key]),
  ...CART_KEYS.map(key=>['smart_cart',key]),
  ...[3,4].flatMap(n=>['customButton'+n+'Label',...STYLE_SUFFIXES.map(suffix=>'customButton'+n+suffix)]
   .map(key=>['smart_cart',key])),
  ...[1,2,3,4].flatMap(n=>[['smart_cart','customButton'+n+'Icon'],['smart_cart','customButton'+n+'Display']])
 ];
 await client.query(`
  WITH specs(component_api,property_key) AS (VALUES ${values(rules)})
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT s.component_api,s.property_key,true FROM specs s
  JOIN md_builder_shared_properties p ON p.property_key=s.property_key
  JOIN md_builder_ribbon_components c ON c.component_api=s.component_api
  ON CONFLICT(component_api,property_key) DO UPDATE SET enabled=true`);
 // Cart row buttons sit on the left of the bar unless moved (as Custom 1 and 2).
 await client.query(`
  UPDATE md_builder_ribbon_component_rules SET default_value_override='"left"'::jsonb
  WHERE component_api='smart_cart' AND property_key IN ('customButton3Placement','customButton4Placement')
   AND default_value_override IS NULL`);
 // 3) Button 6 area (cart Custom Button 4): the same cells as Button 5.
 await client.query(`
  INSERT INTO md_builder_design2_slots
   (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT 'Button 6',area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key
  FROM md_builder_design2_slots WHERE area='Button 5'
  ON CONFLICT(area,slot_key) DO NOTHING`);
 // Button 3 may lack the side cell (Smart Table maps its own): copy it from Button.
 await client.query(`
  INSERT INTO md_builder_design2_slots
   (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT a.area,a.area_order,b.slot_key,b.row_no,b.order_no,b.width_px,b.height_px,b.property_key,b.fallback_key
  FROM (SELECT area,MIN(area_order) AS area_order FROM md_builder_design2_slots
        WHERE area IN ('Button 3','Button 6') GROUP BY area) a
  CROSS JOIN md_builder_design2_slots b WHERE b.area='Button' AND b.slot_key='placement'
  ON CONFLICT(area,slot_key) DO NOTHING`);
 // 4) Cells: side of Custom 3/4, the new Others rows, and the row-button icons.
 const cells=[
  ['smart_cart',CART_BUTTON_AREA[3],'placement','customButton3Placement'],
  ['smart_cart',CART_BUTTON_AREA[4],'placement','customButton4Placement'],
  ...BUTTON_KEYS.map(key=>['smart_button','Others','extra_'+key,key]),
  ...CART_KEYS.map(key=>['smart_cart','Others','extra_'+key,key]),
  ...[1,2,3,4].flatMap(n=>['Icon','Display'].map(suffix=>
   ['smart_cart','Others','extra_customButton'+n+suffix,'customButton'+n+suffix]))
 ];
 await client.query(`
  WITH specs(component_api,area,slot_key,property_key) AS (VALUES ${values(cells)})
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT s.component_api,s.area,s.slot_key,s.property_key FROM specs s
  JOIN md_builder_design2_slots d ON d.area=s.area AND d.slot_key=s.slot_key
  JOIN md_builder_ribbon_component_rules r ON r.component_api=s.component_api
   AND r.property_key=s.property_key AND r.enabled=true
  ON CONFLICT(component_api,area,slot_key) DO UPDATE SET property_key=EXCLUDED.property_key`);
}
