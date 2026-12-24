// node build.mjs <outDir>: web/ (published components as a page) and go/ (the
// generated Flutter app) with the same cases, plus cases.json.
// node build.mjs <outDir> pages: the same for whole pages (pages.mjs).
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from '../index.mjs';
import { OBJECT, PAGE_WIDTH, ROWS, buildCases, goPackage, goPageData } from './cases.mjs';
import { convertApp } from '../../go-converter/converter.mjs';
import { SCREENS, pageList } from './pages.mjs';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const out = process.argv[2];
const whole = process.argv[3] === 'pages';
const pages = whole ? pageList() : [];
const plan = whole ? { screens: SCREENS, names: pages.map((page) => page.label),
  cases: pages.flatMap((page) => page.components.map((item) => ({ type: item.type.slice(7) }))) } : buildCases(process.env.COMPARE_TYPES);
const put = (path, text) => { mkdirSync(dirname(join(out, path)), { recursive: true }); writeFileSync(join(out, path), text); };
put('cases.json', JSON.stringify(plan));

// --- the published app's own components, styles and wrapper classes
const { build } = createRequire(`${ROOT}package.json`)('esbuild');
const { buildBundledComponent } = await import(`${ROOT}scripts/component-catalog.mjs`);
const types = [...new Set(plan.cases.map((item) => item.type))];
let css = '', code = '';
for (const type of types) {
  const built = await buildBundledComponent(JSON.parse(readFileSync(`${ROOT}apps/web/src/component-libraries/${type}/component.json`, 'utf8')));
  css += `${built.cssSource}\n`;
  code += `(function(){var module={exports:{}},exports=module.exports;${built.compiledJs}\nLIB[${JSON.stringify(type)}]=module.exports.default;})();\n`;
}
const main = readFileSync(`${ROOT}apps/web/src/main.tsx`, 'utf8');
const sheets = [...main.matchAll(/import\(?\s*'(\.\/[^']+\.css)'/g)].map((match) => match[1])
  .concat(['./core/pages/TemplatePageRuntime/pageComponentAppearance.css', './core/components/RegisteredComponent/registeredComponentAppearance.css']);
const bundle = async (contents, loader) => (await build({ stdin: { contents, loader, resolveDir: `${ROOT}apps/web/src` }, bundle: true,
  write: false, format: 'iife', external: ['/fonts/*', '/smart-icons/*', '*.png', '*.svg'], define: { 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text;
const appCss = await bundle(sheets.map((path) => `@import '${path}';`).join('\n'), 'css');
const react = await bundle('import * as R from "react";import {createRoot} from "react-dom/client";import {flushSync} from "react-dom";window.React=R;window.createRoot=createRoot;window.flushSync=flushSync;', 'js');
// The published app lets every table column be resized: its handles take room.
const resizer = './core/workspace/TableUsability/installWorkspaceTableResizing';
const tables = await bundle(`import {installWorkspaceTableResizing as install} from "${resizer}";install();`, 'ts');
const pageCode = whole && (await build({ entryPoints: [fileURLToPath(new URL('pages-web.tsx', import.meta.url))], bundle: true, write: false,
  format: 'iife', globalName: 'Whole', jsx: 'transform', loader: { '.png': 'dataurl', '.svg': 'dataurl' }, external: ['/fonts/*'], outdir: '/out',
  define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'one-react', setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'one-react' }));
    b.onLoad({ filter: /.*/, namespace: 'one-react' }, () => ({ contents: 'module.exports = window.React' }));
  } }] })).outputFiles.find((file) => file.path.endsWith('.js')).text;
if (whole) put('web/index.html', `<!doctype html><html lang="en"><meta charset="utf-8"><style>${appCss}</style><style>${css}</style>
<style>html,body{margin:0}*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}</style>
<div id="root"></div><script>${react.replaceAll('</script', '<\\/script')}</script>
<script>var LIB={};${code.replaceAll('</script', '<\\/script')}
${pageCode.replaceAll('</script', '<\\/script')}
var PAGES=${JSON.stringify(pages)},ROWS=${JSON.stringify(ROWS)},OBJECT=${JSON.stringify(OBJECT)};
var compile=function(source){var m=/^\\s*=?\\s*@Item\\.(\\w+)\\s*$/.exec(source);return m?function(row){return row[m[1]]==null?'':row[m[1]]}:null};
Promise.all(Array.from(document.fonts).map(function(f){return f.load().catch(function(){})})).then(function(){var h=React.createElement;
var page=PAGES[Number(new URLSearchParams(location.search).get('p')||0)],alone=page.components.some(function(c){return c.properties.standalonePresentation===true});
createRoot(document.getElementById('root')).render(h('div',{className:alone?'lightning standalone-page-mode':'lightning md-setup-light md-app-runtime'},h('header',{className:'salesforce-header'}),h('div',{className:'setup-layout'},h('main',{className:'workspace workspace-records '},
 h(Whole.Page,{page:page,library:LIB,rows:ROWS,object:OBJECT,compile:compile})))))});</script><script>${tables.replaceAll('</script', '<\\/script')}</script></html>`);
else put('web/index.html', `<!doctype html><html lang="en"><meta charset="utf-8"><style>${appCss}</style><style>${css}</style>
<style>html,body{margin:0;background:#fff}*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}</style>
<div id="root" class="md-app-runtime" style="position:relative;width:${PAGE_WIDTH}px;height:${plan.height}px;background:#fff;scrollbar-color:var(--md-scroll-thumb) transparent"></div><script>${react.replaceAll('</script', '<\\/script')}</script>
<script>var LIB={};${code.replaceAll('</script', '<\\/script')}
var CASES=${JSON.stringify(plan.cases)},ROWS=${JSON.stringify(ROWS)},OBJECT=${JSON.stringify(OBJECT)};
// The page's converted code answers formulas in the published app; the boxes
// only use plain fields (=@Item.Name).
var compile=function(source){var m=/^\\s*=?\\s*@Item\\.(\\w+)\\s*$/.exec(source);return m?function(row){return row[m[1]]==null?'':row[m[1]]}:null};
var page=Number(new URLSearchParams(location.search).get('p')||0),h=React.createElement;
window.draw=function(c,props){var p=props,rows=p.objectApiName?ROWS:[];var kids=c.type==='smart_multipage'?['One','Two'].map(function(l,i){return h('div',{key:i,'data-page-key':c.id+'t'+i,'data-page-label':l})}):undefined;return h('div',{style:{position:'absolute',left:10,top:10,width:c.w,height:c.h}},h(LIB[c.type],Object.assign({},p,{canvasFrameSized:true,label:p.label,properties:p,objects:[OBJECT],records:rows,record:rows[0]||{},pageState:{},__formulaCode:{compile:compile},children:kids,onAction:function(){},onNavigate:function(){}})))};
// Letters first: the cart scrolls by the height its text has when it opens.
if(page>=0)Promise.all(Array.from(document.fonts).map(function(f){return f.load().catch(function(){})})).then(function(){createRoot(document.getElementById('root')).render(CASES.filter(function(c){return c.page===page}).map(function(c){
 var p=c.properties,rows=p.objectApiName?ROWS:[];
 var kids=c.type==='smart_multipage'?['One','Two'].map(function(label,i){return h('div',{key:i,'data-page-key':c.id+'t'+i,'data-page-label':label})}):undefined;
 return h('div',{key:c.id,style:{position:'absolute',left:c.x,top:c.y,width:c.w,height:c.h}},
  h(LIB[c.type],Object.assign({},p,{canvasFrameSized:true,label:p.label,properties:p,objects:[OBJECT],records:rows,record:rows[0]||{},pageState:{},__formulaCode:{compile:compile},
   children:kids,onAction:function(){},onNavigate:function(){}})));
}))});</script><script>${tables.replaceAll('</script', '<\\/script')}</script></html>`);
cpSync(`${ROOT}apps/web/public/fonts`, join(out, 'web/fonts'), { recursive: true });
cpSync(`${ROOT}apps/web/public/smart-icons`, join(out, 'web/smart-icons'), { recursive: true });

// --- the generated GO app, with the answers its server would send
const packages = whole ? pagePackage() : goPackage(plan);
function pagePackage() {
  const input = { app: { apiName: 'compare', label: 'Compare', homePages: [{ pageApiName: pages[0].apiName }] } };
  for (const page of pages) input[`${page.apiName}.Desktop`] = page;
  const result = convertApp(input, { memory: true, version: 1 });
  if (result.status === 'blocked') throw new Error(JSON.stringify(result.report.unsupported).slice(0, 2000));
  return result.packages;
}
const files = generate(packages);
for (const [path, content] of files)
  if (path.startsWith('web/') && !path.startsWith('web/smart_widgets/')) put(`go/${path.slice(4)}`, content);
const names = whole ? pages.map((page) => [...files.keys()].find((path) => path.startsWith(`web/lib/pages/${page.apiName}_`)))
  : [...files.keys()].filter((path) => /^web\/lib\/pages\/sheet_\d+/.test(path)).sort((a, b) =>
  Number(a.match(/sheet_(\d+)/)[1]) - Number(b.match(/sheet_(\d+)/)[1]));
const classOf = (path) => files.get(path).match(/class (\w+) extends StatefulWidget/)[1];
put('go/lib/main.dart', `import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';
${names.map((path) => `import '${path.slice('web/lib/'.length)}';`).join('\n')}
import 'data.dart';
import 'shell.dart';

void main() {
  GeneratedData.testData = Map<String, Object?>.from(jsonDecode(testAnswers) as Map);
  final int sheet = int.tryParse(Uri.base.queryParameters['p'] ?? '') ?? 0;
  runApp(MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: ThemeData(fontFamily: smartWebFontFamily),
    builder: (BuildContext context, Widget? child) => DefaultTextStyle(
        style: const TextStyle(fontFamily: smartWebFontFamily), child: child ?? const SizedBox.shrink()),
    home: <Widget>[${names.map((path) => `const ${classOf(path)}()`).join(', ')}][sheet],
  ));
}
`);
put('go/lib/data.dart', `const String testAnswers = r'''${JSON.stringify(goPageData(packages))}''';\n`);
cpSync(`${ROOT}apps/flutter/smart_widgets`, join(out, 'go/smart_widgets'), { recursive: true });
console.log(whole ? `${pages.length} pages at ${SCREENS.length} sizes`
  : `${plan.cases.length} boxes on ${plan.pages} sheets, ${plan.notCompared.length} settings with no test value`);
