// Writes the sample app's generated web code beside the REAL smart_widgets, so CI
// compiles what a publish builds: node ci-sample.mjs <outDir>
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENT_WIDGETS, generate } from './index.mjs';
import { samplePackage } from './sample.mjs';
import { RUNTIME_SAVED_PROPERTIES } from '../go-converter/catalog.mjs';

const out = process.argv[2];
const SAVED = Object.fromEntries(Object.entries(RUNTIME_SAVED_PROPERTIES).map(([type, props]) => [type, Object.keys(props)]));
if (!out) throw new Error('usage: node ci-sample.mjs <outDir>');
const pkg = samplePackage();
const box = (id, type, position, properties = {}, children = []) => ({
  id, type, label: id, visible: true, position, properties, children,
});
// One page of each kind: a free canvas with nesting, a template, two screen sizes.
const first = pkg.ui.pages[0];
const nested = box('mp', 'smart_multipage', { x: 0, y: 0, width: 1920, height: 1080 }, {}, [
  box('tab', 'smart_container', { x: 0, y: 0, width: 1920, height: 1080 }, { pageIcon: 'home' }, [
    box('leaf', 'smart_label', { x: 5, y: 6, width: 70, height: 20 }),
    box('popup', 'smart_container', { x: 700, y: 300, width: 400, height: 300 }, { layerPopup: true }),
  ]),
]);
for (const [api, variant, layout, components] of [
  ['canvas', 'Desktop', { mode: 'free-canvas', canvasWidth: 1920, canvasHeight: 1080, canvasFillColor: '#EEF0F3' }, [nested]],
  ['canvas', 'Mobile', { mode: 'free-canvas', canvasWidth: 390, canvasHeight: 844 }, [box('m', 'smart_button', { x: 1, y: 2, width: 90, height: 40 })]],
  ['regions', null, { mode: 'template', template: 'header-main-sidebar' }, [
    box('r1', 'smart_button', undefined, { layoutStyle: { padding: 6, opacity: 0.5 } }),
    { ...box('r2', 'smart_label', undefined), region: 'sidebar' }]],
]) {
  pkg.ui.pages.push({ ...first, apiName: api, variant, variantKey: variant ? `${api}.${variant}` : api,
    label: api, meta: {}, layout, components });
}
// Values that do not belong in a setting never stop the app from building.
const settings = JSON.parse(readFileSync(new URL('./widget-catalog.json', import.meta.url), 'utf8'));
const WRONG = [null, 'abc', '', { a: 1 }, [1, null], -1.5, true];
WRONG.forEach((wrong, index) => pkg.ui.pages.push({ ...first, apiName: `wrong${index}`, variant: null,
  variantKey: `wrong${index}`, label: 'wrong', meta: {}, layout: { mode: 'free-canvas', canvasWidth: 800, canvasHeight: 600 },
  components: Object.entries(COMPONENT_WIDGETS).map(([type, widget]) => box(`w${index}_${type}`, type,
    { x: 0, y: 0, width: 90, height: 40 }, Object.fromEntries(Object.entries(settings[widget])
      .filter(([, kind]) => /^(String|bool|int|double|num|SmartNumber)\??$/.test(kind))
      .filter(([name]) => SAVED[type]?.includes(name)).map(([name]) => [name, wrong])))) }));
for (const [path, content] of generate(pkg, { go: false })) {
  if (!path.startsWith('web/') || path.startsWith('web/smart_widgets/')) continue;
  mkdirSync(dirname(join(out, path)), { recursive: true });
  writeFileSync(join(out, path), content);
}
cpSync(fileURLToPath(new URL('../../../flutter/smart_widgets', import.meta.url)),
  join(out, 'web/smart_widgets'), { recursive: true });
