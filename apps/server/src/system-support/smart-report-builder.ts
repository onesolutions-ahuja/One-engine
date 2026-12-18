/** Smart Report Builder — upgrade-safe SQL metadata (additive, idempotent; runs on every start).
 * Reuses shared properties only:
 *  - Text Source: the report to show, e.g. ="SalesByProduct" (blank: the viewer picks one).
 *  - Filter Formula: report inputs from the page, e.g. ="Till=" & @ThisPage.TillCode.Value.
 *  - Label: the title; Body / Header / Table / Row / Summary: the look of each part.
 * No app-specific code: any app's page can place it, and its reports belong to that app. */
type Query={query:(sql:string,params?:unknown[])=>Promise<unknown>};
const json=(value:unknown)=>JSON.stringify(value);
const REPORT_RULES:Array<[string,string|null]>=[
 ['backgroundColor',json('#ffffff')],['borderColor',null],['radius','14'],['shadow',null],
 ['width',null],['height',null],['x',null],['y',null],
 ['label',json('Reports')],['labelColor',json('#1d1d1f')],
 ['headerBodyColor',null],['headerTextColor',json('#1d1d1f')],['headerTextSize','17'],['headerBold',null],
 ['tableBackgroundColor',null],['tableBorderColor',null],['tableRadius',null],
 ['rowBorderColor',null],['rowHeight',null],['selectedRowColor',null],['rowLabelColor',null],['rowTextSize',null],['rowBold',null],
 ['summaryBackgroundColor',null],['summaryTextColor',null],['summaryTextSize',null],['summaryTextWeight',null],
 ['textSource',null],['filterFormula',null],['visibilityRules',null]
];
const REPORT_DESIGN:Array<[string,string,string]>=[
 ['Body','fill','backgroundColor'],['Body','border','borderColor'],['Body','radius','radius'],
 ['Body','shadow','shadow'],['Body','width','width'],['Body','height','height'],['Body','text','labelColor'],
 ['Header','fill','headerBodyColor'],['Header','text','headerTextColor'],['Header','size','headerTextSize'],['Header','bold','headerBold'],
 ['Table','fill','tableBackgroundColor'],['Table','border','tableBorderColor'],['Table','radius','tableRadius'],
 ['Row','border','rowBorderColor'],['Row','height','rowHeight'],['Row','focused','selectedRowColor'],
 ['Row','text','rowLabelColor'],['Row','size','rowTextSize'],['Row','bold','rowBold'],
 ['Summary','fill','summaryBackgroundColor'],['Summary','text','summaryTextColor'],['Summary','size','summaryTextSize'],
 ['Summary','bold','summaryTextWeight']
];
const values=(rows:unknown[][])=>rows.map(row=>'('+row.map(value=>value===null?'NULL'
 :"'"+String(value).replaceAll("'","''")+"'").join(',')+')').join(',\n');

export async function applySmartReportBuilder(client:Query){
 await client.query(`INSERT INTO md_builder_ribbon_components(component_api)
  VALUES ('smart_report_builder') ON CONFLICT(component_api) DO NOTHING`);
 await client.query(`INSERT INTO md_component_definitions(tenant_id,api_name,renderer_key,enabled)
  SELECT t.id,'smart_report_builder','smart-bundled:smart_report_builder',true FROM md_tenants t
  ON CONFLICT(tenant_id,api_name) DO NOTHING`);
 await client.query(`
  WITH specs(component_api,property_key,default_json) AS (VALUES
   ${values(REPORT_RULES.map(([key,def])=>['smart_report_builder',key,def]))})
  INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled,default_value_override)
  SELECT s.component_api,s.property_key,true,s.default_json::jsonb FROM specs s
  JOIN md_builder_shared_properties p ON p.property_key=s.property_key
  JOIN md_builder_ribbon_components c ON c.component_api=s.component_api
  ON CONFLICT(component_api,property_key) DO NOTHING`);
 await client.query(`
  WITH specs(component_api,area,slot_key,property_key) AS (VALUES
   ${values(REPORT_DESIGN.map(row=>['smart_report_builder',...row]))})
  INSERT INTO md_builder_design2_slot_rules(component_api,area,slot_key,property_key)
  SELECT s.component_api,s.area,s.slot_key,s.property_key FROM specs s
  JOIN md_builder_design2_slots d ON d.area=s.area AND d.slot_key=s.slot_key
  JOIN md_builder_ribbon_component_rules r ON r.component_api=s.component_api
   AND r.property_key=s.property_key AND r.enabled=true
  ON CONFLICT(component_api,area,slot_key) DO NOTHING`);
}
