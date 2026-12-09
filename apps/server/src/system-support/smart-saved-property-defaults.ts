/** Saved-property defaults: the 20 properties the Smart code reads but the catalog did not list, and the
 * catalog defaults for values the Smart code has always used when nothing is typed.
 * Upgrade-safe SQL metadata (additive, idempotent, runs on every start). No tenant page or saved
 * component property is rewritten. The values are the same ones the Page Builder resolver writes on
 * Save and Publish (apps/web/.../SmartResolvedProperties.mjs); a web test keeps the two equal. */
import {addSharedProperties,type Query,type Spec} from './smart-chart.js';

/** [property_key,label,tab,group,kind,default json|null,choices json,min,max] */
export const SAVED_PROPERTY_SPECS:Spec[]=[
 ['badgeShadow','Badge shadow','Design2','Badge','shadow',null,'["none","small","medium","large"]',null,null],
 ['badgeWrapText','Badge wrap','Design2','Badge','boolean',null,'[]',null,null],
 ['calendarShadowColor','Calendar shadow colour','Design2','Others','color',null,'[]',null,null],
 ['cardMinWidth','Card minimum width','Design2','Card Body','number',null,'[]',96,1200],
 ['cardWidth','Card width (minimum)','Design2','Card Body','number',null,'[]',96,1200],
 ['currencyCode','Currency code','Design2','Others','choice',null,'[]',null,null],
 ['customButton1Visible','Button 1 visible','Design2','Button','boolean',null,'[]',null,null],
 ['customButton2Visible','Button 2 visible','Design2','Button 2','boolean',null,'[]',null,null],
 ['displayMode','Display mode','Design2','Others','choice',null,'[]',null,null],
 ['emptySubtitle','Empty subtitle','Design2','Others','expression',null,'[]',null,null],
 ['emptyText','Empty text','Design2','Others','expression',null,'[]',null,null],
 ['iconId','Icon','Design2','Others','choice',null,'[]',null,null],
 ['imageRadius','Image radius','Design2','Image','number',null,'[]',0,600],
 ['imageShadow','Image shadow','Design2','Image','shadow',null,'["none","small","medium","large"]',null,null],
 ['imageSourceMode','Image source mode','Design2','Image','choice',null,'[]',null,null],
 ['qtyDecreaseVisible','Minus visible','Design2','Button','boolean',null,'[]',null,null],
 ['qtyIncreaseVisible','Plus visible','Design2','Button','boolean',null,'[]',null,null],
 ['rowShadow','Row shadow','Design2','Row','shadow',null,'["none","small","medium","large"]',null,null],
 ['searchMinChars','Minimum characters','Design2','Others','number',null,'[]',1,20],
 ['selectedTextColor','Selected text colour','Design2','Focused','color',null,'[]',null,null]
];

/** Which components read each of the 20 (a rule row per component). */
export const SAVED_PROPERTY_COMPONENTS:Record<string,string[]>={
 badgeShadow:['smart_card_grid', 'smart_id_card', 'smart_profile_grid', 'smart_image'],
 badgeWrapText:['smart_card_grid', 'smart_id_card', 'smart_profile_grid', 'smart_image'],
 calendarShadowColor:['smart_calendar'],
 cardMinWidth:['smart_card_grid', 'smart_id_card', 'smart_profile_grid'],
 cardWidth:['smart_card_grid', 'smart_id_card', 'smart_profile_grid'],
 currencyCode:['smart_cart'],
 customButton1Visible:['smart_card_grid', 'smart_cart'],
 customButton2Visible:['smart_card_grid', 'smart_cart'],
 displayMode:['smart_textbox'],
 emptySubtitle:['smart_cart', 'smart_table'],
 emptyText:['smart_cart', 'smart_table', 'smart_ticket_board'],
 iconId:['smart_icon', 'smart_spacemap'],
 imageRadius:['smart_card_grid', 'smart_id_card', 'smart_profile_grid', 'smart_image', 'smart_cart'],
 imageShadow:['smart_card_grid', 'smart_id_card', 'smart_profile_grid', 'smart_image', 'smart_cart'],
 imageSourceMode:['smart_card_grid', 'smart_id_card', 'smart_profile_grid', 'smart_image'],
 qtyDecreaseVisible:['smart_cart'],
 qtyIncreaseVisible:['smart_cart'],
 rowShadow:['smart_cart', 'smart_table'],
 searchMinChars:['smart_search'],
 selectedTextColor:['smart_tabs', 'smart_navigation']
};

/** Defaults used when nothing is typed: component -> property -> value. Generated from SMART_CONSTANTS. */
export const SAVED_PROPERTY_DEFAULTS:Record<string,Record<string,unknown>>={
 smart_card_grid:{'badgeAlignment': 'image-top-right', 'badgeBodyColor': '#007aff', 'shadow': 'none', 'imageIconColor': '#FFFFFF', 'customButton1Visible': true, 'customButton2Visible': true},
 smart_id_card:{'badgeAlignment': 'image-top-right', 'badgeBodyColor': '#007aff', 'shadow': 'none', 'imageIconColor': '#FFFFFF'},
 smart_profile_grid:{'badgeAlignment': 'image-top-right', 'badgeBodyColor': '#007aff', 'shadow': 'none'},
 smart_image:{'badgeAlignment': 'image-top-right', 'badgeBodyColor': '#007aff', 'shadow': 'none'},
 smart_cart:{'currencyCode': 'GBP', 'emptyText': 'No items yet', 'emptySubtitle': 'Tap a product to add it to the sale.', 'selectedRowColor': '#f2f7ff', 'rowLabelColor': '#263b56', 'summaryBackgroundColor': '#f7f9fc', 'summaryTextColor': '#52657d', 'summary2TextColor': '#1c3558', 'tableBackgroundColor': '#fff', 'customButton1Visible': true, 'customButton2Visible': true, 'qtyIncreaseVisible': true, 'qtyDecreaseVisible': true, 'customButton1Label': 'Custom Button 1', 'customButton2Label': 'Custom Button 2'},
 smart_table:{'emptyText': 'No records found', 'emptySubtitle': 'Try changing the filters or add a new record.'},
 smart_ticket_board:{'emptyText': 'No open tickets'},
 smart_tabs:{'tabColor': '#fff', 'selectedTabColor': '#007aff', 'shadow': 'none'},
 smart_numpad:{'numpadKeyBorderColor': '#cbd5e1', 'numpadKeyTextColor': '#0f172a'},
 smart_keyboard:{'numpadKeyTextColor': '#000', 'customButton1Fill': '#abb0ba', 'customButton3Fill': '#007aff', 'customButton3TextColor': '#fff'},
 smart_search:{'searchMinChars': 3}
};

export async function applySmartSavedPropertyDefaults(client:Query){
 await addSharedProperties(client,SAVED_PROPERTY_SPECS);
 // The 20 properties become catalog rules of the components that read them. Enabled, so their defaults
 // are served; no Design 2 cell is added, so no new control appears on the ribbon.
 for(const [key,components] of Object.entries(SAVED_PROPERTY_COMPONENTS))for(const api of components){
  const value=SAVED_PROPERTY_DEFAULTS[api]?.[key];
  await client.query(`INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled,default_value_override)
   SELECT c.component_api,p.property_key,true,$3::jsonb
   FROM md_builder_ribbon_components c JOIN md_builder_shared_properties p ON p.property_key=$2
   WHERE c.component_api=$1
   ON CONFLICT(component_api,property_key) DO UPDATE SET
    default_value_override=COALESCE(md_builder_ribbon_component_rules.default_value_override,EXCLUDED.default_value_override)`,
   [api,key,value===undefined?null:JSON.stringify(value)]);
 }
 // Every other value the code has always used: written to rules that exist, only where no default is set.
 for(const [api,defaults] of Object.entries(SAVED_PROPERTY_DEFAULTS))for(const [key,value] of Object.entries(defaults)){
  if(SAVED_PROPERTY_COMPONENTS[key]?.includes(api))continue;
  await client.query(`UPDATE md_builder_ribbon_component_rules r SET default_value_override=$3::jsonb
   FROM md_builder_shared_properties p
   WHERE r.component_api=$1 AND r.property_key=$2 AND p.property_key=r.property_key
    AND r.default_value_override IS NULL AND p.default_value IS NULL`,[api,key,JSON.stringify(value)]);
 }
}
