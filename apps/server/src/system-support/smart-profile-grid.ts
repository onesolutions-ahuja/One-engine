/** Smart Profile Grid — upgrade-safe SQL metadata (additive, idempotent; runs on every start).
 *
 * A Card Grid for people (staff, customers): each card has a photo in a shape (a circle by
 * default) and two lines of text (name + one more). With no photo the image area shows a
 * library icon in its centre (a person by default).
 *
 * Reuse first: it takes every Card Grid rule and Design 2 cell that applies (records source,
 * filters, cards per row/column, image size/placement/fill/border/radius, header and
 * supporting text, badge, focused card...). Card Grid buttons, value and footer are not drawn
 * on a profile card, so those rules are not copied.
 *
 * New shared Image settings (an "Image settings" part in the Page Builder):
 *  imageShape (shape gallery), imageIcon (icon library), imageIconSize (px), imageIconColor.
 * They are also offered on Card Grid, where they stay off until set (no change to its cards).
 * No tenant page, saved component property or record is rewritten. */
import {addSharedProperties} from './smart-chart.js';
type Query={query:(sql:string,params?:unknown[])=>Promise<unknown>};

const API='smart_profile_grid';
const json=(value:unknown)=>JSON.stringify(value);
type Spec=[string,string,'Design2',string,string,string|null,string,number|null,number|null];

export const PROFILE_IMAGE_SPECS:Spec[]=[
 ['imageShape','Image shape','Design2','Image','choice',null,json(['shape:rectangle','shape:round-rectangle','shape:oval']),null,null],
 ['imageIcon','Image icon','Design2','Image','choice',json(''),json(['icons']),null,null],
 ['imageIconSize','Icon size','Design2','Image','number',null,'[]',4,1200],
 ['imageIconColor','Icon colour','Design2','Image','color',null,'[]',null,null]
];
const IMAGE_KEYS=PROFILE_IMAGE_SPECS.map(spec=>spec[0]);
/** Components that offer the new Image settings. */
const IMAGE_APIS=[API,'smart_card_grid'];

/** Profile defaults for new inserts: round photo on top, person icon, centred text. */
const OWN_RULES:Array<[string,string|null]>=[
 ['imagePlacement',json('top')],['imageShape',json('shape:oval')],
 ['imageIcon',json('user-round')],['imageIconSize','56'],['imageIconColor',json('#FFFFFF')],
 ['imageBackgroundColor',json('#2BB08A')],['imageHeight','120'],['imageWidth','120'],
 ['headerAlignment',json('center')],['supportingAlignment',json('center')],
 ['cardsPerRow','4'],['cardsPerColumn','2']
];

/** Card Grid parts a profile card does not draw (buttons, value, footer). */
const NOT_COPIED_PROPERTY_SQL=`(r.property_key LIKE 'customButton%' OR r.property_key LIKE 'cardButton%'
  OR r.property_key LIKE 'footer%' OR r.property_key='cardValue')`;
const COPIED_AREAS=['Body','Card Body','Header','Header Supporting','Badge','Image','Grid','Focused','Others','Extras'];

const values=(rows:unknown[][])=>rows.map(row=>'('+row.map(value=>value===null?'NULL'
 :typeof value==='number'||typeof value==='boolean'?String(value)
 :"'"+String(value).replaceAll("'","''")+"'").join(',')+')').join(',\n');

export async function applySmartProfileGrid(client:Query){
 // 1) Register the component for the ribbon and for every existing tenant.
 //    Fresh tenants get it from SMART_COMPONENTS in the Smart seeder.
 await client.query(`INSERT INTO md_builder_ribbon_components(component_api)
  VALUES ('${API}') ON CONFLICT(component_api) DO NOTHING`);
 await client.query(`INSERT INTO md_component_definitions(tenant_id,api_name,renderer_key,enabled)
  SELECT t.id,'${API}','smart-bundled:${API}',true FROM md_tenants t
  ON CONFLICT(tenant_id,api_name) DO NOTHING`);

 // 2) The new Image settings (shared properties, Design 2 › Image).
 await addSharedProperties(client,PROFILE_IMAGE_SPECS);

 // 3) Which properties the profile grid uses: its own defaults first, then every applicable
 //    Card Grid rule. Defaults apply to new inserts only. Card Grid gets the Image settings
 //    with no default (off until set).
 await client.query(`
  WITH specs(component_api,property_key,default_json) AS (VALUES
   ${values([...OWN_RULES.map(([key,def])=>[API,key,def]),
     ...IMAGE_KEYS.filter(key=>!OWN_RULES.some(([own])=>own===key)).map(key=>[API,key,null]),
     ...IMAGE_KEYS.map(key=>['smart_card_grid',key,null])])})
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled,default_value_override)
  SELECT s.component_api,s.property_key,true,s.default_json::jsonb FROM specs s
  JOIN md_builder_shared_properties p ON p.property_key=s.property_key
  JOIN md_builder_ribbon_components c ON c.component_api=s.component_api
  ON CONFLICT(component_api,property_key) DO NOTHING`);
 await client.query(`
  INSERT INTO md_builder_ribbon_component_rules
   (component_api,property_key,enabled,control_kind_override,value_key,default_value_override,choices_override)
  SELECT '${API}',r.property_key,r.enabled,r.control_kind_override,r.value_key,
   r.default_value_override,r.choices_override
  FROM md_builder_ribbon_component_rules r
  WHERE r.component_api='smart_card_grid' AND NOT ${NOT_COPIED_PROPERTY_SQL}
  ON CONFLICT(component_api,property_key) DO NOTHING`);

 // 4) Image part extras: one cell per new setting, after the Image cells already there.
 await client.query(`
  WITH specs(property_key,ordinal) AS (VALUES ${values(IMAGE_KEYS.map((key,i)=>[key,i+1]))}),
  missing AS (SELECT spec.* FROM specs spec WHERE NOT EXISTS(SELECT 1 FROM md_builder_design2_slots d
   WHERE d.area='Image' AND d.slot_key='extra_'||spec.property_key)),
  last_slot AS (SELECT GREATEST(600,COALESCE(MAX(order_no),0)) AS n FROM md_builder_design2_slots
   WHERE area='Image' AND row_no=3)
  INSERT INTO md_builder_design2_slots
   (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT 'Image',
   COALESCE((SELECT MIN(area_order) FROM md_builder_design2_slots WHERE area='Image'),
            (SELECT COALESCE(MAX(area_order),0)+1 FROM md_builder_design2_slots)),
   'extra_'||spec.property_key,3,last_slot.n+ROW_NUMBER() OVER(ORDER BY spec.ordinal::integer),
   CASE WHEN property.control_kind='choice' THEN 110 WHEN property.control_kind='number' THEN 58 ELSE 40 END,
   26,spec.property_key,spec.property_key
  FROM missing spec CROSS JOIN last_slot
  JOIN md_builder_shared_properties property ON property.property_key=spec.property_key
  ON CONFLICT(area,slot_key) DO NOTHING`);

 // 5) Icon cells: the Card Grid's cells in the areas a profile card draws, then the
 //    Image extras for both components. Only enabled rules qualify.
 await client.query(`
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT '${API}',g.area,g.slot_key,g.property_key
  FROM md_builder_design2_slot_rules g
  JOIN md_builder_ribbon_component_rules r ON r.component_api='${API}'
   AND r.property_key=g.property_key AND r.enabled=true
  WHERE g.component_api='smart_card_grid' AND g.area=ANY($1::text[])
  ON CONFLICT(component_api,area,slot_key) DO NOTHING`,[COPIED_AREAS]);
 await client.query(`
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT c.api,d.area,d.slot_key,d.property_key
  FROM md_builder_design2_slots d
  CROSS JOIN unnest($1::text[]) AS c(api)
  JOIN md_builder_ribbon_component_rules r ON r.component_api=c.api
   AND r.property_key=d.property_key AND r.enabled=true
  WHERE d.area='Image' AND d.slot_key=ANY($2::text[])
  ON CONFLICT(component_api,area,slot_key) DO NOTHING`,[IMAGE_APIS,IMAGE_KEYS.map(key=>'extra_'+key)]);
}
