import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import {webSourceRoot} from '../../scripts/component-catalog.mjs';
import { rendererFileName, compressRenderer } from './component-delivery.mjs';
import { loadComponentCatalog, buildBundledComponent } from '../../scripts/component-catalog.mjs';

const catalog = await loadComponentCatalog();
const components = [];
const index = [];
await mkdir('dist/component-library/components', { recursive: true });
// Off by default: existing renderer format remains available for rollback.
// On by default: every Smart component used to carry its own ~345 KB copy of the
// Smart runtime (9 copies on the till). Set METADRIVE_SHARED_SMART_RUNTIME=0 to turn off.
const sharedSmartEnabled=process.env.METADRIVE_SHARED_SMART_RUNTIME!=='0';
let sharedRuntimePath='';
let sharedRuntimeCss='';
/** The renderer as a real ES module (content-hashed .js, cached for a year): the browser loads it
 * with import(), so no new Function (works under a strict CSP) and the browser keeps its compiled code. */
async function writeRendererModule(apiName,compiledJs){
 const text='export default function(React){const module={exports:{}};const exports=module.exports;\n'
  +compiledJs+'\n;return module.exports.default;}\n';
 const name=rendererFileName(apiName,text).replace(/\.json$/,'.js');
 const target='component-library/components/'+name;
 const {gzip,brotli}=compressRenderer(text);
 await Promise.all([writeFile('dist/'+target,text),writeFile('dist/'+target+'.gz',gzip),writeFile('dist/'+target+'.br',brotli)]);
 return target;
}
if(sharedSmartEnabled){
 const source=await buildBundledComponent({
  apiName:'smart_runtime',
  jsxFile:'component-libraries/smart/shared/SmartRuntime.jsx',
  cssFile:'component-libraries/smart_button/SmartComponent.css'
 });
 // The Smart stylesheet is sent once, with the runtime, not again with every Smart kind.
 sharedRuntimeCss=source.cssSource;
 const runtimeModulePath=await writeRendererModule('smart_runtime',source.compiledJs);
 // compiledJs stays in the module only (a browser without import() reads the module's text).
 const serialized=JSON.stringify({compiledJs:'',scopedCss:sharedRuntimeCss,modulePath:runtimeModulePath});
 const filename=rendererFileName('smart_runtime',serialized);
 sharedRuntimePath='component-library/components/'+filename;
 const {gzip,brotli}=compressRenderer(serialized);
 await Promise.all([
  writeFile('dist/'+sharedRuntimePath,serialized),
  writeFile('dist/'+sharedRuntimePath+'.gz',gzip),
  writeFile('dist/'+sharedRuntimePath+'.br',brotli)
 ]);
}
for (const component of catalog.components) {
  const built = { ...component, ...await buildBundledComponent(component) };
  const defaultProps=Object.fromEntries((component.propertyDefinitions??[])
    .filter(def=>Object.prototype.hasOwnProperty.call(def,'defaultValue'))
    .map(def=>[def.propertyKey,def.defaultValue]));
  components.push(built);
  const smartWrapper=sharedSmartEnabled&&component.apiName.startsWith('smart_')
   &&typeof component.jsxFile==='string'
   &&component.jsxFile.endsWith('/SmartComponent.jsx')
   &&(await readFile(path.join(webSourceRoot,component.jsxFile),'utf8'))
     .includes('kind="'+component.apiName+'"')
   &&(await readFile(path.join(webSourceRoot,component.jsxFile),'utf8'))
     .includes('import SmartRuntime from "'+'../smart/'+'shared/SmartRuntime.jsx"');
  // The ordinary renderer remains the default for *all* tenants.
  const modulePath=await writeRendererModule(component.apiName,built.compiledJs);
  const asset=JSON.stringify({
    apiName:component.apiName,version:component.version,
    compiledJs:'',scopedCss:built.cssSource,defaultProps,modulePath
  });
  // Older clients read <apiName>.json with the code inside.
  const legacyAsset=JSON.stringify({
    apiName:component.apiName,version:component.version,
    compiledJs:built.compiledJs,scopedCss:built.cssSource,defaultProps
  });
  // A parallel slim renderer is published only for explicit tenant-session
  // pilots, so rollback never requires changing saved Page Builder metadata.
  const sharedAsset=smartWrapper?JSON.stringify({
    apiName:component.apiName,version:component.version,
    compiledJs:'',sharedSmartRuntime:true,sharedRuntimePath,
    // Same stylesheet as the runtime's: left out here (the runtime brings it once).
    ...(built.cssSource===sharedRuntimeCss?{scopedCss:'',sharedRuntimeCss:true}:{scopedCss:built.cssSource}),defaultProps
  }):null;
  const sharedFingerprint=sharedAsset?rendererFileName(component.apiName,sharedAsset):null;
  if(sharedAsset&&sharedFingerprint){
    const packed=compressRenderer(sharedAsset);
    const target='dist/component-library/components/'+sharedFingerprint;
    await Promise.all([writeFile(target,sharedAsset),
      writeFile(target+'.gz',packed.gzip),writeFile(target+'.br',packed.brotli)]);
  }
  const fingerprint=rendererFileName(component.apiName,asset);
  const assetTarget=`dist/component-library/components/${fingerprint}`;
  const {gzip,brotli}=compressRenderer(asset);
  await Promise.all([
    writeFile(assetTarget,asset),writeFile(assetTarget+'.gz',gzip),writeFile(assetTarget+'.br',brotli),
    // Compatibility for older clients; never given immutable cache headers.
    writeFile(`dist/component-library/components/${component.apiName}.json`,legacyAsset)
  ]);
  index.push({
    assetPath:'component-library/components/'+fingerprint,
    ...(sharedFingerprint?{sharedAssetPath:'component-library/components/'+sharedFingerprint}:{}),
    apiName: component.apiName,
    label: component.label,
    description: component.description ?? '',
    category: component.category ?? '',
    // "first": shows at most its first record, so the runtime loads 0 or 1 row
    // instead of a page. Undeclared components load rows as a list (safe).
    ...(component.rows === 'first' ? { rows: 'first' } : {}),
    surfaces: component.surfaces,
    resize: component.resize,
    version: component.version,
    propertyDefinitions: component.propertyDefinitions ?? [],
    eventDefinitions: component.eventDefinitions ?? [],
    scope: component.scope === 'platform-system' ? 'platform-system' : undefined
  });
}
await writeFile('dist/component-library/catalog-index.json',JSON.stringify({
  schemaVersion:catalog.schemaVersion, components:index
}));
await writeFile('dist/component-library/catalog.json', JSON.stringify({ ...catalog, components }));
console.log(`Bundled ${components.length} component definitions with lazy renderer assets.`);
