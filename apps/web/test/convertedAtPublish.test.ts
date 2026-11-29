import test from 'node:test';
import assert from 'node:assert/strict';
import {compilePage} from '../../server/src/page-compiler/compilePage';
import {buildPageCode,pageCodeModule} from '../../server/src/page-compiler/code/pageCode';
import {looksLikeFormula,pageTextKey,bareFieldsOnRow,ROW_FIELDS,expressionSource} from '../../server/src/page-compiler/code/formulaTexts';
import {parseFormula,compileDisplayFormula} from '../../server/src/page-compiler/code/generateCode';
import {modernizeFormula} from '../../server/src/expression-engine/PageReferences';
import {F,O} from '../../server/src/page-compiler/code/formulaLibrary';

const objects=[{apiName:'Product',fields:[{apiName:'Name',dataType:'Text'},{apiName:'Price',dataType:'Number'},
 {apiName:'Category',dataType:'Text'}]}];
const page={apiName:'shop',components:[
 {id:'title',type:'Custom:smart_text',label:'Title',visible:true,properties:{objectApiName:'Product',
  textSource:'@Product.Name & " – £" & TEXT(@Product.Price)',badgeText:'@Product.Category',placeholder:'Search',
  columns:[{label:'Price',source:'@Product.Price * 1.2'},{label:'Plain',source:'Just text'}]}},
 {id:'tabs',type:'Custom:smart_tabs',label:'Tabs',visible:true,properties:{
  collectionFormula:'COLLECTION("Sizes", "Small", "Large")'}},
 {id:'qty',type:'Custom:smart_label',label:'Qty',visible:true,properties:{textSource:'@Quantity + 1'}}
]};

/** Every formula-shaped string anywhere in a component's properties. */
function formulaTexts(value:unknown,out:string[]=[]):string[]{
 if(typeof value==='string'){if(looksLikeFormula(value)&&!/^\s*@[A-Za-z][A-Za-z0-9_]*\s*$/.test(value))out.push(value);}
 else if(Array.isArray(value))value.forEach(item=>formulaTexts(item,out));
 else if(value&&typeof value==='object')Object.values(value).forEach(item=>formulaTexts(item,out));
 return out;
}

test('publish converts every formula text of the page: the till never converts one itself',()=>{
 const compiled=compilePage(page as never,objects as never);
 const code=buildPageCode(compiled);
 const keys=new Set((code.texts??[]).map(item=>item.key));
 for(const component of page.components){
  const rowObject=compiled.components.find(item=>item.id===component.id)?.objectApiName??'';
  for(const text of formulaTexts(component.properties)){
   // A text that is not a valid formula there is a Save/Publish error, not converted.
   let valid=true;
   try{compileDisplayFormula(modernizeFormula(text.trim().startsWith('=')?text.trim():'='+text.trim()),rowObject);}catch{valid=false;}
   if(valid)assert.ok(keys.has(pageTextKey(rowObject,text)),'not converted at publish: '+component.id+' '+text);
  }
 }
 // Row texts over plain rows run in their bare-field form.
 assert.ok(keys.has(pageTextKey(ROW_FIELDS,bareFieldsOnRow('@Quantity + 1'))));
 // The parts of a COLLECTION are converted too (the list reads them one by one).
 const tree=parseFormula('COLLECTION("Sizes", "Small", "Large")');
 assert.ok(keys.has(pageTextKey('','='+expressionSource(tree))));
 // Plain text is not a formula.
 assert.ok(![...keys].some(key=>key.endsWith('Just text')));
});

test('the page file brings the converted texts as plain functions',async()=>{
 const code=buildPageCode(compilePage(page as never,objects as never));
 const text=pageCodeModule(code);
 assert.match(text,/texts: \{/);
 const module=await import('data:text/javascript,'+encodeURIComponent(text));
 const created=module.createCode(F,O) as {texts:Record<string,(row:unknown,$:unknown)=>unknown>};
 const label=created.texts[pageTextKey('Product','@Product.Name & " – £" & TEXT(@Product.Price)')];
 assert.equal(typeof label,'function');
 const scope={f:(row:Record<string,unknown>,field:string)=>row[field]??''};
 assert.equal(label!({Name:'Tea',Price:4},new Proxy(scope,{get:(t,k)=>(t as Record<string|symbol,unknown>)[k]??(()=>'')})),'Tea – £4');
});

test('the till\'s page code does not include the converter',async()=>{
 let build:typeof import('esbuild').build;
 try{({build}=await import('esbuild'));}catch{return;}
 const entry=new URL('../src/core/pages/PageRuntime/pageRuntimeViews.tsx',import.meta.url).pathname;
 const result=await build({entryPoints:[entry],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',
  outdir:'/tmp/converted-at-publish',jsx:'automatic',logLevel:'silent',loader:{'.css':'empty','.svg':'empty','.png':'empty'},
  external:['react','react-dom','react/*','react-router-dom','lucide-react','@simplewebauthn/browser']});
 const inputs=result.metafile.inputs;
 const root=Object.keys(inputs).find(file=>file.endsWith('PageRuntime/pageRuntimeViews.tsx'))!;
 const reached=new Map<string,string|null>([[root,null]]);
 const queue=[root];
 while(queue.length){
  const file=queue.shift()!;
  for(const item of inputs[file]?.imports??[]){
   if(item.kind==='dynamic-import'||item.external||reached.has(item.path))continue;
   reached.set(item.path,file);queue.push(item.path);
  }
 }
 for(const converter of ['page-compiler/code/generateCode.ts','page-compiler/compilePage.ts','page-compiler/generatePageScript.ts',
  'page-compiler/code/pageCode.ts']){
  const found=[...reached.keys()].find(file=>file.endsWith(converter));
  const chain:string[]=[];
  for(let at=found;at;at=reached.get(at)??undefined)chain.push(at.split('/').slice(-2).join('/'));
  assert.equal(found,undefined,converter+' is loaded with every page: '+chain.join(' <- '));
 }
});
