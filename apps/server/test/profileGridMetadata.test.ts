import test from 'node:test';
import assert from 'node:assert/strict';
import {applySmartProfileGrid,PROFILE_IMAGE_SPECS} from '../src/system-support/smart-profile-grid.js';

test('Profile Grid metadata: copies Card Grid rules without buttons, value or footer',async()=>{
 const sql:string[]=[];
 await applySmartProfileGrid({query:async(text:string)=>{sql.push(text);return {rows:[]};}});
 const copy=sql.find(text=>text.includes("WHERE r.component_api='smart_card_grid' AND NOT"))!;
 for(const left of ["LIKE 'customButton%'","LIKE 'cardButton%'","LIKE 'footer%'","='cardValue'"])
  assert.ok(copy.includes(left),left);
 assert.ok(sql.some(text=>text.includes(`('smart_profile_grid','imageShape','"shape:oval"')`)));
 assert.ok(sql.some(text=>text.includes(`('smart_profile_grid','imageIcon','"user-round"')`)));
 // Card Grid gets the new Image settings with no default: unset = unchanged cards.
 assert.ok(sql.some(text=>text.includes("('smart_card_grid','imageShape',NULL)")));
 assert.deepEqual(PROFILE_IMAGE_SPECS.map(spec=>spec[0]),['imageShape','imageIcon','imageIconSize','imageIconColor']);
});
