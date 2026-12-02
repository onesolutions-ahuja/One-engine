import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {canvasResizeOverlayGeometry} from '../src/core/builders/PageBuilder/canvasResizeOverlayGeometry';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
const rect=(left:number,top:number,width:number,height:number)=>
 ({left,top,width,height,right:left+width,bottom:top+height});
const viewport=rect(300,50,400,600);
const screen={width:1200,height:800};

test('a short item (low zoom or small height) keeps its resize corners',()=>{
 const short=canvasResizeOverlayGeometry(rect(350,90,48,6),viewport,screen);
 const edges=short.points.map(p=>p.edge).sort();
 for(const corner of ['ne','nw','se','sw'])assert.ok(edges.includes(corner as never),corner);
 // Middle grips would cover the corners on a tiny box.
 assert.ok(!edges.includes('e')&&!edges.includes('w'));
 assert.ok(edges.includes('n')&&edges.includes('s'),'wide enough for top/bottom grips');
 const tiny=canvasResizeOverlayGeometry(rect(350,90,20,6),viewport,screen).points.map(p=>p.edge);
 assert.deepEqual(tiny.sort(),['ne','nw','se','sw']);
 const normal=canvasResizeOverlayGeometry(rect(350,90,200,100),viewport,screen);
 assert.equal(normal.points.length,8);
 const hidden=canvasResizeOverlayGeometry(rect(10,90,40,40),viewport,screen);
 assert.equal(hidden.points.length,0,'fully outside the editor: no grips');
});

test('resize always finishes even if the grip disappears mid-drag',()=>{
 const gestures=read('core/builders/PageBuilder/editor/canvas/useCanvasGestures.tsx');
 assert.match(gestures,/window\.addEventListener\('pointerup',onWindowEnd,true\)/);
 assert.match(gestures,/event\.type === 'lostpointercapture'\) return/);
 assert.match(gestures,/start\.detach\?\.\(\)/);
});

test('move edges and frame keep their screen size at any zoom and never collapse',()=>{
 const css=read('core/builders/PageBuilder/SmartCanvasHandles.css');
 assert.match(css,/\.move-edge-e\{[^}]*top:min\(calc\(18px \* var\(--canvas-inverse-scale,1\)\),25%\)/);
 assert.match(css,/border:calc\(1px \* var\(--canvas-inverse-scale,1\)\) solid/);
 const stage=read('core/builders/PageBuilder/editor/canvas/PageCanvasStage.tsx');
 assert.match(stage,/'--canvas-inverse-scale'/);
});

test('data field button sits outside the item, not over it',()=>{
 const icons=read('core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 assert.match(icons,/roomRight\?hostRect\.right\+12/);
 assert.doesNotMatch(icons,/hostRect\.right-30/);
});

test('page value choices are worked out once per components list, in the same order as before',async()=>{
 const {pageStateChoices}=await import('../src/core/builders/PageBuilder/pageStateChoices');
 const components=[
  {id:'b',type:'Custom:smart_button',properties:{navigatorName:'Zeta',actionFlows:{click:{actionType:'PageState',stateKey:'total'}}}},
  {id:'a',type:'Custom:smart_text',properties:{navigatorName:'alpha'}}
 ];
 const first=pageStateChoices(components);
 assert.equal(pageStateChoices(components),first,'same list object for the same components (no re-sort per draw)');
 const labels=first.map(item=>item.label);
 assert.deepEqual(labels,[...labels].sort((x,y)=>x.localeCompare(y)));
 assert.notEqual(pageStateChoices([...components]),first,'a changed page is worked out again');
});

test('click/select speed: ribbon and canvas skip repeated work',()=>{
 const ribbon=read('core/builders/PageBuilder/SmartRibbon.tsx');
 assert.match(ribbon,/const pageCollections=pageCollectionIndex\(pageComponents\)/);
 assert.match(ribbon,/const definitionIndex=definitionById\(definitions\)/);
 assert.doesNotMatch(ribbon,/definitions\.find\(p=>p\.id===condition\.property\)/);
 const canvas=read('core/builders/PageBuilder/editor/canvas/createPageCanvasRenderer.tsx');
 assert.match(canvas,/shownTabId && child\.id !== shownTabId \? null/);
 const list=read('core/builders/PageBuilder/editor/management/usePageManagement.tsx');
 assert.match(list,/const visiblePages = useMemo\(/);
});

test('drag speed: one draw per frame, layout read before the move, chrome paused while moving',()=>{
 const gestures=read('core/builders/PageBuilder/editor/canvas/useCanvasGestures.tsx');
 assert.match(gestures,/if\(!start\.frame\)start\.frame=window\.requestAnimationFrame/);
 assert.match(gestures,/if\(!cancelled&&start\.dragging\)drawCanvasMove\(start,event\.clientX,event\.clientY\)/);
 assert.doesNotMatch(gestures,/box=start\.element\.getBoundingClientRect\(\)/);
 assert.match(gestures,/scale:fitCanvas\?fitScale:canvasZoom\/100,enabled/,'group move follows the canvas zoom');
 for(const file of ['CanvasFloatingActions.tsx','CanvasFloatingResizeHandles.tsx'])
  assert.match(read('core/builders/PageBuilder/'+file),/event\.buttons&&!document\.body\.dataset\.canvasMoving/);
 const icons=read('core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 assert.match(icons,/document\.body\.dataset\.canvasMoving\|\|document\.body\.dataset\.canvasResizing\)return/);
 assert.match(icons,/window\.addEventListener\('pointerup',schedule,true\)/);
});

test('data icons: screen-size layer, outside small shapes, never under other layers',()=>{
 const icons=read('core/builders/PageBuilder/CanvasDataBindingIcons.tsx');
 assert.match(icons,/className="canvas-data-icon-layer"/);
 assert.match(icons,/const pos=small\?outside\(box,anchor,view,next\)/);
 const css=read('core/builders/PageBuilder/CanvasDataBindingIcons.css');
 assert.match(css,/\.canvas-data-icon-layer\{position:fixed;inset:0;z-index:14010/);
 const workspace=read('core/builders/PageBuilder/PageBuilderCanvasWorkspace.css');
 assert.match(workspace,/width:calc\(12px \* var\(--canvas-inverse-scale,1\)\)/,'group grips keep their size at any zoom');
});
