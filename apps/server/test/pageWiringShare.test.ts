import test from 'node:test';
import assert from 'node:assert/strict';
import {shareWiringWithDesktop} from '../src/system-support/page-wiring-share';

test('a dock formula saved on the Custom layout is written to Desktop (where actions live)',async()=>{
 const desktop={draftRevision:4,components:[{id:'dock',properties:{navigatorName:'TestDock',radius:22,
  actionFlows:{dockItem2:{actionType:'Navigate',navigationTargetType:'App Page',navigationPageApiName:'smart_till_dashboard'}}}}]};
 const saves:unknown[]=[];
 const pages={editor:async()=>structuredClone(desktop),
  saveLayoutDraft:async(_t:string,_p:string,variant:string,page:unknown)=>{saves.push([variant,page]);return page;}};
 const db={query:async()=>({rows:[]})};
 const custom={components:[{id:'dock',properties:{navigatorName:'TestDock',radius:8,
  actionFlows:{dockItem2:{actionType:'Formula',formula:'=SCREEN(smart_till_billing_mp, BillingPages, 0)'}}}}]};
 await shareWiringWithDesktop(db as never,pages as never,'t','catalogue','Custom',custom,'u');
 assert.equal(saves.length,1);
 const [variant,page]=saves[0] as [string,{components:{properties:Record<string,unknown>}[]}];
 assert.equal(variant,'Desktop');
 assert.deepEqual(page.components[0].properties.actionFlows,custom.components[0].properties.actionFlows);
 assert.equal(page.components[0].properties.radius,22,'Desktop keeps its own look');
 // Nothing changed: no extra Desktop save. Desktop itself: never.
 saves.length=0;
 await shareWiringWithDesktop(db as never,pages as never,'t','catalogue','Custom',{components:desktop.components},'u');
 await shareWiringWithDesktop(db as never,pages as never,'t','catalogue','Desktop',custom,'u');
 assert.equal(saves.length,0);
 // A layout with its own design (inheritsDesktop false) never writes to Desktop.
 await shareWiringWithDesktop(db as never,pages as never,'t','catalogue','Custom',{...custom,inheritsDesktop:false},'u');
 assert.equal(saves.length,0);
});
