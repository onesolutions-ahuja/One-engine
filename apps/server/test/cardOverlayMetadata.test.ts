import test from 'node:test';
import assert from 'node:assert/strict';
import {applySmartCardOverlay,CARD_OVERLAY_SPECS} from '../src/system-support/smart-card-overlay.js';

test('Card Grid Overlay metadata: adds overlay placement and three settings, off until set',async()=>{
 const calls:Array<{sql:string;params?:unknown[]}>=[];
 await applySmartCardOverlay({query:async(sql:string,params?:unknown[])=>{calls.push({sql,params});return {rows:[]};}});
 const sql=calls.map(call=>call.sql);
 assert.deepEqual(CARD_OVERLAY_SPECS.map(spec=>spec[0]),['overlayFrosted','overlayBlur','detailsReveal']);
 // "overlay" joins Image Placement once; other components keep their four placements.
 assert.ok(sql.some(text=>text.includes(`choices||'["overlay"]'`)&&text.includes("NOT choices ? 'overlay'")));
 const keep=calls.find(call=>call.sql.includes(`choices_override='["top","left","right","bottom"]'`))!;
 assert.deepEqual(keep.params,[['smart_card_grid','smart_profile_grid']]);
 // Card Grid gets the rules with no default value.
 const rules=sql.find(text=>text.includes('INSERT INTO md_builder_ribbon_component_rules(component_api,property_key,enabled)'))!;
 assert.ok(rules.includes("'smart_card_grid'")&&!rules.includes('default_value_override'));
 // Frosted and Blur are only enabled when the placement is overlay.
 const when=calls.find(call=>call.sql.includes('enabled_when_override'))!;
 assert.ok(when.sql.includes('"in":["overlay"]'));
 assert.deepEqual(when.params,[['overlayFrosted','overlayBlur']]);
 // One Image part cell per setting.
 const cells=calls.find(call=>call.sql.includes('INSERT INTO md_builder_design2_slot_rules'))!;
 assert.deepEqual(cells.params,[['extra_overlayFrosted','extra_overlayBlur','extra_detailsReveal']]);
});
