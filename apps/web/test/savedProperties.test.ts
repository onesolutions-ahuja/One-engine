import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolveComponentProperties,resolvePageComponentProperties}
  from '../src/core/builders/PageBuilder/editor/resolveSavedProperties';
import {fillAppPageDefaults} from '../src/core/builders/PageBuilder/editor/management/fillAppPageDefaults';
import {SMART_CONSTANTS,smartRenderProperties,gridCardWidth}
  from '../src/component-libraries/smart/shared/SmartResolvedProperties.mjs';
import {SAVED_PROPERTY_DEFAULTS,SAVED_PROPERTY_SPECS,SAVED_PROPERTY_COMPONENTS}
  from '../../server/src/system-support/smart-saved-property-defaults';

const fixture=(name:string)=>readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8');
function parseCsv(text:string){
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}
    else if(c==='"')quoted=true;else if(c===','){row.push(cell);cell='';}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);cell='';if(row.length>1||row[0])rows.push(row);row=[];}
    else cell+=c;}
  const [head,...rest]=rows;
  return rest.map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}
const audit=parseCsv(fixture('component-property-audit.csv'));
const detail=parseCsv(fixture('missing-defaults-detail.csv'));
const valueKey=new Map(detail.map(r=>[r.component+'/'+r.property,r.value_key||r.property]));

// The live catalog dump, shaped as /api/metadata/builder-ribbon serves it.
const rows=JSON.parse(fixture('ribbon-catalog.json')) as any[];
const byKey=new Map<string,any>();
for(const r of rows){
  if(!r.enabled)continue;
  const item=byKey.get(r.property_key)??{id:r.property_key,components:[],default:r.default_value??undefined,
    defaultsOverrides:{},valueKeys:{},tab:r.tab,kind:r.control_kind,group:'',label:''};
  item.components.push(r.component_api);
  if(r.default_value_override!==null)item.defaultsOverrides[r.component_api]=r.default_value_override;
  if(r.value_key)item.valueKeys[r.component_api]=r.value_key;
  byKey.set(r.property_key,item);
}
const catalog={components:[...new Set(rows.map(r=>r.component_api))],properties:[...byKey.values()]} as never;
const library=[] as never;
const position={x:10,y:20,width:300,height:120};
const libraries=readdirSync(new URL('../src/component-libraries',import.meta.url)).filter(n=>n.startsWith('smart_')).sort();
const plain=(value:unknown):boolean=>value===null||['string','number','boolean'].includes(typeof value)
  ||(Array.isArray(value)&&value.every(plain));

test('the audit covers the 31 Smart components',()=>{
  assert.equal(libraries.length,31);
  assert.deepEqual([...new Set(audit.map(r=>r.component).filter(c=>c.startsWith('smart_')))].sort(),libraries);
});

for(const component of libraries){
  const expected=audit.filter(r=>r.component===component).map(r=>valueKey.get(r.component+'/'+r.property)??r.property);
  for(const [name,cat] of [['no catalog',null],['live catalog',catalog]] as const)
  test(component+' ('+name+'): every audited property is saved as a plain value',()=>{
    const out=resolveComponentProperties('Custom:'+component,{},position,'Desktop',library,cat);
    for(const key of expected){
      assert.ok(Object.prototype.hasOwnProperty.call(out,key),key+' is missing');
      assert.notEqual(out[key],undefined,key+' is undefined');
      assert.ok(plain(out[key]),key+' is not a plain value: '+JSON.stringify(out[key]));
    }
    for(const [key,value] of Object.entries(out))
      if(key!=='derivedProperties'&&!plain(value))assert.fail(key+' is not plain');
    // Saving again changes nothing.
    assert.equal(resolveComponentProperties('Custom:'+component,out,position,'Desktop',library,cat),out);
  });
}

test('the 20 properties missing from the catalog are in the migration and in the resolver',()=>{
  const shared=audit.filter(r=>r.component.startsWith('(smart_*')).map(r=>r.property).sort();
  assert.equal(shared.length,20);
  assert.deepEqual(SAVED_PROPERTY_SPECS.map(s=>s[0]).sort(),shared);
  assert.deepEqual(Object.keys(SAVED_PROPERTY_COMPONENTS).sort(),shared);
  for(const [key,components] of Object.entries(SAVED_PROPERTY_COMPONENTS))for(const api of components){
    const out=resolveComponentProperties('Custom:'+api,{},position,'Desktop',library,null);
    assert.ok(key in out,api+' lacks '+key);
  }
});
test('catalog defaults in the migration are the ones the resolver writes',()=>{
  assert.deepEqual(SAVED_PROPERTY_DEFAULTS,SMART_CONSTANTS);
});

test('image on top: image width is the card width, typed or default; changed card width follows on the next save',()=>{
  const first=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'top',cardBodyWidth:100},position,'Desktop',library,null);
  assert.equal(first.imageWidth,100);
  assert.equal(typeof first.imageWidth,'number');
  const changed=resolveComponentProperties('Custom:smart_card_grid',{...first,cardBodyWidth:150},position,'Desktop',library,null);
  assert.equal(changed.imageWidth,150);
  const none=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'top'},position,'Desktop',library,null);
  assert.equal(none.imageWidth,gridCardWidth({},'smart_card_grid'));
  assert.equal(none.imageWidth,189);
});
test('image left/right: a typed width is kept; a typed value is never replaced; nothing typed stays blank (open question)',()=>{
  const typed=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'left',imageWidth:90,cardBodyWidth:100},position,'Desktop',library,null);
  assert.equal(typed.imageWidth,90);
  const again=resolveComponentProperties('Custom:smart_card_grid',{...typed,cardBodyWidth:150},position,'Desktop',library,null);
  assert.equal(again.imageWidth,90);
  const empty=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'right'},position,'Desktop',library,null);
  assert.equal(empty.imageWidth,'');
  assert.equal(resolveComponentProperties('Custom:smart_id_card',{},position,'Desktop',library,null).imagePlacement,'left');
});
test('standalone image: width follows the component width of the layout',()=>{
  const desktop=resolveComponentProperties('Custom:smart_image',{},{x:0,y:0,width:400,height:200},'Desktop',library,null);
  const mobile=resolveComponentProperties('Custom:smart_image',{},{x:0,y:0,width:150,height:200},'Mobile',library,null);
  assert.equal(desktop.imageWidth,400);assert.equal(mobile.imageWidth,150);
  assert.equal(mobile.width,150);assert.equal(mobile.height,200);
});
test('formulas and typed values stay exactly as they are',()=>{
  const out=resolveComponentProperties('Custom:smart_card_grid',
    {textSource:'=FORMAT(@Product.Name)',badgeText:'@Product.Tag',cardBodyWidth:0},position,'Desktop',library,null);
  assert.equal(out.textSource,'=FORMAT(@Product.Name)');assert.equal(out.badgeText,'@Product.Tag');
  assert.equal(out.cardBodyWidth,0);
});
test('the builder draws only what was typed: saved final values change nothing on screen',()=>{
  const typed={imagePlacement:'top',cardBodyWidth:100,label:'x'};
  const saved=resolveComponentProperties('Custom:smart_card_grid',typed,position,'Desktop',library,null);
  const drawn=smartRenderProperties(saved) as Record<string,unknown>;
  assert.ok(!('derivedProperties' in drawn));
  assert.ok(!('imageWidth' in drawn));
  assert.equal(drawn.cardBodyWidth,100);
  // A value typed after saving counts.
  assert.equal((smartRenderProperties({...saved,imageWidth:70}) as Record<string,unknown>).imageWidth,70);
});
test('other component types are untouched',()=>{
  const props={content:''};
  assert.equal(resolveComponentProperties('Rich Text',props,undefined,'Desktop',library,null),props);
});

test('Save and Publish write every page and every layout, not only the edited ones',async()=>{
  const component=(id:string,width:number)=>({id,type:'Custom:smart_image',label:id,properties:{},position:{x:0,y:0,width,height:50}});
  const layout=(name:string,variant:string,width:number)=>({apiName:name,label:name,layoutVariant:variant,draftRevision:1,components:[component('c',width)]});
  const store=new Map<string,any>([
    ['A/Desktop',layout('A','Desktop',400)],['A/Mobile',layout('A','Mobile',120)],
    ['B/Desktop',layout('B','Desktop',300)],['B/Custom',layout('B','Custom',200)]]);
  const puts:string[]=[];
  const request=(async(path:string,init?:RequestInit)=>{
    const [,name,variant,end]=path.match(/^\/metadata\/pages\/([^/]+)\/layouts\/([^/]+)\/(editor|draft)$/)!;
    const key=name+'/'+variant;
    if(end==='editor')return {page:structuredClone(store.get(key))};
    puts.push(key);store.set(key,JSON.parse(String(init?.body)));return {page:store.get(key)};
  }) as never;
  const summary=(apiName:string,primary:string,authored:string[])=>({apiName,primary,
    layouts:['Desktop','Custom','Tablet','Mobile'].map(variant=>({variant,components:1,authored:variant==='Desktop'||authored.includes(variant),
      published:true,updatedAt:null}))}) as never;
  const summaries=new Map<string,never>([['A',summary('A','Desktop',['Mobile'])],['B',summary('B','Desktop',['Custom'])]]);
  const result=await fillAppPageDefaults(request,['A','B'],summaries,library,null);
  assert.deepEqual(result.failed,[]);
  assert.deepEqual([...puts].sort(),['A/Desktop','A/Mobile','B/Custom','B/Desktop']);
  assert.equal(store.get('A/Mobile').components[0].properties.imageWidth,120);
  assert.equal(store.get('B/Custom').components[0].properties.width,200);
  // Saved again with nothing changed: nothing is written.
  puts.length=0;
  await fillAppPageDefaults(request,['A','B'],summaries,library,null);
  assert.deepEqual(puts,[]);
});
test('page helper returns the same components when nothing changes',()=>{
  const once=resolvePageComponentProperties([{id:'1',type:'Custom:smart_label',label:'L',properties:{},visible:true}] as never,'Desktop',library,null);
  const again=resolvePageComponentProperties(once,'Desktop',library,null);
  assert.ok(again.every((item,index)=>item===once[index]));
});
