// JSON package -> generated Dart (web), one file per page, using the
// smart_widgets package (Agent 4; stubbed in stubs.mjs until it lands).
// Saved properties are named parameters copied exactly; a missing
// property stays missing and takes the widget's smartDefault().
// Binding properties that are data sources pass their saved source;
// action bindings become event callbacks into the generated Go
// functions. Other data bindings resolve on the Go server.
import {
  NameRegistry, dartLiteral, dartString, fail, pascal, slug, snake,
} from './names.mjs';
import { readFileSync } from 'node:fs';
import { smartWidgetsDart, smartWidgetsPubspec } from './stubs.mjs';

// Real smart_widgets constructor parameters per widget (Agent 4 API).
// A saved property the widget does not accept is dropped from the
// constructor and listed in web/PARITY.md for Agent 4, never emitted
// as a compile error.
const WIDGET_CATALOG = JSON.parse(readFileSync(
  new URL('./widget-catalog.json', import.meta.url), 'utf8'));
// Dropped-key classification from Agent 4's audit of all 363
// PARITY.md keys against the web runtime (2026-12-20): real
// properties are in the widget catalog and no longer drop;
// "host-handled" keys are resolved by generated code / the Go
// server (layout nesting, data.json query filter/object/columns/
// sort, visible/disabled binding state, page code); "runtime
// ignores" keys are dead in the web runtime and drop silently.
// Anything else is "needs widget" and blocks publish by default
// (options.blockOnNeedsWidget === false opts out, tests only).
const DROPPED_CLASSIFICATION = JSON.parse(readFileSync(
  new URL('./dropped-classification.json', import.meta.url), 'utf8'));
export const droppedClassification = (key) =>
  DROPPED_CLASSIFICATION[key] ?? 'needs widget';
export const droppedProperties = new Map();

// Every component type the converter catalog knows, plus
// smart_report_builder from the smart_widgets API. Class name is
// mechanical snake_case -> PascalCase. Unknown type fails clearly.
export const COMPONENT_WIDGETS = {
  smart_button: 'SmartButton',
  smart_calendar: 'SmartCalendar',
  smart_card_grid: 'SmartCardGrid',
  smart_cart: 'SmartCart',
  smart_chart: 'SmartChart',
  smart_container: 'SmartContainer',
  smart_dock: 'SmartDock',
  smart_icon: 'SmartIcon',
  smart_id_card: 'SmartIdCard',
  smart_image: 'SmartImage',
  smart_keyboard: 'SmartKeyboard',
  smart_label: 'SmartLabel',
  smart_line_items: 'SmartLineItems',
  smart_lookup: 'SmartLookup',
  smart_multipage: 'SmartMultipage',
  smart_navigation: 'SmartNavigation',
  smart_numpad: 'SmartNumpad',
  smart_paired_screens: 'SmartPairedScreens',
  smart_profile_grid: 'SmartProfileGrid',
  smart_qr: 'SmartQr',
  smart_report_builder: 'SmartReportBuilder',
  smart_scanner: 'SmartScanner',
  smart_search: 'SmartSearch',
  smart_selector: 'SmartSelector',
  smart_spacemap: 'SmartSpacemap',
  smart_table: 'SmartTable',
  smart_tabs: 'SmartTabs',
  smart_text: 'SmartText',
  smart_textbox: 'SmartTextbox',
  smart_ticket_board: 'SmartTicketBoard',
  smart_toggle: 'SmartToggle',
  smart_video: 'SmartVideo',
};

const DART_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// Nested binding converted tree -> Dart value. Expressions and nested
// actions stay as binding references the shell resolves from the Go
// server; plain values copy exactly.
function dartNestedLiteral(node, bindingKey, path, indent) {
  if (Array.isArray(node)) {
    if (!node.length) return '[]';
    const items = node.map((item, index) =>
      `${indent}  ${dartNestedLiteral(item, bindingKey, path ? `${path}.${index}` : `${index}`, `${indent}  `)},`);
    return `[\n${items.join('\n')}\n${indent}]`;
  }
  if (node && typeof node === 'object') {
    if (['expression', 'data-reference', 'action', 'vb-code', 'action-flows']
      .includes(node.kind)) {
      return `GeneratedFormula.binding(${dartString(`${bindingKey}#${path}`)})`;
    }
    if (node.kind === 'data-value') return dartLiteral(node.value ?? null, bindingKey, indent);
    const entries = Object.entries(node);
    if (!entries.length) return '<String, Object?>{}';
    const lines = entries.map(([key, value]) =>
      `${indent}  ${dartString(key)}: ${dartNestedLiteral(value, bindingKey, path ? `${path}.${key}` : key, `${indent}  `)},`);
    return `<String, Object?>{\n${lines.join('\n')}\n${indent}}`;
  }
  return dartLiteral(node ?? null, bindingKey, indent);
}

// Saved JSON types vs widget parameter types (runtime coerces too).
function coerceValue(value, type) {
  if (value === null || value === undefined || !type) return value;
  const base = type.replace('?', '');
  if (base === 'String' && typeof value !== 'string') return String(value);
  if (base === 'bool' && typeof value === 'string') return value === 'true';
  if ((base === 'int' || base === 'double' || base === 'num')
    && typeof value === 'string' && value !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

function componentDart(component, page, level, used, bindings) {
  const widget = COMPONENT_WIDGETS[component.type];
  const where = `page ${page.variantKey ?? page.apiName}`;
  if (!widget) {
    fail(`unsupported component type ${JSON.stringify(component.type)} (${component.id})`, where);
  }
  const entry = used.get(widget) ?? {
    className: widget, properties: new Set(), events: new Set(),
    children: false, pages: false,
  };
  used.set(widget, entry);
  const pad = '  '.repeat(level);
  const inner = '  '.repeat(level + 1);
  const lines = [`${pad}${widget}(`];
  lines.push(`${inner}key: const ValueKey(${dartString(component.id)}),`);
  lines.push(`${inner}binding: bindingFor(${dartString(component.id)}),`);
  const accepted = new Set(Object.keys(WIDGET_CATALOG[widget] ?? {}));
  for (const common of ['id', 'label', 'visible', 'position', 'region']) {
    if (!accepted.has(common)) continue;
    const value = component[common];
    if (value === undefined || value === null || value === '') continue;
    if (component.properties && common in component.properties) continue;
    entry.properties.add(common);
    lines.push(`${inner}${common}: ${dartLiteral(value, component.id, inner)},`);
  }
  const properties = component.properties ?? {};
  for (const [name, value] of Object.entries(properties)) {
    if (!accepted.has(name) && name !== 'actionFlows') {
      const key = `${component.type}.${name}`;
      droppedProperties.set(key, (droppedProperties.get(key) ?? 0) + 1);
      continue;
    }
    if (!DART_IDENTIFIER.test(name)) {
      fail(`property ${JSON.stringify(name)} on ${component.id} is not a Dart parameter name`, where);
    }
    if (value && typeof value === 'object' && value.kind === 'binding') {
      // Action bindings become callbacks below. Data-source bindings
      // pass the saved source the widget API expects; every other
      // binding (filter, title field, ...) resolves on the Go server.
      const nestedBinding = bindings[value.functionsKey];
      if (nestedBinding?.kind === 'nested') {
        entry.properties.add(name);
        lines.push(`${inner}${name}: ${dartNestedLiteral(nestedBinding.converted ?? nestedBinding.value, value.functionsKey, '', inner)},`);
        continue;
      }
      const isSource = /Source$/.test(name) || /^objectApiName\d*$/.test(name)
        || name === 'contextApiName';
      const source = value.source;
      if (isSource && (source === null || ['string', 'number', 'boolean'].includes(typeof source))) {
        entry.properties.add(name);
        lines.push(`${inner}${name}: ${dartLiteral(source, component.id, inner)},`);
      }
      continue;
    }
    entry.properties.add(name);
    lines.push(`${inner}${name}: ${dartLiteral(coerceValue(value, WIDGET_CATALOG[widget]?.[name]), component.id, inner)},`);
  }
  // Event callbacks: actionFlows events plus component events.
  const callbacks = [];
  const actionBinding = properties.actionFlows;
  if (actionBinding?.kind === 'binding' && actionBinding.functionsKey) {
    const binding = bindings[actionBinding.functionsKey];
    for (const event of Object.keys(binding?.events ?? { click: {} }).sort()) {
      callbacks.push({ event, bindingKey: actionBinding.functionsKey });
    }
  }
  for (const event of Object.keys(component.events ?? {}).sort()) {
    callbacks.push({
      event,
      bindingKey: `${page.variantKey ?? page.apiName}/${component.id}/event:${event}`,
    });
  }
  for (const { event, bindingKey } of callbacks) {
    const callback = `on${pascal(event)}`;
    if (!accepted.has(callback)) {
      const key = `${component.type}.${callback}`;
      droppedProperties.set(key, (droppedProperties.get(key) ?? 0) + 1);
      continue;
    }
    entry.events.add(callback);
    lines.push(`${inner}${callback}: (value) => GeneratedActions.run(`);
    lines.push(`${inner}  context,`);
    lines.push(`${inner}  ${dartString(bindingKey)},`);
    lines.push(`${inner}  ${dartString(event)},`);
    lines.push(`${inner}  value,`);
    lines.push(`${inner}),`);
  }
  const children = component.children ?? [];
  if (children.length && component.type === 'smart_container') {
    entry.children = true;
    // Container children sit at their saved x/y like the runtime
    // canvas, scaled to the container's rendered size.
    const containerWidth = Number(component.position?.width) || 320;
    const containerHeight = Number(component.position?.height) || 180;
    lines.push(`${inner}children: <Widget>[`);
    lines.push(`${inner}  SizedBox(`);
    lines.push(`${inner}    height: ${containerHeight},`);
    lines.push(`${inner}    child: LayoutBuilder(`);
    lines.push(`${inner}      builder: (BuildContext context, BoxConstraints constraints) {`);
    lines.push(`${inner}        final double scaleX = constraints.maxWidth / ${containerWidth};`);
    lines.push(`${inner}        final double scaleY = constraints.maxHeight / ${containerHeight};`);
    lines.push(`${inner}        return Stack(`);
    lines.push(`${inner}          children: <Widget>[`);
    for (const child of children) {
      const position = child.position ?? {};
      // Saved child positions are page-canvas coordinates at page
      // level and container-relative inside popups; a child that
      // fits inside the container at its saved x/y is relative.
      const rawX = Number(position.x) || 0;
      const rawY = Number(position.y) || 0;
      const relative = rawX + (Number(position.width) || 0) <= containerWidth + 60
        && rawY + (Number(position.height) || 0) <= containerHeight + 60
        && (Number(component.position?.x) || 0) > 0;
      const x = relative ? rawX : rawX - (Number(component.position?.x) || 0);
      const y = relative ? rawY : rawY - (Number(component.position?.y) || 0);
      const width = Number(position.width) || 320;
      const height = Number(position.height) || 180;
      const childDart = componentDart(child, page, level + 6, used, bindings)
        .trimEnd().replace(/,$/, '');
      lines.push(`${inner}            Positioned(`);
      lines.push(`${inner}              left: ${x} * scaleX,`);
      lines.push(`${inner}              top: ${y} * scaleY,`);
      lines.push(`${inner}              width: ${width} * scaleX,`);
      lines.push(`${inner}              height: ${height} * scaleY,`);
      lines.push(`${inner}              child: ${childDart.trimStart()},`);
      lines.push(`${inner}            ),`);
    }
    lines.push(`${inner}          ],`);
    lines.push(`${inner}        );`);
    lines.push(`${inner}      },`);
    lines.push(`${inner}    ),`);
    lines.push(`${inner}  ),`);
    lines.push(`${inner}],`);
  } else if (children.length && component.type === 'smart_multipage') {
    entry.pages = true;
    lines.push(`${inner}pages: <SmartMultipagePage>[`);
    for (const child of children) {
      lines.push(`${inner}  SmartMultipagePage(`);
      lines.push(`${inner}    pageKey: ${dartString(child.id)},`);
      if (typeof child.label === 'string') {
        lines.push(`${inner}    label: ${dartString(child.label)},`);
      }
      const childDart = componentDart(child, page, level + 3, used, bindings)
        .trimEnd().replace(/,$/, '');
      lines.push(`${inner}    child: ${childDart.trimStart()},`);
      lines.push(`${inner}  ),`);
    }
    lines.push(`${inner}],`);
  } else if (children.length) {
    fail(`${component.type} (${component.id}) has children but the smart_widgets API only gives children to smart_container and pages to smart_multipage`, where);
  }
  lines.push(`${pad}),`);
  const rendered = lines.join('\n');
  if (component.visible === false || component.properties?.layerPopup === true) {
    // Popups start hidden like the runtime; binding visible opens.
    return `${pad}Visibility(\n${inner}visible: false,\n${inner}child: ${rendered.trimStart()}\n${pad}),`;
  }
  if (false) {
    return `${pad}Visibility(\n${inner}visible: false,\n${inner}child: ${rendered.trimStart()}\n${pad}),`;
  }
  return rendered;
}

function pageDart(pkg, page, className, used, bindings) {
  const roots = page.components;
  let child;
  if (!roots.length) {
    child = 'SizedBox.shrink()';
  } else {
    // Free-canvas layout like the web runtime: roots at their saved
    // x/y/width/height, scaled from canvas size to the viewport.
    const canvasWidth = Number(page.layout?.canvasWidth) || 1440;
    const canvasHeight = Number(page.layout?.canvasHeight) || 900;
    const positioned = roots.map((component) => {
      const position = component.position ?? {};
      const x = Number(position.x) || 0;
      const y = Number(position.y) || 0;
      const width = Number(position.width) || 320;
      const height = Number(position.height) || 180;
      const inner = componentDart(component, page, 7, used, bindings)
        .trimEnd().replace(/,$/, '');
      return [
        '              Positioned(',
        `                left: ${x} * scaleX,`,
        `                top: ${y} * scaleY,`,
        `                width: ${width} * scaleX,`,
        `                height: ${height} * scaleY,`,
        `                child: ${inner.trimStart()},`,
        '              ),',
      ].join('\n');
    }).join('\n');
    child = `LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            final double scaleX = constraints.maxWidth / ${canvasWidth};
            final double scaleY = constraints.maxHeight / ${canvasHeight};
            return Stack(
              children: <Widget>[
${positioned}
              ],
            );
          },
        )`;
  }
  const title = typeof page.label === 'string' ? page.label : page.apiName;
  const componentIds = [];
  const seeds = [];
  const collectIds = (components) => {
    for (const component of components ?? []) {
      componentIds.push(component.id);
      // Multipage/tabs open on their first page like the runtime.
      if ((component.type === 'smart_multipage' || component.type === 'smart_tabs')
        && component.children?.length) {
        seeds.push(`    bindingFor(${dartString(component.id)}).value =`
          + ` const SmartBinding(value: ${dartString(component.children[0].id)});`);
      }
      collectIds(component.children);
    }
  };
  collectIds(roots);
  const appApi = pkg.manifest?.appApiName ?? pkg.manifest?.appId ?? 'app';
  const seedLines = `
  @override
  void initState() {
    super.initState();
${seeds.join('\n')}
    // Load page data from the Go server; each result fills only its
    // own component's controller, rebuilding only that component.
    GeneratedData.loadPage(
      app: ${dartString(appApi)},
      page: ${dartString(page.variantKey ?? page.apiName)},
      bindingFor: bindingFor,
    );
  }
`;
  const idList = componentIds.map((id) => `    ${dartString(id)},`).join('\n');
  return `// Code generated by GO Publish codegen from ${pkg.manifest?.appName ?? 'app'} v${pkg.manifest?.version ?? pkg.ui.version ?? 1}. DO NOT EDIT.
import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';

import '${'..'}/shell.dart';

/// ${title} page (${page.apiName}).
class ${className} extends StatefulWidget {
  const ${className}({super.key});

  @override
  State<${className}> createState() => _${className}State();
}

class _${className}State extends State<${className}> {
  // One stable SmartBindingController per component id: updating one
  // binding rebuilds only that component, never the page or siblings.
  final Map<String, SmartBindingController> _bindings = <String, SmartBindingController>{
    for (final String id in const <String>[
${idList}
    ])
      id: SmartBindingController(),
  };

  SmartBindingController bindingFor(String id) =>
      _bindings.putIfAbsent(id, SmartBindingController.new);
${seedLines}
  @override
  void dispose() {
    for (final SmartBindingController controller in _bindings.values) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return GeneratedPage(
      title: ${dartString(title)},
      child: ${child.trimStart()},
    );
  }
}
`;
}

export function generateDart(pkg, options = {}) {
  droppedProperties.clear();
  const files = new Map();
  const classNames = new NameRegistry();
  const fileNames = new NameRegistry();
  const used = new Map();
  const bindings = pkg.functions.bindings ?? {};
  const pages = [];
  for (const page of pkg.ui.pages) {
    const className = classNames.claim(`${pascal(page.variantKey ?? page.apiName)}Page`);
    const fileName = fileNames.claim(`${snake(page.variantKey ?? page.apiName)}_page`);
    files.set(`web/lib/pages/${fileName}.dart`,
      pageDart(pkg, page, className, used, bindings));
    pages.push({ page, className, fileName });
  }
  const home = pages.find(
    (entry) => entry.page.apiName === (pkg.ui.homePageApiName ?? pkg.ui.pages[0].apiName),
  ) ?? pages[0];
  const imports = pages
    .map((entry) => `import 'pages/${entry.fileName}.dart';`)
    .join('\n');
  const routes = pages
    .map((entry) => `        ${dartString(entry.page.variantKey ?? entry.page.apiName)}: (context) => const ${entry.className}(),`)
    .join('\n');
  const appName = pkg.manifest?.appName ?? pkg.manifest?.appApiName ?? 'App';
  files.set('web/lib/main.dart', `// Code generated by GO Publish codegen from ${appName} v${pkg.manifest?.version ?? pkg.ui.version ?? 1}. DO NOT EDIT.
import 'package:flutter/material.dart';

${imports}

/// Generated web app. Login is always via the platform; the shell
/// binds the session to this tenant app before showing a page. A
/// custom domain is bound to this one app; on the platform the app
/// switcher is used.
class GeneratedApp extends StatelessWidget {
  const GeneratedApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: ${dartString(appName)},
      home: const ${home.className}(),
      routes: <String, WidgetBuilder>{
${routes}
      },
    );
  }
}

void main() {
  runApp(const GeneratedApp());
}
`);
  files.set('web/lib/shell.dart', `// Code generated by GO Publish codegen. DO NOT EDIT.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:smart_widgets/smart_widgets.dart';

/// One generated page frame.
class GeneratedPage extends StatelessWidget {
  const GeneratedPage({super.key, required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // Runtime pages fill the viewport: no app bar, no page scroll.
    return Scaffold(body: SizedBox.expand(child: child));
  }
}

/// Platform session for this tenant app. Login is always via the
/// platform; the shell sets the access token after sign-in. The token
/// is never written into the generated package.
class GeneratedSession {
  static String accessToken = '';
  static String baseUrl = '';

  /// On the platform domain the user is already signed in: the platform's
  /// refresh cookie gives a platform access token, which the Go server
  /// accepts (same session table). Returns false when not signed in.
  static Future<bool> ensure({bool force = false}) async {
    if (accessToken.isNotEmpty && !force) return true;
    try {
      final http.Response response =
          await http.post(Uri.parse('\${baseUrl}/api/auth/refresh'));
      if (response.statusCode != 200) return false;
      final Object? decoded = jsonDecode(response.body);
      if (decoded is Map && decoded['access_token'] is String) {
        accessToken = decoded['access_token'] as String;
        return accessToken.isNotEmpty;
      }
    } catch (error) {
      debugPrint('GeneratedSession.ensure: \$error');
    }
    return false;
  }
}

/// A nested formula/action binding resolved from the Go server.
class GeneratedFormula {
  static Object? binding(String key) {
    debugPrint('GeneratedFormula.binding $key (stub)');
    return null;
  }
}

/// Page data from Agent 2's HTTP API: POST
/// /api/go/apps/{app}/pages/{page}/data returns data keyed by binding
/// key. Each result fills only its component's SmartBindingController
/// (rows, value, options), so only that component rebuilds.
class GeneratedData {
  /// Test/dev override: binding key -> result, no HTTP.
  static Map<String, Object?>? testData;

  // Current page context for action refresh, and the last data seen
  // per binding key so refresh touches only changed components.
  static String currentApp = '';
  static String currentPage = '';
  static SmartBindingController Function(String id)? currentBindingFor;
  static final Map<String, String> _lastSeen = <String, String>{};

  static Future<void> loadPage({
    required String app,
    required String page,
    required SmartBindingController Function(String id) bindingFor,
    Map<String, Object?> values = const <String, Object?>{},
  }) async {
    currentApp = app;
    currentPage = page;
    currentBindingFor = bindingFor;
    GeneratedActions.app = app;
    Map<String, Object?> data;
    if (testData != null) {
      data = testData!;
    } else {
      if (!await GeneratedSession.ensure()) return;
      final http.Response response = await http.post(
        Uri.parse(
            '\${GeneratedSession.baseUrl}/api/go/apps/\$app/pages/\$page/data'),
        headers: <String, String>{
          'Authorization': 'Bearer \${GeneratedSession.accessToken}',
          'Content-Type': 'application/json',
        },
        body: jsonEncode(<String, Object?>{'values': values}),
      );
      if (response.statusCode != 200) {
        debugPrint('GeneratedData.loadPage \$page: \${response.statusCode}');
        return;
      }
      final Object? decoded = jsonDecode(response.body);
      data = decoded is Map && decoded['data'] is Map
          ? Map<String, Object?>.from(decoded['data'] as Map)
          : <String, Object?>{};
    }
    applyData(data, bindingFor);
  }

  /// Applies results only where the data actually changed since last
  /// seen, so an action refresh rebuilds only changed components,
  /// never the whole page.
  static void applyData(
    Map<String, Object?> data,
    SmartBindingController Function(String id) bindingFor,
  ) {
    for (final MapEntry<String, Object?> entry in data.entries) {
      final List<String> parts = entry.key.split('/');
      if (parts.length < 2) continue;
      final String encoded = jsonEncode(entry.value);
      if (_lastSeen[entry.key] == encoded) continue;
      _lastSeen[entry.key] = encoded;
      // visibleFormula / disabledFormula results drive binding
      // state only, preserving rows/value already applied.
      if (entry.key.endsWith('/visibleFormula')) {
        bindingFor(parts[1]).update(
            (SmartBinding current) =>
                current.copyWith(visible: entry.value == true));
      } else if (entry.key.endsWith('/disabledFormula')) {
        bindingFor(parts[1]).update(
            (SmartBinding current) =>
                current.copyWith(disabled: entry.value == true));
      } else {
        applyResult(bindingFor(parts[1]), entry.value);
      }
    }
  }

  /// After an action: apply only changedData from the result
  /// (Agent 2 re-runs queries touching written objects and returns
  /// changedQueryIds + changedData keyed by binding key). No page
  /// re-read; only those components rebuild.
  static Future<void> refreshAfterAction(Object? result) async {
    final SmartBindingController Function(String id)? bindingFor =
        currentBindingFor;
    if (bindingFor == null) return;
    if (result is Map) {
      final Object? changed = result['changedData'];
      if (changed is Map) {
        applyData(Map<String, Object?>.from(changed), bindingFor);
      }
      final Object? values = result['Values'] ?? result['values'];
      if (values is Map) {
        applyData(
          <String, Object?>{
            for (final MapEntry<dynamic, dynamic> entry in values.entries)
              if ('\${entry.key}'.contains('/'))
                '\${entry.key}': entry.value,
          },
          bindingFor,
        );
      }
    }
  }

  static void applyResult(SmartBindingController controller, Object? result) {
    if (result is Map && result['Records'] is List) {
      final List<Map<String, Object?>> rows = <Map<String, Object?>>[
        for (final Object? record in result['Records'] as List)
          if (record is Map) Map<String, Object?>.from(record),
      ];
      controller.update((SmartBinding current) => current.copyWith(
            value: rows.isEmpty ? null : rows.first,
            record: rows.isEmpty ? null : rows.first,
            rows: rows,
            options: <SmartOption>[
              for (final Map<String, Object?> row in rows)
                SmartOption(
                  value: row['Id'] ?? row['id'],
                  label: '\${row['Name'] ?? row['Label'] ?? row['Id'] ?? ''}',
                ),
            ],
          ));
    } else {
      controller.update(
          (SmartBinding current) => current.copyWith(value: result));
    }
  }
}

/// Runs a generated Go action through Agent 2's HTTP API:
/// POST /api/go/apps/{app}/actions {bindingKey, event, values}.
class GeneratedActions {
  static String app = '';

  static Future<void> run(
    BuildContext context,
    String bindingKey,
    String event,
    Object? value,
  ) async {
    if (app.isEmpty || !await GeneratedSession.ensure()) {
      debugPrint('GeneratedActions.run \$bindingKey \$event (no session)');
      return;
    }
    final http.Response response = await http.post(
      Uri.parse('\${GeneratedSession.baseUrl}/api/go/apps/\$app/actions'),
      headers: <String, String>{
        'Authorization': 'Bearer \${GeneratedSession.accessToken}',
        'Content-Type': 'application/json',
      },
      body: jsonEncode(<String, Object?>{
        'bindingKey': bindingKey,
        'event': event,
        'page': GeneratedData.currentPage,
        'values': <String, Object?>{'value': value},
        'requestId': '\$bindingKey:\$event:\${DateTime.now().microsecondsSinceEpoch}',
      }),
    );
    if (response.statusCode != 200) {
      debugPrint('GeneratedActions.run \$bindingKey: \${response.statusCode}');
      return;
    }
    Object? result;
    try {
      result = jsonDecode(response.body);
    } catch (_) {
      result = null;
    }
    if (result is Map && result['result'] is Map) result = result['result'];
    await GeneratedData.refreshAfterAction(result);
  }
}
`);
  const pubName = slug(
    `${pkg.manifest?.tenantSlug ?? 'tenant'}-${pkg.manifest?.appSlug ?? 'app'}`,
    'generated-app',
  ).replace(/-/g, '_');
  files.set('web/pubspec.yaml', `name: ${pubName}
description: Generated GO Publish web app for ${appName}. Do not edit; republish from App Studio.
publish_to: "none"
version: ${Number(pkg.manifest?.version ?? pkg.ui.version ?? 1)}.0.0

environment:
  sdk: ">=3.0.0 <4.0.0"

dependencies:
  flutter:
    sdk: flutter
  smart_widgets:
    path: smart_widgets
  http: ^1.2.0

flutter:
  uses-material-design: true
`);
  files.set('web/analysis_options.yaml', `analyzer:
  language:
    strict-casts: true
    strict-inference: true
    strict-raw-types: true
linter:
  rules:
    - prefer_const_constructors
    - prefer_final_locals
    - require_trailing_commas
`);
  files.set('web/web/index.html', `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta content="IE=Edge" http-equiv="X-UA-Compatible">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${String(appName).replace(/[<>&"]/g, '')}</title>
</head>
<body>
  <script src="flutter_bootstrap.js" async></script>
</body>
</html>
`);
  if (droppedProperties.size) {
    const blocking = [...droppedProperties.keys()]
      .filter((key) => droppedClassification(key) === 'needs widget');
    if (blocking.length && options.blockOnNeedsWidget !== false) {
      fail(`publish blocked: ${blocking.length} dropped properties need widget support: ${blocking.slice(0, 10).join(', ')}`, 'PARITY.md');
    }
    const section = (title, classification) => {
      const lines = [...droppedProperties.entries()]
        .filter(([key]) => droppedClassification(key) === classification)
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => `- ${key}: ${count}`);
      return lines.length ? `## ${title}\n\n${lines.join('\n')}\n` : '';
    };
    files.set('web/PARITY.md',
      '# Dropped properties (not widget parameters)\n\n'
      + 'Host-handled keys are resolved by generated code / the Go '
      + 'server (layout nesting, data.json query filter/object/'
      + 'columns/sort, visible/disabled binding state, page code). '
      + 'Runtime-ignored keys are dead in the web runtime and drop '
      + 'silently. Any other dropped key blocks publish.\n\n'
      + section('Host-handled', 'host-handled')
      + section('Runtime ignores', 'runtime ignores')
      + section('Needs widget (blocks publish)', 'needs widget'));
  }
  if (options.includeSmartWidgetsStub !== false) {
    const usedWidgets = [...used.values()]
      .sort((a, b) => a.className.localeCompare(b.className))
      .map((entry) => ({
        className: entry.className,
        properties: [...entry.properties].sort(),
        events: [...entry.events].sort(),
        children: entry.children,
        pages: entry.pages,
      }));
    files.set('web/smart_widgets/pubspec.yaml', smartWidgetsPubspec());
    files.set('web/smart_widgets/lib/smart_widgets.dart',
      smartWidgetsDart(usedWidgets));
    files.set('web/smart_widgets/analysis_options.yaml',
      files.get('web/analysis_options.yaml'));
  }
  return files;
}
