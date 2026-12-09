import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolveComponentProperties,resolvePageComponentProperties}
  from '../src/core/builders/PageBuilder/editor/resolveSavedProperties';
import {fillAppPageDefaults} from '../src/core/builders/PageBuilder/editor/management/fillAppPageDefaults';
import {SMART_CONSTANTS,smartRenderProperties,smartPropertyPlan,gridCardWidth}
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
  for(const [name,cat] of [['live catalog',catalog]] as const)
  test(component+' ('+name+'): every audited property is saved as a plain value',()=>{
    const out=resolveComponentProperties('Custom:'+component,{},position,'Desktop',library,cat);
    for(const key of expected){
      assert.ok(Object.prototype.hasOwnProperty.call(out,key),key+' is missing');
      assert.notEqual(out[key],undefined,key+' is undefined');
      assert.ok(plain(out[key]),key+' is not a plain value: '+JSON.stringify(out[key]));
    }
    for(const [key,value] of Object.entries(out))
      if(!plain(value))assert.fail(key+' is not plain');
    // No design property is blank: everything that is not a formula or a data binding has its value.
    const blank=Object.entries(smartPropertyPlan(component)).filter(([key,[,control]])=>control!=='data'&&out[key]==='').map(([key])=>key);
    assert.deepEqual(blank,[],component+' has blank design properties');
    assert.equal('derivedProperties' in out,false);
    // Saving again changes nothing.
    assert.equal(resolveComponentProperties('Custom:'+component,out,position,'Desktop',library,cat),out);
  });
}

test('without the catalog nothing is worked out (no guessed card counts or sizes)',()=>{
  const out=resolveComponentProperties('Custom:smart_card_grid',{},position,'Desktop',library,null);
  assert.equal('cardsPerRow' in out,false);
});
test('the 20 properties missing from the catalog are in the migration and in the resolver',()=>{
  const shared=audit.filter(r=>r.component.startsWith('(smart_*')).map(r=>r.property).sort();
  assert.equal(shared.length,20);
  assert.deepEqual(SAVED_PROPERTY_SPECS.map(s=>s[0]).sort(),shared);
  assert.deepEqual(Object.keys(SAVED_PROPERTY_COMPONENTS).sort(),shared);
  for(const [key,components] of Object.entries(SAVED_PROPERTY_COMPONENTS))for(const api of components){
    const out=resolveComponentProperties('Custom:'+api,{},position,'Desktop',library,catalog);
    assert.ok(key in out,api+' lacks '+key);
  }
});
test('catalog defaults in the migration are the ones the resolver writes',()=>{
  assert.deepEqual(SAVED_PROPERTY_DEFAULTS,SMART_CONSTANTS);
});

test('image on top: image width is the card width, typed or default; changed card width follows on the next save',()=>{
  const first=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'top',cardBodyWidth:100},position,'Desktop',library,catalog);
  assert.equal(first.imageWidth,100);
  assert.equal(typeof first.imageWidth,'number');
  const changed=resolveComponentProperties('Custom:smart_card_grid',{...first,cardBodyWidth:150},position,'Desktop',library,catalog);
  assert.equal(changed.imageWidth,150);
  const none=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'top'},position,'Desktop',library,catalog);
  assert.equal(none.imageWidth,gridCardWidth({},'smart_card_grid'));
  assert.equal(none.imageWidth,189);
});
test('image left/right: a typed width is kept; nothing typed gives the px of the 50/50 split',()=>{
  const typed=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'left',imageWidth:90,cardBodyWidth:100},position,'Desktop',library,catalog);
  assert.equal(typed.imageWidth,90);
  const again=resolveComponentProperties('Custom:smart_card_grid',{...typed,cardBodyWidth:150},position,'Desktop',library,catalog);
  assert.equal(again.imageWidth,90);
  const split=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'right',cardBodyWidth:200},position,'Desktop',library,catalog);
  assert.equal(split.imageWidth,100);
  assert.equal(resolveComponentProperties('Custom:smart_id_card',{},position,'Desktop',library,catalog).imagePlacement,'left');
  const image=resolveComponentProperties('Custom:smart_image',{imagePlacement:'left'},{x:0,y:0,width:400,height:200},'Desktop',library,catalog);
  assert.equal(image.imageWidth,200);
});
test('standalone image: width follows the component width of the layout',()=>{
  const desktop=resolveComponentProperties('Custom:smart_image',{},{x:0,y:0,width:400,height:200},'Desktop',library,catalog);
  const mobile=resolveComponentProperties('Custom:smart_image',{},{x:0,y:0,width:150,height:200},'Mobile',library,catalog);
  assert.equal(desktop.imageWidth,400);assert.equal(mobile.imageWidth,150);
  assert.equal(mobile.width,150);assert.equal(mobile.height,200);
});
test('formulas and typed values stay exactly as they are',()=>{
  const out=resolveComponentProperties('Custom:smart_card_grid',
    {textSource:'=FORMAT(@Product.Name)',badgeText:'@Product.Tag',cardBodyWidth:0},position,'Desktop',library,catalog);
  assert.equal(out.textSource,'=FORMAT(@Product.Name)');assert.equal(out.badgeText,'@Product.Tag');
  assert.equal(out.cardBodyWidth,0);
});
test('the builder draws as before: a saved value equal to the default of an unset property is dropped',()=>{
  const saved=resolveComponentProperties('Custom:smart_card_grid',{imagePlacement:'top',cardBodyWidth:100,label:'x'},position,'Desktop',library,catalog);
  const drawn=smartRenderProperties({...saved,kind:'smart_card_grid',kind:'smart_card_grid'}) as Record<string,unknown>;
  assert.ok(!('imageWidth' in drawn));
  assert.ok(!('headerAlignment' in drawn));
  assert.equal(drawn.cardBodyWidth,100);
  assert.equal((smartRenderProperties({...saved,kind:'smart_card_grid',imageWidth:70}) as Record<string,unknown>).imageWidth,70);
  assert.equal((smartRenderProperties({...saved,kind:'smart_card_grid',borderColor:'#ff0000'}) as Record<string,unknown>).borderColor,'#ff0000');
  // A card size that is only the grid's own size follows Cards per row again; a typed size stays.
  const auto=resolveComponentProperties('Custom:smart_card_grid',{},position,'Desktop',library,catalog);
  assert.ok(!('cardBodyWidth' in (smartRenderProperties({...auto,kind:'smart_card_grid',cardsPerRow:2}) as Record<string,unknown>)));
});
test('other component types are untouched',()=>{
  const props={content:''};
  assert.equal(resolveComponentProperties('Rich Text',props,undefined,'Desktop',library,catalog),props);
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
  const result=await fillAppPageDefaults(request,['A','B'],summaries,library,catalog);
  assert.deepEqual(result.failed,[]);
  assert.deepEqual([...puts].sort(),['A/Desktop','A/Mobile','B/Custom','B/Desktop']);
  assert.equal(store.get('A/Mobile').components[0].properties.imageWidth,120);
  assert.equal(store.get('B/Custom').components[0].properties.width,200);
  // Saved again with nothing changed: nothing is written.
  puts.length=0;
  await fillAppPageDefaults(request,['A','B'],summaries,library,catalog);
  assert.deepEqual(puts,[]);
});
test('page helper returns the same components when nothing changes',()=>{
  const once=resolvePageComponentProperties([{id:'1',type:'Custom:smart_label',label:'L',properties:{},visible:true}] as never,'Desktop',library,catalog);
  const again=resolvePageComponentProperties(once,'Desktop',library,catalog);
  assert.ok(again.every((item,index)=>item===once[index]));
});

test('values that follow another setting are worked out again on every save; typed values stay fixed',()=>{
  const kind='Custom:smart_card_grid';
  const first=resolveComponentProperties(kind,{labelAlignment:'left'},position,'Desktop',library,catalog);
  assert.equal(first.headerAlignment,'left');
  // The user changes Label Alignment: the saved header alignment (it only followed) moves with it.
  const second=resolveComponentProperties(kind,{...first,labelAlignment:'right'},position,'Desktop',library,catalog,first);
  assert.equal(second.headerAlignment,'right');
  // A header alignment that was typed stays.
  const typed=resolveComponentProperties(kind,{...first,headerAlignment:'center'},position,'Desktop',library,catalog,first);
  const typedThen=resolveComponentProperties(kind,{...typed,labelAlignment:'right'},position,'Desktop',library,catalog,typed);
  assert.equal(typedThen.headerAlignment,'center');
  // A card width that only followed Cards per row moves with it; a typed one does not.
  const columns=resolveComponentProperties(kind,{cardsPerRow:2},position,'Desktop',library,catalog);
  const more=resolveComponentProperties(kind,{...columns,cardsPerRow:4},position,'Desktop',library,catalog,columns);
  assert.notEqual(more.cardBodyWidth,columns.cardBodyWidth);
  const fixed=resolveComponentProperties(kind,{...columns,cardBodyWidth:222},position,'Desktop',library,catalog,columns);
  assert.equal(resolveComponentProperties(kind,{...fixed,cardsPerRow:4},position,'Desktop',library,catalog,fixed).cardBodyWidth,222);
});

test('defaults are what the CSS and the components draw, not general guesses',()=>{
  const value=(component:string,key:string,props:Record<string,unknown>={})=>
    resolveComponentProperties('Custom:'+component,props,position,'Desktop',library,catalog)[key];
  // smart_cart/SmartComponent.css and SmartCart.jsx
  assert.equal(value('smart_cart','headerBodyColor'),'#255d9d');
  assert.equal(value('smart_cart','cartColumn1HeaderTextColor'),'#6b7a8e');
  assert.equal(value('smart_cart','footerBorderColor'),'#dce4ee');
  assert.equal(value('smart_cart','qtyIncreaseBorderColor'),'#bdccdc');
  // smart_table: iOS defaults in SmartTable.jsx / smart-ios.css
  assert.equal(value('smart_table','headerBodyColor'),'#f9f9fb');
  assert.equal(value('smart_table','headerTextColor'),'#6e6e73');
  assert.equal(value('smart_table','customButton1Fill'),'rgba(118, 118, 128, 0.12)');
  // card parts: smart.css (.smart-card-description colour, .smart-card-footer space-between, 0.85em / 1.2em text)
  assert.equal(value('smart_card_grid','supportingTextColor'),'#667085');
  assert.equal(value('smart_card_grid','footerAlignment'),'space-between');
  assert.equal(value('smart_card_grid','supportingTextSize'),13.6);
  assert.equal(value('smart_card_grid','footerTextSize'),19.2);
  // smart-ios.css and the component code
  assert.equal(value('smart_search','backgroundColor'),'#e9e9ee');
  assert.equal(value('smart_tabs','backgroundColor'),'rgba(118, 118, 128, 0.12)');
  assert.equal(value('smart_ticket_board','badgeBodyColor'),'#1c1c1e');
  assert.equal(value('smart_numpad','headerAlignment'),'right');
  // No design property of any component keeps one of the old general guesses where the code says otherwise.
  assert.equal(value('smart_textbox','headerBodyColor'),'#ffffff');
  assert.equal(value('smart_toggle','backgroundColor'),'#34c759');
});

test('a button with an icon and no label alignment stays blank: no stored value draws that look',()=>{
  const out=resolveComponentProperties('Custom:smart_button',{shapeId:'arrow-right'},position,'Desktop',library,catalog);
  assert.equal(out.labelAlignment,'');
  const plainButton=resolveComponentProperties('Custom:smart_button',{},position,'Desktop',library,catalog);
  assert.equal(plainButton.labelAlignment,'left');
});
