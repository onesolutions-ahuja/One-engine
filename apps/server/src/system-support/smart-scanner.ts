/** Smart Scanner — upgrade-safe SQL metadata (additive, idempotent; runs on every start).
 * Camera + USB/Bluetooth barcode and QR reader. Shared properties: Label (start button text),
 * Body look, visibility. Two own switches: Keep camera on (scannerContinuous, default on) and
 * Start camera at once (scannerAutoStart, default off). Event: Code scanned (@event.value). */
type Query={query:(sql:string,params?:unknown[])=>Promise<unknown>};
const json=(value:unknown)=>JSON.stringify(value);
const RULES:Array<[string,string|null]>=[
 ['backgroundColor',null],['borderColor',null],['radius','12'],['shadow',null],
 ['width',null],['height',null],['x',null],['y',null],['label',json('Scan with camera')],
 ['labelColor',null],['disabled',null],['visibilityRules',null],
 ['scannerContinuous','true'],['scannerAutoStart','false']
];
const DESIGN:Array<[string,string,string]>=[
 ['Body','fill','backgroundColor'],['Body','border','borderColor'],['Body','radius','radius'],
 ['Body','shadow','shadow'],['Body','width','width'],['Body','height','height'],['Body','text','labelColor']
];
const values=(rows:unknown[][])=>rows.map(row=>'('+row.map(value=>value===null?'NULL'
 :"'"+String(value).replaceAll("'","''")+"'").join(',')+')').join(',\n');

export async function applySmartScanner(client:Query){
 await client.query(`INSERT INTO md_builder_ribbon_components(component_api)
  VALUES ('smart_scanner') ON CONFLICT(component_api) DO NOTHING`);
 await client.query(`INSERT INTO md_component_definitions(tenant_id,api_name,renderer_key,enabled)
  SELECT t.id,'smart_scanner','smart-bundled:smart_scanner',true FROM md_tenants t
  ON CONFLICT(tenant_id,api_name) DO NOTHING`);
 // The two switches sit in Body, after the look controls.
 await client.query(`
  WITH specs(property_key,label,ordinal) AS (VALUES
   ('scannerContinuous','Keep camera on',1),('scannerAutoStart','Start camera at once',2)
  ), existing AS (SELECT COALESCE(MAX(sort_order),0) AS n FROM md_builder_shared_properties)
  INSERT INTO md_builder_shared_properties
   (property_key,label,tab,section_group,control_kind,sort_order,default_value,
    choices,scope,min_value,max_value,field_select,design_row,design_order,
    design_width,design_height,design_caption_width,design_display)
  SELECT s.property_key,s.label,'Design2','Body','boolean',e.n+s.ordinal,'false'::jsonb,'[]'::jsonb,
   'component',NULL,NULL,false,2,1,28,26,0,'buttons'
  FROM specs s CROSS JOIN existing e
  ON CONFLICT(property_key) DO NOTHING`);
 await client.query(`
  INSERT INTO md_builder_design2_slots
   (area,area_order,slot_key,row_no,order_no,width_px,height_px,property_key,fallback_key)
  SELECT 'Body',MIN(area_order),v.slot_key,2,v.order_no,40,26,v.property_key,v.property_key
  FROM md_builder_design2_slots CROSS JOIN (VALUES
   ('extra_scannerContinuous',41,'scannerContinuous'),('extra_scannerAutoStart',42,'scannerAutoStart')
  ) AS v(slot_key,order_no,property_key)
  WHERE area='Body' GROUP BY v.slot_key,v.order_no,v.property_key
  ON CONFLICT(area,slot_key) DO NOTHING`);
 await client.query(`
  WITH specs(component_api,property_key,default_json) AS (VALUES
   ${values(RULES.map(([key,def])=>['smart_scanner',key,def]))})
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled,default_value_override)
  SELECT s.component_api,s.property_key,true,s.default_json::jsonb FROM specs s
  JOIN md_builder_shared_properties p ON p.property_key=s.property_key
  JOIN md_builder_ribbon_components c ON c.component_api=s.component_api
  ON CONFLICT(component_api,property_key) DO NOTHING`);
 await client.query(`
  WITH specs(component_api,area,slot_key,property_key) AS (VALUES
   ${values([...DESIGN,['Body','extra_scannerContinuous','scannerContinuous'],['Body','extra_scannerAutoStart','scannerAutoStart']]
     .map(row=>['smart_scanner',...row]))})
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT s.component_api,s.area,s.slot_key,s.property_key FROM specs s
  JOIN md_builder_design2_slots d ON d.area=s.area AND d.slot_key=s.slot_key
  JOIN md_builder_ribbon_component_rules r ON r.component_api=s.component_api
   AND r.property_key=s.property_key AND r.enabled=true
  ON CONFLICT(component_api,area,slot_key) DO NOTHING`);
}
