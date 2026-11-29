import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mediaWidthStep,resizeMediaImage,clearMediaResizeCache} from '../../server/src/system-support/media-resize';
import {mediaWidthStep as browserStep,requestPageMediaAsset,setPageMediaBlobReader} from '../src/core/pages/PageRuntime/pageMediaAssetCoalescer';

const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const key={tenantId:'t1',id:'11111111-1111-4111-8111-111111111111',checksum:'abc'};
let sharp:any=null;
try{sharp=(await import('sharp' as string)).default;}catch{sharp=null;}

test('requested widths round UP to the allowed steps; none = original',()=>{
 for(const step of [mediaWidthStep,browserStep]){
  assert.equal(step(undefined),undefined);
  assert.equal(step(0),undefined);
  assert.equal(step(-5),undefined);
  assert.equal(step(1),64);
  assert.equal(step(64),64);
  assert.equal(step(65),128);
  assert.equal(step(240),256);
  assert.equal(step(1025),1600);
  assert.equal(step(5000),1600);
 }
 assert.equal(mediaWidthStep('300'),384);
 assert.equal(mediaWidthStep('abc'),undefined);
 assert.equal(mediaWidthStep(''),undefined);
});

test('GIF and unknown types return the original bytes',async()=>{
 const gif={contentType:'image/gif',content:Buffer.from('GIF89a-not-really')};
 assert.equal(await resizeMediaImage(key,gif,128),gif);
 const png={contentType:'image/png',content:Buffer.from('x')};
 assert.equal(await resizeMediaImage(key,png,undefined),png);
});

test('a wide PNG becomes a smaller WebP; a narrow one stays original',{skip:!sharp&&'sharp not installed'},async()=>{
 clearMediaResizeCache();
 const noisy=Buffer.alloc(800*400*3);
 for(let i=0;i<noisy.length;i++)noisy[i]=(i*7919)%251;
 const content:Buffer=await sharp(noisy,{raw:{width:800,height:400,channels:3}}).png().toBuffer();
 const png={contentType:'image/png',content};
 const small=await resizeMediaImage(key,png,256);
 assert.equal(small.contentType,'image/webp');
 const meta=await sharp(small.content).metadata();
 assert.equal(meta.width,256);
 assert.equal(meta.height,128,'keeps the aspect ratio');
 assert.ok(small.content.length<content.length);
 assert.equal(await resizeMediaImage(key,png,256),small,'second read comes from the cache');
 assert.equal(await resizeMediaImage(key,png,1024),png,'never enlarges: original is narrower');
 const broken={contentType:'image/png',content:Buffer.from('not a png')};
 assert.equal(await resizeMediaImage({...key,checksum:'bad'},broken,128),broken,'errors return the original');
});

test('browser asks the raw route for ?w= and caches each width separately',async()=>{
 const paths:string[]=[];
 setPageMediaBlobReader(async path=>{paths.push(path);return new Blob(['x'],{type:'image/webp'});});
 try{
  const request=(async()=>{throw Error('JSON route not expected');}) as any;
  const id='22222222-2222-4222-8222-222222222222';
  await requestPageMediaAsset(request,id,'token',200);
  await requestPageMediaAsset(request,id,'token',250);
  await requestPageMediaAsset(request,id,'token');
  assert.deepEqual(paths,['/media-assets/'+id+'/raw?w=256','/media-assets/'+id+'/raw']);
 }finally{setPageMediaBlobReader(null);}
});

test('route, components and callers pass the width through',()=>{
 const server=read('../../server/src/system-support/server.ts');
 assert.match(server,/mediaWidthStep\(req\.query\.w\)/);
 assert.match(server,/\(width\?'-w'\+width:''\)/);
 const image=read('../src/component-libraries/shared/TenantImage.jsx');
 assert.match(image,/export function useTenantImageSource\(src,loadAsset,width\)/);
 assert.match(image,/useTenantImageWidth\(\)/);
 assert.match(read('../src/component-libraries/smart/shared/SmartRuntime.jsx'),/useTenantImageSource\(src,loadAsset,width\)/);
 for(const path of ['../src/core/pages/PageRuntime/pageRuntimeViews.tsx',
  '../src/core/pages/PageCompiler/CompiledPageRuntime.tsx',
  '../src/core/pages/MetadataBoundPageComponent/MetadataBoundPageComponent.tsx'])
  assert.match(read(path),/getAccessToken\(\)\?\?'',width\)/,path);
 assert.match(read('../../server/package.json'),/"sharp": "\^0\.35\.4"/);
});
