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
