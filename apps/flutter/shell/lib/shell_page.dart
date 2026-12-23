// One open page of the phone app: its components, their values and the
// actions that run on it. Everything a page does while it is used is the
// shared SmartPageSession, the same as in the GO web app; this file only
// reads what the page is made of from ui.json.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';

import 'page_layout.dart';
import 'smart_component_factory.g.dart';
import 'ui_page_renderer.dart';

/// What a page needs from the app around it.
abstract class ShellPageHost {
  SmartPageServer get server;
  SmartAssets get assets;
  SmartReportApi get reportApi;
  String? get timeZone;

  /// Where message boxes and pop-ups open; null once the app is gone.
  BuildContext? get overlayContext;

  Future<bool> openScreen(SmartPageSession from, SmartScreenRequest request);
  Future<bool> runEffect(SmartPageSession from, Map<Object?, Object?> effect);

  /// What an action must know before it can go on (a finished PDF).
  Future<Object?> answerNeeds(
      SmartPageSession from, Map<Object?, Object?> needs);

  /// Printers, paired screens and which till this is.
  SmartDevices get devices;
  void showNote(String message);
}

/// A saved rule that really runs: a formula with text in it.
bool _hasRule(Object? value) {
  final Object? source =
      value is Map && value['kind'] == 'binding' ? value['source'] : value;
  return source is String
      ? source.trim().isNotEmpty
      : source != null && source is! bool;
}

class ShellPage extends StatefulWidget {
  const ShellPage({
    super.key,
    required this.uiPackage,
    required this.request,
    required this.host,
  });

  final Map<String, dynamic> uiPackage;
  final SmartScreenRequest request;
  final ShellPageHost host;

  @override
  State<ShellPage> createState() => _ShellPageState();
}

class _ShellPageState extends State<ShellPage> {
  final Map<String, SmartBindingController> _bindings =
      <String, SmartBindingController>{};
  final ShellSettings _settings = ShellSettings();
  final Map<String, Map<String, dynamic>> _components =
      <String, Map<String, dynamic>>{};
  // Settings an action gave a component: they win over the page's own.
  final Set<String> _given = <String>{};
  SmartPageSession? _session;
  String? _pageKey;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _choose();
  }

  // The layout saved for this screen size; turning the phone may pick
  // another one, which is a page of its own.
  void _choose() {
    final Size screen = MediaQuery.sizeOf(context);
    final Map<String, dynamic>? page = pickPageVariant(
      <Map<String, dynamic>>[
        for (final Object? page
            in widget.uiPackage['pages'] as List<dynamic>? ?? const <dynamic>[])
          if (page is Map<String, dynamic> &&
              page['apiName'] == widget.request.page)
            page,
      ],
      width: screen.width,
      height: screen.height,
    );
    if (page == null) return;
    final String key =
        page['variantKey'] as String? ?? page['apiName'] as String? ?? '';
    if (key == _pageKey) return;
    _forget();
    _pageKey = key;
    _open(
      key,
      page['components'] as List<dynamic>? ?? const <dynamic>[],
      _lists(page['clears']),
      asksTill: page['asksTill'] == true,
    );
  }

  void _forget() {
    _session?.close();
    _session = null;
    for (final SmartBindingController controller in _bindings.values) {
      controller.dispose();
    }
    _bindings.clear();
    _components.clear();
    _given.clear();
  }

  @override
  void dispose() {
    _forget();
    _settings.dispose();
    super.dispose();
  }

  SmartBindingController _bindingFor(String id) =>
      _bindings.putIfAbsent(id, SmartBindingController.new);

  static Map<String, List<String>> _lists(Object? saved) =>
      <String, List<String>>{
        if (saved is Map)
          for (final MapEntry<Object?, Object?> entry in saved.entries)
            if (entry.value is List)
              '${entry.key}': <String>[
                for (final Object? item in entry.value! as List) '$item',
              ],
      };

  void _open(
      String key, List<dynamic> roots, Map<String, List<String>> clears,
      {bool asksTill = false}) {
    final Map<String, List<String>> collections = <String, List<String>>{};
    final Map<String, String> names = <String, String>{};
    final Set<String> plain = <String>{};
    final Map<String, String> taps = <String, String>{};
    final Map<String, String> changes = <String, String>{};
    final Map<String, List<String>> tabs = <String, List<String>>{};

    final List<SmartPageAction> starts = <SmartPageAction>[];
    final List<SmartPageAction> loads = <SmartPageAction>[];
    final List<SmartPageAction> subs = <SmartPageAction>[];
    final List<String> live = <String>[];
    final Map<SmartPageAction, int> repeats = <SmartPageAction, int>{};

    void read(List<dynamic> components) {
      for (final Object? component in components) {
        if (component is! Map<String, dynamic>) continue;
        final String id = component['id'] as String? ?? '';
        final String type = component['type'] as String? ?? '';
        final List<dynamic> children =
            component['children'] as List<dynamic>? ?? const <dynamic>[];
        final Map<String, dynamic> properties =
            component['properties'] as Map<String, dynamic>? ??
                const <String, dynamic>{};
        _components[id] = component;
        final Object? name = component['stateName'];
        if (name is String) names[id] = name;
        final Object? also = component['collections'];
        if (also is List) collections[id] = also.cast<String>();
        if (type == 'smart_icon' || type == 'smart_image') plain.add(id);
        final List<String> childIds = <String>[
          for (final Object? child in children)
            if (child is Map) '${child['id']}',
        ];
        if (type == 'smart_multipage') tabs[id] = childIds;
        // Tap and change that the widget only reports through its binding.
        final Set<String> own =
            smartComponentEvents[type] ?? const <String>{};
        final String? tap = _actionKey(id, 'click');
        if (tap != null && !own.contains('click')) taps[id] = tap;
        final String? change = _actionKey(id, 'change');
        if (change != null && !own.contains('change')) changes[id] = change;
        // What the page does by itself.
        final Object? flows = properties['actionFlows'];
        final Object? source = flows is Map ? flows['source'] : null;
        final Object? saved = component['events'];
        for (final String event in <String>{
          if (source is Map) ...source.keys.map((Object? name) => '$name'),
          if (saved is Map) ...saved.keys.map((Object? name) => '$name'),
        }) {
          final String? action = _actionKey(id, event);
          if (action == null) continue;
          final SmartPageAction own = SmartPageAction(id, action, event);
          if (event == 'start') {
            starts.add(own);
          } else if (event == 'pageLoad') {
            loads.add(own);
          } else if (event.startsWith('sub_')) {
            subs.add(own);
          } else if (properties['liveFlowRefreshEnabled'] == true) {
            final Object? named = properties['liveFlowRefreshEvents'];
            final Iterable<String> events =
                (named is String ? named : 'refresh')
                    .split(',')
                    .map((String name) => name.trim())
                    .take(3);
            final num every =
                num.tryParse('${properties['liveFlowRefreshIntervalMs']}') ??
                    15000;
            if (events.contains(event)) {
              repeats[own] = every.clamp(5000, 120000).toInt();
            }
          }
        }
        if (properties['liveRefreshEnabled'] == true) live.add(id);
        _bindingFor(id).value = SmartBinding(
          value: childIds.isNotEmpty &&
                  (type == 'smart_multipage' || type == 'smart_tabs')
              ? childIds.first
              : null,
          // Hidden or switched off until the server has worked out the rule.
          visible: _hasRule(properties['visibleFormula']) ? false : null,
          disabled: _hasRule(properties['disabledFormula']) ? true : null,
          reportApi:
              type == 'smart_report_builder' ? widget.host.reportApi : null,
          timeZone: widget.host.timeZone,
          onSortRequest: type == 'smart_table'
              ? (Map<String, Object?> view) async {
                  _session?.values
                    ?..save('sortField', view['sortField'])
                    ..save('sortDirection', view['sortDirection']);
                  await _session?.load();
                }
              : null,
        );
        read(children);
      }
    }

    // The keys of actions are read from _pageKey.
    read(roots);
    _session = SmartPageSession(
      page: key,
      server: widget.host.server,
      bindingFor: _bindingFor,
      context: () => mounted ? context : null,
      host: () => widget.host.overlayContext,
      onSetting: _onSetting,
      onLook: _onLook,
      onScreen: widget.host.openScreen,
      onEffect: widget.host.runEffect,
      onNeeds: widget.host.answerNeeds,
      onWarning: widget.host.showNote,
      names: names,
      collections: collections,
      clears: clears,
      recordId: widget.request.recordId,
    )..start(
        ids: _components.keys.toList(),
        plain: plain,
        tapActions: taps,
        changeActions: changes,
        tabs: tabs,
        request: widget.request,
        schedule: SmartPageSchedule(
          opens: <SmartPageAction>[...starts, ...loads],
          subs: subs,
          live: live,
          repeats: repeats,
        ),
      );
    final SmartPageSession session = _session!;
    for (final MapEntry<String, Map<String, dynamic>> component
        in _components.entries) {
      if (component.value['type'] == 'smart_paired_screens') {
        unawaited(widget.host.devices.pairedScreens(session, component.key));
      }
    }
    if (asksTill && !SmartPaperScope.isPaper(context)) {
      unawaited(widget.host.devices.askTill());
    }
  }

  /// The action saved for [event] of component [id]; null when none is.
  String? _actionKey(String id, String event) {
    final Map<String, dynamic>? component = _components[id];
    final Object? properties = component?['properties'];
    final Object? flows = properties is Map ? properties['actionFlows'] : null;
    if (flows is Map &&
        flows['kind'] == 'binding' &&
        flows['functionsKey'] is String) {
      final Object? source = flows['source'];
      if (source is Map ? source.containsKey(event) : event == 'click') {
        return flows['functionsKey'] as String;
      }
    }
    final Object? events = component?['events'];
    return events is Map && events.containsKey(event)
        ? '$_pageKey/$id/event:$event'
        : null;
  }

  // Rows, shown text, value and rights went to the component's binding.
  void _onSetting(String key, Object? value) {
    if (key.contains('#')) return;
    final List<String> parts = key.split('/');
    final String name = parts.skip(2).join('/');
    if (name.isEmpty ||
        _given.contains('${parts[1]}/$name') ||
        smartBindingWithResult(const SmartBinding(), name, value) != null) {
      return;
    }
    _settings.set(parts[1], name, value);
  }

  void _onLook(String id, String property, Object? value) {
    final bool button = _components[id]?['type'] == 'smart_button';
    final bool caption = property.toLowerCase() == 'caption';
    for (final String name in smartLookSettings(property, button: button)) {
      // A blank colour goes back to the design.
      final bool blank = !caption && '${value ?? ''}'.isEmpty;
      blank ? _given.remove('$id/$name') : _given.add('$id/$name');
      _settings.set(id, name, blank ? null : value);
    }
  }

  FutureOr<void> _onAction(String id, String event, Object? value) {
    String name = event;
    if (event == 'qtyIcon') {
      // A cart button's own action, else the shared one.
      final Object? delta = value is Map ? value['delta'] : null;
      final String own = delta == 1
          ? 'qtyIncrease'
          : delta == -1
              ? 'qtyDecrease'
              : event;
      if (_actionKey(id, own) != null) name = own;
    }
    final String? key = _actionKey(id, name);
    return key == null ? null : _session?.run(id, key, name, value);
  }

  @override
  Widget build(BuildContext context) => UiPageRenderer(
        uiPackage: widget.uiPackage,
        pageApiName: widget.request.page,
        bindings: _bindings,
        settings: _settings,
        assets: widget.host.assets,
        reportApi: widget.host.reportApi,
        timeZone: widget.host.timeZone,
        onAction: _onAction,
        paper: SmartPaperScope.isPaper(context) ? _session : null,
      );
}
