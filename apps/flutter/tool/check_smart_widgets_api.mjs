#!/usr/bin/env node
// Coverage check for the smart_widgets Dart API against the web runtime sources.
// Verifies, for every smart component:
//   - one widget class with one const constructor in lib/src/<apiName>.dart
//   - every saved-property-manifest property is a constructor parameter with
//     the exact name, Dart type and smartDefault() default (nullable with no
//     default when smartDefault() is context dependent)
//   - every component.json event is a named SmartEventCallback parameter
//   - children/pages parameters on the two container components only
//   - the barrel file exports every widget and the README lists every component
// Run: node apps/flutter/tool/check_smart_widgets_api.mjs
// Exit code 1 with one line per mismatch when anything drifts.
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  loadComponents, widgetClassName, eventCallbackName, dartTypeFor, dartLiteralFor,
  rendererTruthDefaults,
} from './smart_api_source.mjs';

const packageDirectory = join(
  dirname(fileURLToPath(import.meta.url)), '..', 'smart_widgets');
const components = loadComponents();
const failures = [];
let checks = 0;

function expect(condition, message) {
  checks += 1;
  if (!condition) failures.push(message);
}

for (const component of components) {
  const className = widgetClassName(component.apiName);
  const filePath = join(packageDirectory, 'lib', 'src', `${component.apiName}.dart`);
  expect(existsSync(filePath), `${component.apiName}: missing lib/src/${component.apiName}.dart`);
  if (!existsSync(filePath)) continue;
  const dart = readFileSync(filePath, 'utf8');

  expect(dart.includes(`class ${className} extends StatelessWidget {`),
    `${component.apiName}: class ${className} not found`);
  expect(dart.includes(`const ${className}({`),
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
  }

  if (component.apiName === 'smart_container') {
    expect(dart.includes('this.children = const [],')
      && dart.includes('final List<Widget> children;'),
    'smart_container: children parameter/field not found');
  }
  if (component.apiName === 'smart_multipage') {
    expect(dart.includes('this.pages = const [],')
      && dart.includes('final List<SmartMultipagePage> pages;'),
    'smart_multipage: pages parameter/field not found');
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
for (const component of components) {
  expect(readme.includes(`| \`${component.apiName}\` | \`${widgetClassName(component.apiName)}\` |`),
    `README.md: row for ${component.apiName} not found`);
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
