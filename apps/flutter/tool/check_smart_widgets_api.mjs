#!/usr/bin/env node
// Coverage check for the smart_widgets Dart API against the web runtime sources.
// Verifies, for every smart component:
//   - split files: generated properties in lib/src/<apiName>.props.g.dart,
//     hand-written rendering in lib/src/<apiName>.dart (never overwritten)
//   - regeneration leaves hand-written files untouched (hash before/after) and
//     generated files unchanged (a hand-edited generated file fails)
//   - every saved-property-manifest property is a constructor parameter with
//     the exact name, Dart type and smartDefault() default (nullable with no
//     default when smartDefault() is context dependent)
//   - every component.json event is a named SmartEventCallback parameter
//   - common parameters (id, label, visible, position, region) on every
//     component, in generated props and hand-written constructor
//   - children on exactly the web layout-container smart types
//     (smart_container, smart_multipage), pages on smart_multipage only
//   - the barrel file exports every widget and the README lists every component
// Run: node apps/flutter/tool/check_smart_widgets_api.mjs
// Exit code 1 with one line per mismatch when anything drifts.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  loadComponents, widgetClassName, eventCallbackName, dartTypeFor, dartLiteralFor,
  rendererTruthDefaults, nullableProperties,
} from './smart_api_source.mjs';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const packageDirectory = join(toolDirectory, '..', 'smart_widgets');
const components = loadComponents();
const failures = [];
let checks = 0;

function expect(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

for (const component of components) {
  const className = widgetClassName(component.apiName);
  const handPath = join(packageDirectory, 'lib', 'src', `${component.apiName}.dart`);
  const propsPath = join(
    packageDirectory, 'lib', 'src', `${component.apiName}.props.g.dart`);
  expect(existsSync(handPath), `${component.apiName}: missing lib/src/${component.apiName}.dart`);
  expect(existsSync(propsPath),
    `${component.apiName}: missing lib/src/${component.apiName}.props.g.dart`);
  if (!existsSync(handPath) || !existsSync(propsPath)) continue;
  const handDart = readFileSync(handPath, 'utf8');
  const dart = readFileSync(propsPath, 'utf8');

  expect(dart.includes(`part of '${component.apiName}.dart';`),
    `${component.apiName}: props file is not part of the hand-written file`);
  expect(handDart.includes(`part '${component.apiName}.props.g.dart';`),
    `${component.apiName}: hand-written file does not include its props part`);
  expect(dart.includes(`abstract class ${className}Props extends StatelessWidget {`),
    `${component.apiName}: class ${className}Props not found in props file`);
  expect(dart.includes(`const ${className}Props({`),
    `${component.apiName}: const constructor ${className}Props not found`);
  expect(handDart.includes(`class ${className} extends ${className}Props {`),
    `${component.apiName}: hand-written class ${className} not found`);
  expect(handDart.includes(`const ${className}({`),
    `${component.apiName}: const constructor ${className} not found`);

  for (const property of component.properties) {
    const parameter = property.contextDependent
      ? `this.${property.name},`
      : `this.${property.name} = ${dartLiteralFor(property.defaultValue)},`;
    expect(dart.includes(parameter),
      `${component.apiName}.${property.name}: constructor parameter "${parameter}" not found`);
    const field = `final ${dartTypeFor(property)} ${property.name};`;
    expect(dart.includes(field),
      `${component.apiName}.${property.name}: field "${field}" not found`);
    expect(handDart.includes(`super.${property.name},`),
      `${component.apiName}.${property.name}: hand-written constructor is missing `
      + `super.${property.name} (add it by hand; the generator never overwrites it)`);
    if (property.rendererTruth) {
      // Owner decision: renderer truth (missing = true) beats smartDefault()=false.
      expect(property.defaultValue === true && property.smartDefaultValue === false,
        `${component.apiName}.${property.name}: renderer-truth default must be true `
        + `over smartDefault() false`);
      expect(dart.includes('Renderer truth:'),
        `${component.apiName}.${property.name}: renderer-truth comment not found`);
    }
  }

  for (const event of component.events) {
    const callback = eventCallbackName(event);
    expect(dart.includes(`this.${callback},`),
      `${component.apiName}: event callback parameter this.${callback} not found`);
    expect(dart.includes(`final SmartEventCallback? ${callback};`),
      `${component.apiName}: event callback field ${callback} not found`);
    expect(handDart.includes(`super.${callback},`),
      `${component.apiName}: hand-written constructor is missing super.${callback}`);
  }

  for (const common of [
    ['this.binding,', 'final SmartBindingController? binding;'],
    ["this.id = '',", 'final String id;'],
    ['this.label,', 'final String? label;'],
    ['this.visible,', 'final bool? visible;'],
    ['this.position,', 'final Map<String, Object?>? position;'],
    ['this.region,', 'final String? region;'],
  ]) {
    expect(dart.includes(common[0]) && dart.includes(common[1]),
      `${component.apiName}: common parameter ${common[0]} not in props file`);
    const superName = common[0].replace('this.', 'super.').split(' ')[0].replace(/,$/, ',');
    expect(handDart.includes(superName),
      `${component.apiName}: hand-written constructor is missing ${superName}`);
  }
  const containerTypes = ['smart_container', 'smart_multipage'];
  expect(dart.includes('this.children = const [],')
      === containerTypes.includes(component.apiName),
    `${component.apiName}: children must exist on exactly ${containerTypes}`);
  if (component.apiName === 'smart_container') {
    expect(dart.includes('this.children = const [],')
      && dart.includes('final List<Widget> children;')
      && handDart.includes('super.children,'),
    'smart_container: children parameter/field not found');
  }
  if (component.apiName === 'smart_multipage') {
    expect(dart.includes('this.pages = const [],')
      && dart.includes('final List<SmartMultipagePage> pages;')
      && dart.includes('final List<Widget> children;')
      && handDart.includes('super.pages,')
      && handDart.includes('super.children,'),
    'smart_multipage: pages/children parameter/field not found');
  }
}

const barrel = readFileSync(join(packageDirectory, 'lib', 'smart_widgets.dart'), 'utf8');
for (const component of components) {
  expect(barrel.includes(`export 'src/${component.apiName}.dart';`),
    `smart_widgets.dart: export for ${component.apiName} not found`);
}

const rendererTruthCount = Object.values(rendererTruthDefaults)
  .reduce((sum, properties) => sum + Object.keys(properties).length, 0);
expect(rendererTruthCount === 5,
  `rendererTruthDefaults must hold exactly 5 properties, found ${rendererTruthCount}`);

const readme = readFileSync(join(packageDirectory, 'README.md'), 'utf8');
expect(readme.includes('Map by component `type`'),
  'README.md: map-by-type rule for Agent 3 not found');
expect(readme.includes('no-default = null'),
  'README.md: decided no-default = null rule not found');
expect(readme.includes('Per-component rebuild rule'),
  'README.md: per-component rebuild rule not found');
expect(readme.includes('page.bindingFor'),
  'README.md: codegen bindingFor mapping not found');
expect(nullableProperties.smart_button?.includes('headerBold'),
  'nullableProperties must carry smart_button.headerBold (null = 600)');
const buttonProps = readFileSync(
  join(packageDirectory, 'lib', 'src', 'smart_button.props.g.dart'), 'utf8');
expect(buttonProps.includes('this.headerBold,')
  && buttonProps.includes('final bool? headerBold;'),
  'smart_button.headerBold must be bool? with no default (null = 600)');
// Part A API additions: nullable chart/video flags, numpad visibility,
// cart/badge offsets, binding host channels, assets + reportApi docs.
for (const [component, properties] of Object.entries({
  smart_chart: ['chartShowValues', 'chartShowGrid', 'chartShowLegend'],
  smart_video: ['videoAutoplay', 'videoMuted', 'videoLoop'],
})) {
  for (const property of properties) {
    expect(nullableProperties[component]?.includes(property),
      `nullableProperties must carry ${component}.${property} (null = unset)`);
  }
  const props = readFileSync(
    join(packageDirectory, 'lib', 'src', `${component}.props.g.dart`), 'utf8');
  for (const property of properties) {
    expect(props.includes(`final bool? ${property};`),
      `${component}.${property} must be bool? with no default`);
  }
}
const numpadProps = readFileSync(
  join(packageDirectory, 'lib', 'src', 'smart_numpad.props.g.dart'), 'utf8');
for (const property of ['customButton1Visible', 'customButton2Visible',
  'customButton3Visible']) {
  expect(numpadProps.includes(`final bool ${property};`),
    `smart_numpad.${property} missing from generated API`);
}
const cartProps = readFileSync(
  join(packageDirectory, 'lib', 'src', 'smart_cart.props.g.dart'), 'utf8');
for (const property of ['qtyDecreaseOffsetX', 'qtyBoxOffsetY',
  'customButton4OffsetX', 'summaryOffsetY', 'footerOffsetX']) {
  expect(cartProps.includes(property),
    `smart_cart.${property} missing from generated API`);
}
for (const component of ['smart_card_grid', 'smart_id_card', 'smart_image',
  'smart_profile_grid']) {
  const props = readFileSync(
    join(packageDirectory, 'lib', 'src', `${component}.props.g.dart`), 'utf8');
  expect(props.includes('badgeOffsetX') && props.includes('badgeOffsetY'),
    `${component}.badgeOffsetX/Y missing from generated API`);
}
for (const exported of ['smart_assets', 'smart_report_api']) {
  expect(barrel.includes(`export 'src/${exported}.dart';`),
    `smart_widgets.dart: export for ${exported} not found`);
}
for (const text of ['SmartAssetsScope', 'reportApi', 'onUploadImage',
  'onSortRequest', 'serverSortFields', 'totalRows', 'SmartOption',
  'customButton1Visible']) {
  expect(readme.includes(text),
    `README.md: Agent 3 contract text ${text} not found`);
}

for (const component of components) {
  expect(readme.includes(`| \`${component.apiName}\` | \`${widgetClassName(component.apiName)}\` |`),
    `README.md: row for ${component.apiName} not found`);
}

// Regeneration proof: hash every hand-written and generated file, regenerate,
// hash again. Hand-written files must be untouched; generated files must be
// unchanged too, which fails if one was hand-edited out of sync.
function fileHash(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}
const handWrittenFiles = [
  ...components.map((c) => join(packageDirectory, 'lib', 'src', `${c.apiName}.dart`)),
  join(packageDirectory, 'lib', 'src', 'smart_binding.dart'),
  join(packageDirectory, 'lib', 'src', 'smart_types.dart'),
  join(packageDirectory, 'lib', 'src', 'smart_multipage_page.dart'),
  join(packageDirectory, 'lib', 'src', 'smart_render_helpers.dart'),
  join(packageDirectory, 'lib', 'src', 'smart_assets.dart'),
  join(packageDirectory, 'lib', 'src', 'smart_report_api.dart'),
  join(packageDirectory, 'pubspec.yaml'),
];
const generatedFiles = [
  ...components.map(
    (c) => join(packageDirectory, 'lib', 'src', `${c.apiName}.props.g.dart`)),
  join(packageDirectory, 'lib', 'smart_widgets.dart'),
  join(packageDirectory, 'README.md'),
];
const hashesBefore = new Map(
  [...handWrittenFiles, ...generatedFiles].map((f) => [f, fileHash(f)]));
execFileSync(process.execPath,
  [join(toolDirectory, 'generate_smart_widgets_api.mjs')], {stdio: 'pipe'});
for (const filePath of handWrittenFiles) {
  expect(fileHash(filePath) === hashesBefore.get(filePath),
    `regeneration overwrote hand-written file ${filePath}`);
}
for (const filePath of generatedFiles) {
  expect(fileHash(filePath) === hashesBefore.get(filePath),
    `generated file ${filePath} was hand-edited out of sync; regenerate instead`);
}

const propertyCount = components.reduce((sum, c) => sum + c.properties.length, 0);
const manifestPropertyCount = components
  .filter((c) => c.inManifest)
  .reduce((sum, c) => sum + c.properties.filter((p) => !p.manifestGap).length, 0);
const eventCount = components.reduce((sum, c) => sum + c.events.length, 0);
const contextDependentCount = components.reduce(
  (sum, c) => sum + c.properties.filter((p) => p.contextDependent).length, 0);

console.log(`components: ${components.length} `
  + `(${components.filter((c) => c.inManifest).length} in saved-property manifest, `
  + `${components.filter((c) => !c.inManifest).map((c) => c.apiName).join(', ')} not in manifest)`);
console.log(`properties: ${propertyCount} total, ${manifestPropertyCount} from the manifest, `
  + `${contextDependentCount} context-dependent (nullable, no const default)`);
console.log(`event callbacks: ${eventCount}`);
console.log(`checks: ${checks - failures.length} passed, ${failures.length} failed`);
for (const failure of failures) console.log(`FAIL ${failure}`);
process.exit(failures.length ? 1 : 0);
