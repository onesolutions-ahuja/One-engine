/** Card Grid Overlay — upgrade-safe SQL metadata (additive, idempotent; runs on every start).
 *
 * Image Placement gets a fifth choice, "overlay": the photo fills the card and the title and
 * details float on it in a box painted with the Card Body colour. Three new settings, in the
 * Page Builder's Image part:
 *  overlayFrosted (on/off): the box colour becomes see-through with a blur of the photo.
 *  overlayBlur (px): how strong that blur is (only used when Frosted is on).
 *  detailsReveal ("always" | "selected"): description, value and buttons show always, or only
 *  on the selected card (a drawer that slides open). Works with every placement.
 * All three stay off until set, so existing cards look the same. No tenant page, saved
 * component property or record is rewritten. Runs after the ID Card and before the Profile
 * Grid, so the Profile Grid copies these Card Grid rules (the ID Card does not use them). */
import {addSharedProperties} from './smart-chart.js';
type Query={query:(sql:string,params?:unknown[])=>Promise<unknown>};
type Spec=[string,string,'Design2',string,string,string|null,string,number|null,number|null];

const API='smart_card_grid';
const json=(value:unknown)=>JSON.stringify(value);

export const CARD_OVERLAY_SPECS:Spec[]=[
 ['overlayFrosted','Frosted','Design2','Image','boolean',json(false),'[]',null,null],
 ['overlayBlur','Blur','Design2','Image','number',null,'[]',0,60],
 ['detailsReveal','Show details','Design2','Image','choice',null,json(['always','selected']),null,null]
];
const KEYS=CARD_OVERLAY_SPECS.map(spec=>spec[0]);
/** Frosted and Blur only do something when the image is an overlay. */
const OVERLAY_ONLY=['overlayFrosted','overlayBlur'];

const values=(rows:unknown[][])=>rows.map(row=>'('+row.map(value=>value===null?'NULL'
 :typeof value==='number'||typeof value==='boolean'?String(value)
 :"'"+String(value).replaceAll("'","''")+"'").join(',')+')').join(',\n');

export async function applySmartCardOverlay(client:Query){
 // 1) "overlay" becomes a choice of Image Placement (added once, at the end).
 await client.query(`UPDATE md_builder_shared_properties
  SET choices=choices||'["overlay"]'::jsonb
  WHERE property_key='imagePlacement' AND jsonb_typeof(choices)='array'
   AND NOT choices ? 'overlay'`);
 //    Other components keep their four placements: overlay is drawn by Card Grids only.
 await client.query(`UPDATE md_builder_ribbon_component_rules
  SET choices_override='["top","left","right","bottom"]'::jsonb
  WHERE property_key='imagePlacement' AND choices_override IS NULL
   AND component_api<>ALL($1::text[])`,[[API,'smart_profile_grid']]);

 // 2) The new shared settings.
 await addSharedProperties(client,CARD_OVERLAY_SPECS);

 // 3) Card Grid uses them, with no default (off until set).
 await client.query(`
  WITH specs(property_key) AS (VALUES ${values(KEYS.map(key=>[key]))})
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)
  SELECT '${API}',s.property_key,true FROM specs s
  JOIN md_builder_shared_properties p ON p.property_key=s.property_key
  JOIN md_builder_ribbon_components c ON c.component_api='${API}'
  ON CONFLICT(component_api,property_key) DO NOTHING`);
 await client.query(`UPDATE md_builder_ribbon_component_rules
  SET enabled_when_override='{"property":"imagePlacement","in":["overlay"]}'::jsonb
  WHERE component_api='${API}' AND property_key=ANY($1::text[]) AND enabled_when_override IS NULL`,
  [OVERLAY_ONLY]);

 // 4) One cell per setting in the Image part, after the cells already there.
 await client.query(`
  WITH specs(property_key,ordinal) AS (VALUES ${values(KEYS.map((key,i)=>[key,i+1]))}),
  missing AS (SELECT spec.* FROM specs spec WHERE NOT EXISTS(SELECT 1 FROM md_builder_design2_slots d
   WHERE d.area='Image' AND d.slot_key='extra_'||spec.property_key)),
  last_slot AS (SELECT GREATEST(700,COALESCE(MAX(order_no),0)) AS n FROM md_builder_design2_slots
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

 // 5) Turn those cells on for Card Grid (only where its rule is enabled).
 await client.query(`
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT '${API}',d.area,d.slot_key,d.property_key
  FROM md_builder_design2_slots d
  JOIN md_builder_ribbon_component_rules r ON r.component_api='${API}'
   AND r.property_key=d.property_key AND r.enabled=true
  WHERE d.area='Image' AND d.slot_key=ANY($1::text[])
  ON CONFLICT(component_api,area,slot_key) DO NOTHING`,[KEYS.map(key=>'extra_'+key)]);
}
