// Renders one page of a GO Publish ui.json (Agent 1 contract) with
// smart_widgets, copying the web runtime layout exactly
// (pageComponentLayout.ts / TemplatePageRuntime / ResponsivePageCanvas):
// variant picked by viewport width, template regions with 14px grid gap,
// free-canvas absolute positions scaled like the published app screen,
// container children absolute in canvas and flowing in template,
// MultiPage children filling the page area. One stable
// SmartBindingController per component id (owner rebuild rule: a
// component rebuilds only when its own binding changes, never the
// page). Resolved values are written into that component's controller
// by the host/data engine; binding onChange/onTap route the action
// with componentId + functionsKey through a stub transport (no server
// yet). No login/fetch/offline here.
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/widgets.dart';
import 'package:smart_widgets/smart_widgets.dart';

import 'page_layout.dart';
import 'smart_component_factory.g.dart';

/// A component event, as the web onAction({event, value}) plus the id of
/// the component that fired it, so the shell can route it to the server.
typedef ShellActionCallback = FutureOr<void> Function(
    String componentId, String event, Object? value);

/// Binding action transport (stub until Agent 2 server wiring): the
/// host receives the component id, the ui.json functionsKey of the
/// binding that fired, the event ('change' / 'tap') and the value.
/// The host then writes resolved values back into that component's
/// controller only.
typedef ShellBindingActionCallback = void Function(
    String componentId, String? functionsKey, String event, Object? value);

/// Table server-sort request from one component: the web view object
/// ({sortField, sortDirection} or {} for no server sort).
typedef ShellTableSortCallback = void Function(
    String componentId, Map<String, Object?> view);

/// How a free canvas fits its area. appScreen is the published app
/// (web .md-app-runtime: fit width+height like a slide, long page fits
/// width and scrolls, no extra-width widening). widthFirst is the web
/// non-app canvas (builder preview / embedded): fit width only, never
/// enlarge, and a wider viewport widens right/covering surfaces by the
/// extra width instead of leaving a band.
enum ShellCanvasFit { appScreen, widthFirst }

/// The server's answers to formulas on ordinary settings (colour,
/// caption, size...), per component. One notifier per component id: an
/// answer redraws only the component it belongs to.
class ShellSettings {
  final Map<String, ValueNotifier<Map<String, Object?>>> _components = {};

  ValueNotifier<Map<String, Object?>> of(String componentId) =>
      _components.putIfAbsent(componentId,
          () => ValueNotifier<Map<String, Object?>>(const <String, Object?>{}));

  void set(String componentId, String property, Object? value) {
    final ValueNotifier<Map<String, Object?>> settings = of(componentId);
    if (settings.value.containsKey(property) &&
        settings.value[property] == value) {
      return;
    }
    settings.value = <String, Object?>{...settings.value, property: value};
  }

  /// A new page or sign-out: every answer is forgotten.
  void clear() {
    for (final ValueNotifier<Map<String, Object?>> settings
        in _components.values) {
      settings.value = const <String, Object?>{};
    }
  }

  void dispose() {
    for (final ValueNotifier<Map<String, Object?>> settings
        in _components.values) {
      settings.dispose();
    }
  }
}

class _SettingsScope extends InheritedWidget {
  const _SettingsScope({required this.settings, required super.child});

  final ShellSettings settings;

  static ShellSettings? of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_SettingsScope>()?.settings;

  @override
  bool updateShouldNotify(_SettingsScope oldWidget) =>
      oldWidget.settings != settings;
}

/// Settings whose saved source the widget needs, answered or not: its
/// own row lists, and boxes that decide display/input from it.
bool _keepsSource(String type, String property) =>
    const {'collectionFormula', 'selectorOptionsFormula'}.contains(property) ||
    property == 'textSource' &&
        const {'smart_text', 'smart_qr', 'smart_table'}.contains(type);

/// The settings to draw with: a saved formula is replaced by the
/// server's answer, a plain saved value stays, and a formula with no
/// answer yet is left out so its text never shows.
Map<String, dynamic> shellResolvedProperties(String type,
    Map<String, dynamic> saved, Map<String, Object?> answers) {
  final Map<String, dynamic> out = <String, dynamic>{};
  saved.forEach((String name, dynamic value) {
    if (value is! Map || value['kind'] != 'binding') {
      out[name] = answers[name] ?? value;
    } else if (value['answer'] == 'plain' ||
        value['answer'] == 'row' ||
        _keepsSource(type, name)) {
      out[name] = value['source'];
    } else if (answers.containsKey(name)) {
      out[name] = answers[name];
    }
  });
  // Set by an action (PROPERTY) on a setting that was never saved.
  answers.forEach((String name, Object? value) {
    if (!saved.containsKey(name)) out[name] = value;
  });
  return out;
}

/// One ui.json page as a widget tree.
class UiPageRenderer extends StatefulWidget {
  const UiPageRenderer({
    super.key,
    required this.uiPackage,
    this.pageApiName,
    this.onAction,
    this.onBindingAction,
    this.bindings,
    this.settings,
    this.assets,
    this.reportApi,
    this.timeZone,
    this.onTableSortRequest,
    this.overlayOpen = false,
    this.canvasFit = ShellCanvasFit.appScreen,
    this.paper,
  });

  final Map<String, dynamic> uiPackage;
  final String? pageApiName;
  final ShellActionCallback? onAction;
  final ShellBindingActionCallback? onBindingAction;

  /// Host-owned binding controllers by component id. When supplied,
  /// the shell uses these exact stable instances (host writes resolved
  /// values into them; only that component rebuilds) and creates any
  /// missing ones in the same map. When null, the shell owns its map.
  final Map<String, SmartBindingController>? bindings;

  /// Formula answers for ordinary settings, owned by the host.
  final ShellSettings? settings;

  /// Tenant asset resolution, supplied once per page (SmartAssetsScope).
  /// The host builds baseUrl from the Go server package root and
  /// assetPaths from the manifest mapping.
  final SmartAssets? assets;

  /// Report routes for smart_report_builder, wired into its binding.
  final SmartReportApi? reportApi;

  /// Business time zone wired into every binding (calendar fallback,
  /// report run/preview/export).
  final String? timeZone;

  /// Table server sort: host refetches that component's rows.
  final ShellTableSortCallback? onTableSortRequest;

  /// Rail checkout overlay (web layoutState.basketOpen): the sidebar
  /// row covers the whole rail grid while open.
  final bool overlayOpen;

  final ShellCanvasFit canvasFit;

  /// Set for a print template: it is drawn at its own size, on paper.
  final SmartPageSession? paper;

  @override
  State<UiPageRenderer> createState() => _UiPageRendererState();
}

class _UiPageRendererState extends State<UiPageRenderer> {
  final Map<String, SmartBindingController> _ownBindings = {};

  Map<String, SmartBindingController> get _bindings =>
      widget.bindings ?? _ownBindings;

  @override
  void dispose() {
    if (widget.bindings == null) {
      for (final SmartBindingController controller in _ownBindings.values) {
        controller.dispose();
      }
    }
    super.dispose();
  }

  /// The one stable controller for a component id, created once from
  /// its ui.json bindings/events. Never swapped afterwards.
  SmartBindingController _bindingFor(Map<String, dynamic> component) {
    final String componentId = component['id'] as String? ?? '';
    final SmartBindingController? existing = _bindings[componentId];
    if (existing != null) return existing;
    final Map<String, String> functionsKeys = {};
    final Map<String, dynamic> properties =
        component['properties'] as Map<String, dynamic>? ?? const {};
    for (final MapEntry<String, dynamic> entry in properties.entries) {
      final Object? value = entry.value;
      if (value is Map && value['kind'] == 'binding') {
        final Object? key = value['functionsKey'];
        if (key is String) functionsKeys[entry.key] = key;
      }
    }
    String? keyFor(String event) => event == 'tap'
        ? functionsKeys['actionFlows'] ??
            (functionsKeys.isEmpty ? null : functionsKeys.values.first)
        : (functionsKeys.isEmpty ? null : functionsKeys.values.first);
    final String componentType = component['type'] as String? ?? '';
    late final SmartBindingController controller;
    controller = SmartBindingController(SmartBinding(
      reportApi:
          componentType == 'smart_report_builder' ? widget.reportApi : null,
      timeZone: widget.timeZone,
      onSortRequest:
          componentType == 'smart_table' && widget.onTableSortRequest != null
              ? (Map<String, Object?> view) async =>
                  widget.onTableSortRequest!(componentId, view)
              : null,
      onChange: (Object? value) async {
        if (widget.onBindingAction != null) {
          widget.onBindingAction!(
              componentId, keyFor('change'), 'change', value);
        } else {
          // Stub transport: no server yet, so the shell accepts the
          // value locally - into this component's controller only.
          // The saved-event callback routes the action (no double
          // fire); textbox has no saved event, so route its change.
          controller.setValue(value);
          if (component['type'] == 'smart_textbox') {
            widget.onAction?.call(componentId, 'change', value);
          }
        }
      },
      onTap: (Object? value) async {
        if (widget.onBindingAction != null) {
          widget.onBindingAction!(componentId, keyFor('tap'), 'tap', value);
        } else {
          // Saved click event routes the action; no double fire.
        }
      },
    ));
    _bindings[componentId] = controller;
    return controller;
  }

  @override
  Widget build(BuildContext context) {
    final Map<String, dynamic> uiPackage = widget.uiPackage;
    final String? pageApiName = widget.pageApiName;
    final ShellActionCallback? onAction = widget.onAction;
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        // Paper has no size of its own yet: its layout is this screen's.
        final Size open = widget.paper == null
            ? const Size(1280, 800)
            : MediaQuery.sizeOf(context);
        final double width =
            constraints.hasBoundedWidth ? constraints.maxWidth : open.width;
        final double height =
            constraints.hasBoundedHeight ? constraints.maxHeight : open.height;
        final List<Map<String, dynamic>> pages = [
          for (final dynamic page
              in uiPackage['pages'] as List<dynamic>? ?? const [])
            if (page is Map<String, dynamic>) page,
        ];
        final String wanted =
            pageApiName ?? uiPackage['homePageApiName'] as String? ?? '';
        List<Map<String, dynamic>> candidates = [
          for (final Map<String, dynamic> page in pages)
            if (page['apiName'] == wanted) page,
        ];
        if (candidates.isEmpty && pages.isNotEmpty) {
          candidates = [
            for (final Map<String, dynamic> page in pages)
              if (page['apiName'] == pages.first['apiName']) page,
          ];
        }
        final Map<String, dynamic>? page =
            pickPageVariant(candidates, width: width, height: height);
        if (page == null) {
          return const _Placeholder(label: 'No page in ui.json');
        }
        final Map<String, dynamic> layout =
            page['layout'] as Map<String, dynamic>? ?? const {};
        final Map<String, dynamic> meta =
            page['meta'] as Map<String, dynamic>? ?? const {};
        final String mode = layout['mode'] as String? ??
            meta['layoutMode'] as String? ??
            'template';
        final String device = formFactor(width, height);
        final List<Map<String, dynamic>> roots = [
          for (final dynamic component
              in page['components'] as List<dynamic>? ?? const [])
            if (component is Map<String, dynamic> &&
                !componentHidden(component, device: device))
              component,
        ];
        final Color background = smartColorForShell(
                layout['canvasFillColor'] as String? ??
                    meta['canvasFillColor'] as String?) ??
            const Color(0xFFFFFFFF);
        final bool standalone = pageStandalonePresentation(page);
        final Widget body = mode == 'free-canvas' || widget.paper != null
            ? _FreeCanvasPage(
                roots: roots,
                canvasWidth: (layout['canvasWidth'] as num?)?.toDouble() ??
                    (meta['canvasWidth'] as num?)?.toDouble() ??
                    1920,
                canvasHeight: (layout['canvasHeight'] as num?)?.toDouble() ??
                    (meta['canvasHeight'] as num?)?.toDouble() ??
                    1080,
                availableWidth: width,
                availableHeight: height,
                device: device,
                onAction: onAction,
                bindingFor: _bindingFor,
                standalone: standalone,
                canvasFit: widget.canvasFit,
                fill: background,
                paper: widget.paper,
                paperFill: layout['canvasFillColor'] as String?,
              )
            : _TemplatePage(
                roots: roots,
                template: layout['template'] as String? ??
                    meta['template'] as String? ??
                    'one-region',
                device: device,
                onAction: onAction,
                bindingFor: _bindingFor,
                // Web: fullscreen only for a standalone template page.
                fullscreen: standalone,
                phone: device == 'Phone',
                layoutVariant: pagePresentationLayout(page),
                overlayOpen: widget.overlayOpen,
                canvasFillColor: layout['canvasFillColor'] as String? ??
                    meta['canvasFillColor'] as String?,
              );
        final ShellSettings? settings = widget.settings;
        final Widget pageBody = ColoredBox(
          // Round a page smaller than the screen; the page draws its own fill.
          color: mode == 'free-canvas' && !standalone
              ? smartPageSurround
              : background,
          child: settings == null
              ? body
              : _SettingsScope(settings: settings, child: body),
        );
        final SmartAssets? assets = widget.assets;
        return assets == null
            ? pageBody
            : SmartAssetsScope(assets: assets, child: pageBody);
      },
    );
  }
}

/// smartColor is internal to smart_widgets helpers; shell colour parsing
/// for page background only.
Color? smartColorForShell(String? value) {
  if (value == null) return null;
  final RegExpMatch? match =
      RegExp(r'^#([0-9a-fA-F]{6})$').firstMatch(value.trim());
  if (match == null) return null;
  return Color(0xFF000000 | int.parse(match.group(1)!, radix: 16));
}

class _FreeCanvasPage extends StatelessWidget {
  const _FreeCanvasPage({
    required this.roots,
    required this.canvasWidth,
    required this.canvasHeight,
    required this.availableWidth,
    required this.availableHeight,
    required this.device,
    required this.onAction,
    required this.bindingFor,
    required this.standalone,
    required this.canvasFit,
    required this.fill,
    this.paper,
    this.paperFill,
  });

  final List<Map<String, dynamic>> roots;
  final SmartPageSession? paper;
  final String? paperFill;
  final bool standalone;
  final ShellCanvasFit canvasFit;
  final Color fill;
  final double canvasWidth;
  final double canvasHeight;
  final double availableWidth;
  final double availableHeight;
  final String device;
  final ShellActionCallback? onAction;
  final SmartBindingController Function(Map<String, dynamic> component)
      bindingFor;

  @override
  Widget build(BuildContext context) {
    // Standalone free-canvas (web ResponsivePageCanvas): scale 1,
    // canvas is 100% x 100dvh, extra width 0, frame clips.
    // Width-first: fit width only (never enlarge); a wider viewport
    // gives the extra width to right/covering surfaces.
    final bool widthFirst =
        !standalone && canvasFit == ShellCanvasFit.widthFirst;
    final ({double scale, bool scrolls}) sizing = standalone
        ? (scale: 1.0, scrolls: false)
        : widthFirst
            ? (
                scale: canvasWidthScale(canvasWidth, availableWidth),
                scrolls: canvasHeight *
                        canvasWidthScale(canvasWidth, availableWidth) >
                    availableHeight,
              )
            : canvasScale(
                canvasWidth: canvasWidth,
                canvasHeight: canvasHeight,
                availableWidth: availableWidth,
                availableHeight: availableHeight,
              );
    final double extraWidth =
        widthFirst ? canvasExtraWidth(canvasWidth, availableWidth) : 0;
    final double? rightColumn = extraWidth > 0
        ? rightColumnStart(roots,
            canvasWidth: canvasWidth, canvasHeight: canvasHeight)
        : null;
    final List<Map<String, dynamic>> ordered = [...roots];
    // Stable z-order: array order, layoutStyle.zIndex on top.
    final Map<Map<String, dynamic>, int> order = {
      for (int index = 0; index < ordered.length; index++)
        ordered[index]: index,
    };
    ordered.sort((a, b) {
      final double zA =
          (componentLayoutStyle(a, device: device)['zIndex'] as num?)
                  ?.toDouble() ??
              0;
      final double zB =
          (componentLayoutStyle(b, device: device)['zIndex'] as num?)
                  ?.toDouble() ??
              0;
      return zA != zB ? zA.compareTo(zB) : order[a]!.compareTo(order[b]!);
    });
    final SmartPageSession? page = paper;
    if (page != null) {
      return SmartPaperCanvas(
        canvasWidth: canvasWidth,
        canvasHeight: canvasHeight,
        canvasFillColor: paperFill,
        session: page,
        children: <Widget>[
          for (final Map<String, dynamic> component in ordered)
            Positioned(
              left: canvasFrame(component).left,
              top: canvasFrame(component).top,
              width: canvasFrame(component).width,
              height: canvasFrame(component).height,
              child: _ComponentRenderer(
                component: component,
                canvasMode: true,
                device: device,
                onAction: onAction,
                bindingFor: bindingFor,
              ),
            ),
        ],
      );
    }
    final Widget canvas = SizedBox(
      width: standalone ? availableWidth : canvasWidth + extraWidth,
      height: standalone ? availableHeight : canvasHeight,
      child: Stack(
        clipBehavior: Clip.hardEdge,
        children: [
          for (final Map<String, dynamic> component in ordered)
            if (standalone && componentStandalonePresentation(component))
              // Web: the standalone component itself fills the screen.
              Positioned.fill(
                child: _ComponentRenderer(
                  component: component,
                  canvasMode: true,
                  device: device,
                  onAction: onAction,
                  bindingFor: bindingFor,
                ),
              )
            else
              Positioned(
                left: extraWidthFrame(component,
                        canvasWidth: canvasWidth,
                        extraWidth: extraWidth,
                        rightColumn: rightColumn)
                    .left,
                top: canvasFrame(component).top,
                width: extraWidthFrame(component,
                        canvasWidth: canvasWidth,
                        extraWidth: extraWidth,
                        rightColumn: rightColumn)
                    .width,
                height: canvasFrame(component).height,
                child: _ComponentRenderer(
                  component: component,
                  canvasMode: true,
                  device: device,
                  onAction: onAction,
                  bindingFor: bindingFor,
                ),
              ),
        ],
      ),
    );
    if (standalone) return ClipRect(child: canvas);
    final double frameHeight = (canvasHeight * sizing.scale).floorToDouble();
    final double marginLeft = widthFirst
        ? 0
        : math.max(
            0,
            ((availableWidth - canvasWidth * sizing.scale) / 2)
                .floorToDouble());
    final Widget scaled = SizedBox(
      height: sizing.scrolls ? frameHeight : availableHeight,
      child: Padding(
        padding: EdgeInsets.only(left: marginLeft),
        child: SmartScaledCanvas(
          width: canvasWidth + extraWidth,
          height: canvasHeight,
          scale: sizing.scale,
          child: ColoredBox(color: fill, child: canvas),
        ),
      ),
    );
    return sizing.scrolls
        ? SingleChildScrollView(child: scaled)
        : ClipRect(child: scaled);
  }
}

class _TemplatePage extends StatelessWidget {
  const _TemplatePage({
    required this.roots,
    required this.template,
    required this.device,
    required this.onAction,
    required this.bindingFor,
    required this.fullscreen,
    required this.phone,
    required this.layoutVariant,
    required this.overlayOpen,
    required this.canvasFillColor,
  });

  final List<Map<String, dynamic>> roots;
  final String template;
  final String device;
  final ShellActionCallback? onAction;
  final SmartBindingController Function(Map<String, dynamic> component)
      bindingFor;

  /// Standalone template presentation (TemplatePageRuntimeLayout):
  /// full height, no page heading, regions in a grid; the
  /// 'rail-checkout' variant puts header in a left rail, main beside
  /// it and the sidebar as a bottom bar (overlay covers all).
  final bool fullscreen;
  final bool phone;
  final String? layoutVariant;
  final bool overlayOpen;
  final String? canvasFillColor;

  List<Map<String, dynamic>> _region(String region) => [
        for (final Map<String, dynamic> component in roots)
          if ((component['region'] as String? ?? 'main') == region) component,
      ];

  Widget _column(List<Map<String, dynamic>> components,
      {bool fillHeight = false, double gap = 14}) {
    final List<Widget> children = [
      for (int index = 0; index < components.length; index++) ...[
        if (index > 0 && gap > 0) SizedBox(height: gap),
        if (fillHeight && componentFillRegion(components[index]))
          Expanded(
            child: _FlowComponent(
                component: components[index],
                device: device,
                onAction: onAction,
                bindingFor: bindingFor,
                fillHeight: true),
          )
        else
          _FlowComponent(
              component: components[index],
              device: device,
              onAction: onAction,
              bindingFor: bindingFor),
      ],
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: fillHeight ? MainAxisSize.max : MainAxisSize.min,
      children: children,
    );
  }

  /// One fullscreen/rail region: scrolls like the web region, unless a
  /// component has fillRegion - then the column takes the full region
  /// height and that component expands to fill it (web height:100%).
  Widget _regionBody(List<Map<String, dynamic>> components,
      {EdgeInsets padding = EdgeInsets.zero, double gap = 14}) {
    final bool fills = components.any(componentFillRegion);
    final Widget column = _column(components, fillHeight: fills, gap: gap);
    return Padding(
      padding: padding,
      child: fills ? column : SingleChildScrollView(child: column),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool hasSidebar =
        template == 'main-sidebar' || template == 'header-main-sidebar';
    final List<Map<String, dynamic>> header = _region('header');
    final List<Map<String, dynamic>> main = _region('main');
    final List<Map<String, dynamic>> sidebar =
        hasSidebar ? _region('sidebar') : const [];
    if (!fullscreen) {
      return SmartTemplateFrame(
        fill: smartColorForShell(canvasFillColor),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Header parts touch each other and what follows.
            _column(header, gap: 0),
            if (!hasSidebar)
              _column(main)
            else if (MediaQuery.sizeOf(context).width <= 600) ...[
              _column(main),
              const SizedBox(height: 14),
              _column(sidebar),
            ] else
              LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) {
                  // grid-template-columns: minmax(0,2fr) minmax(220px,1fr), gap 14.
                  final double sidebarWidth =
                      math.max(220, (constraints.maxWidth - 14) / 3);
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: _column(main)),
                      const SizedBox(width: 14),
                      SizedBox(width: sidebarWidth, child: _column(sidebar)),
                    ],
                  );
                },
              ),
          ],
        ),
      );
    }
    final bool rail = layoutVariant == 'rail-checkout';
    final Color background =
        smartColorForShell(canvasFillColor) ?? const Color(0xFFF7F7F7);
    if (rail) {
      // Grid: columns (phone 132 / else 224) + 1fr, rows 1fr + 84.
      final Widget grid = Column(
        children: [
          Expanded(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  width: phone ? 132 : 224,
                  decoration: const BoxDecoration(
                    color: Color(0xFFFFFFFF),
                    border: Border(right: BorderSide(color: Color(0xFFEEEEEE))),
                  ),
                  child: _regionBody(header, gap: 0),
                ),
                Expanded(
                  child: ColoredBox(
                    color: smartColorForShell(canvasFillColor) ??
                        const Color(0xFFF8F8F8),
                    child: _regionBody(main,
                        gap: 0, padding: EdgeInsets.all(phone ? 10 : 24)),
                  ),
                ),
              ],
            ),
          ),
          if (hasSidebar)
            Container(
              height: 84,
              decoration: BoxDecoration(
                // Overlay open: the sidebar element itself moves to
                // cover the grid (web gridRow 1 / -1, transparent).
                color: overlayOpen
                    ? const Color(0x00000000)
                    : const Color(0xFFFFFFFF),
                border: overlayOpen
                    ? null
                    : const Border(top: BorderSide(color: Color(0xFFE9E9E9))),
              ),
              child: overlayOpen
                  ? null
                  : _column(sidebar, fillHeight: true, gap: 0),
            ),
        ],
      );
      return ColoredBox(
        color: background,
        child: hasSidebar && overlayOpen
            ? Stack(children: [
                grid,
                Positioned.fill(child: _column(sidebar, fillHeight: true)),
              ])
            : grid,
      );
    }
    // Fullscreen, no rail: header above, main (+ sidebar column
    // minmax(300px,30%) when not phone) below, each region scrolls.
    return ColoredBox(
      color: background,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (header.isNotEmpty) _column(header, gap: 0),
          Expanded(
            child: LayoutBuilder(
              builder: (BuildContext context, BoxConstraints constraints) {
                // grid-template-columns: minmax(0,1fr) minmax(300px,30%);
                // phone: one column (sidebar below main in the grid row
                // order the web emits - main then sidebar stacked by the
                // single column; here sidebar takes the lower half).
                final double sidebarWidth = hasSidebar && !phone
                    ? math.max(300, constraints.maxWidth * 0.30)
                    : 0;
                final Widget mainRegion =
                    _regionBody(main, padding: EdgeInsets.all(phone ? 12 : 20));
                final Widget sidebarRegion = Container(
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFFFFF),
                    border: phone
                        ? null
                        : const Border(
                            left: BorderSide(color: Color(0xFFE8E8E8))),
                  ),
                  child: _regionBody(sidebar),
                );
                if (!hasSidebar) return mainRegion;
                if (phone) {
                  return Column(children: [
                    Expanded(child: mainRegion),
                    Expanded(child: sidebarRegion),
                  ]);
                }
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: mainRegion),
                    SizedBox(width: sidebarWidth, child: sidebarRegion),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

/// A component in template/flow layout: full region width, intrinsic or
/// footprint height, layoutStyle width/height/padding/margin/opacity.
class _FlowComponent extends StatelessWidget {
  const _FlowComponent(
      {required this.component,
      required this.device,
      required this.onAction,
      required this.bindingFor,
      this.fillHeight = false});

  /// Parent gives this component the full region height (fillRegion).
  final bool fillHeight;

  final Map<String, dynamic> component;
  final String device;
  final ShellActionCallback? onAction;
  final SmartBindingController Function(Map<String, dynamic> component)
      bindingFor;

  @override
  Widget build(BuildContext context) {
    final Map<String, dynamic> layoutStyle =
        componentLayoutStyle(component, device: device);
    final String type = component['type'] as String? ?? '';
    final Map<String, dynamic> properties =
        component['properties'] as Map<String, dynamic>? ?? const {};
    final double? height = (layoutStyle['height'] as num?)?.toDouble() ??
        (properties['height'] is num
            ? (properties['height'] as num).toDouble()
            : null) ??
        flowFootprintHeights[type] ??
        (type == 'smart_container' ? null : 64);
    Widget rendered = _ComponentRenderer(
        component: component,
        canvasMode: false,
        device: device,
        onAction: onAction,
        bindingFor: bindingFor);
    if (fillHeight && componentFillRegion(component)) {
      // fillRegion: height 100% of the region (parent Expanded in a
      // fill-height column; in a plain column this is a no-op stretch).
      rendered = SizedBox.expand(child: rendered);
    } else if (height != null) {
      rendered = SizedBox(height: height, child: rendered);
    }
    final double? width = (layoutStyle['width'] as num?)?.toDouble();
    if (width != null) {
      rendered = Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(width: width, child: rendered));
    }
    final double padding = (layoutStyle['padding'] as num?)?.toDouble() ?? 0;
    if (padding > 0) {
      rendered = Padding(padding: EdgeInsets.all(padding), child: rendered);
    }
    final double margin = (layoutStyle['margin'] as num?)?.toDouble() ?? 0;
    if (margin > 0) {
      rendered = Padding(padding: EdgeInsets.all(margin), child: rendered);
    }
    final double? opacity = (layoutStyle['opacity'] as num?)?.toDouble();
    if (opacity != null && opacity < 1) {
      rendered = Opacity(opacity: opacity.clamp(0, 1), child: rendered);
    }
    // templatePlacement: translate + rotate about the centre, flow
    // unchanged (web transform, transformOrigin center center).
    final ({double x, double y, double rotation})? placement =
        templatePlacement(component);
    if (placement != null) {
      rendered = Transform.translate(
        offset: Offset(placement.x, placement.y),
        child: Transform.rotate(
          angle: placement.rotation * math.pi / 180,
          child: rendered,
        ),
      );
    }
    return rendered;
  }
}

class _ComponentRenderer extends StatelessWidget {
  const _ComponentRenderer({
    required this.component,
    required this.canvasMode,
    required this.device,
    required this.onAction,
    required this.bindingFor,
  });

  final Map<String, dynamic> component;
  final bool canvasMode;
  final String device;
  final ShellActionCallback? onAction;
  final SmartBindingController Function(Map<String, dynamic> component)
      bindingFor;

  String get _id => component['id'] as String? ?? '';
  String get _type => component['type'] as String? ?? '';
  String get _label => component['label'] as String? ?? '';

  /// Properties with gradient companions substituted like the web
  /// applyFillGradients: backgroundColorGradient '180:#a:#b' becomes
  /// backgroundColor 'linear-gradient(180deg,#a,#b)'.
  Map<String, dynamic> get _properties {
    final Map<String, dynamic> raw =
        component['properties'] as Map<String, dynamic>? ?? const {};
    Map<String, dynamic>? substituted;
    for (final MapEntry<String, dynamic> entry in raw.entries) {
      if (!entry.key.endsWith('Gradient')) continue;
      final String base = entry.key.substring(0, entry.key.length - 8);
      final RegExpMatch? match =
          RegExp(r'^(\d{1,3}):(#[0-9a-fA-F]{6}):(#[0-9a-fA-F]{6})$')
              .firstMatch('${entry.value}'.trim());
      if (match == null) continue;
      final int angle = int.parse(match.group(1)!);
      if (!const [180, 135, 90, 45].contains(angle)) continue;
      if (RegExp(r'border|label|text|value|iconcolor|shadowcolor',
              caseSensitive: false)
          .hasMatch(base)) {
        continue;
      }
      substituted ??= {...raw};
      substituted[base] =
          'linear-gradient(${angle}deg,${match.group(2)},${match.group(3)})';
    }
    return substituted ?? raw;
  }

  List<Map<String, dynamic>> get _children => [
        for (final dynamic child
            in component['children'] as List<dynamic>? ?? const [])
          if (child is Map<String, dynamic> &&
              !componentHidden(child, device: device))
            child,
      ];

  FutureOr<void> _fire(String event, Object? value) =>
      onAction?.call(_id, event, value);

  /// Container children: absolute in free-canvas (nestedCanvasStyle),
  /// flowing column in template. No-position canvas children stack
  /// full-width, min-height 40.
  List<Widget> _containerChildren() {
    if (!canvasMode) {
      final double gap =
          (componentLayoutStyle(component, device: device)['gap'] as num?)
                  ?.toDouble() ??
              0;
      return [
        for (int index = 0; index < _children.length; index++) ...[
          if (index > 0 && gap > 0) SizedBox(height: gap),
          _FlowComponent(
              component: _children[index],
              device: device,
              onAction: onAction,
              bindingFor: bindingFor),
        ],
      ];
    }
    final List<Map<String, dynamic>> positioned = [];
    final List<Map<String, dynamic>> stacked = [];
    for (final Map<String, dynamic> child in _children) {
      final Map<String, dynamic> position =
          child['position'] as Map<String, dynamic>? ?? const {};
      (position['x'] is num && position['y'] is num ? positioned : stacked)
          .add(child);
    }
    final double frameHeight = canvasFrame(component).height;
    final double frameWidth = canvasFrame(component).width;
    return [
      SmartContainerCanvas(
        width: frameWidth,
        height: frameHeight,
        children: [
            for (final Map<String, dynamic> child in positioned)
              Positioned(
                left: canvasFrame(child).left,
                top: canvasFrame(child).top,
                width: canvasFrame(child).width,
                height: canvasFrame(child).height,
                child: _ComponentRenderer(
                    component: child,
                    canvasMode: true,
                    device: device,
                    onAction: onAction,
                    bindingFor: bindingFor),
              ),
            if (stacked.isNotEmpty)
              Positioned.fill(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final Map<String, dynamic> child in stacked)
                      ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 40),
                        child: _FlowComponent(
                            component: child,
                            device: device,
                            onAction: onAction,
                            bindingFor: bindingFor),
                      ),
                  ],
                ),
              ),
        ],
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final ShellSettings? settings = _SettingsScope.of(context);
    if (settings == null) return _draw(const <String, Object?>{});
    return ValueListenableBuilder<Map<String, Object?>>(
      valueListenable: settings.of(component['id'] as String? ?? ''),
      builder: (BuildContext context, Map<String, Object?> answers,
              Widget? child) =>
          _draw(answers),
    );
  }

  Widget _draw(Map<String, Object?> answers) {
    // textSource saved as a binding wrapper resolves through the host
    // binding; with no resolved text the web shows the component label.
    Map<String, dynamic> properties =
        shellResolvedProperties(_type, _properties, answers);
    // A typed or worked-out caption wins over the component's name.
    final Object? caption = properties['label'];
    final Map<String, dynamic> drawn = caption == null || caption == _type
        ? component
        : <String, dynamic>{...component, 'label': '$caption'};
    if ((_type == 'smart_label' || _type == 'smart_textbox') &&
        properties['textSource'] is! String &&
        _label.isNotEmpty) {
      properties = {...properties, 'textSource': _label};
    }
    final Widget? rendered = buildSmartComponent(
      type: _type,
      component: drawn,
      properties: properties,
      binding: bindingFor(component),
      children: _type == 'smart_container' ? _containerChildren() : const [],
      pages: _type == 'smart_multipage' ? _multipagePages() : const [],
      fire: _fire,
    );
    if (rendered != null) return rendered;
    // Unknown type only: clear placeholder, correct layout footprint.
    return SmartBoundBuilder(
      binding: bindingFor(component),
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound,
          _Placeholder(label: '$_type${_label.isEmpty ? '' : ' - $_label'}')),
    );
  }

  List<SmartMultipagePage> _multipagePages() => [
        for (int index = 0; index < _children.length; index++)
          SmartMultipagePage(
            pageKey: () {
              final Map<String, dynamic> childProperties =
                  _children[index]['properties'] as Map<String, dynamic>? ??
                      const {};
              final String pageKey =
                  (childProperties['pageKey'] as String? ?? '').trim();
              if (pageKey.isNotEmpty) return pageKey;
              final String childLabel =
                  _children[index]['label'] as String? ?? '';
              return childLabel.isNotEmpty ? childLabel : '$index';
            }(),
            label: _children[index]['label'] as String?,
            icon: ((_children[index]['properties'] as Map<String, dynamic>? ??
                    const {})['pageIcon'] as String?) ??
                '',
            child: _ComponentRenderer(
                component: _children[index],
                canvasMode: canvasMode,
                device: device,
                onAction: onAction,
                bindingFor: bindingFor),
          ),
      ];
}

/// Clear stand-in for a component whose rendering is not built yet;
/// keeps the correct layout footprint from its parent frame.
class _Placeholder extends StatelessWidget {
  const _Placeholder({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: const Color(0xFFF2F2F7),
        border: Border.all(color: const Color(0xFFD2DBE5)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Center(
        child: Text(
          label,
          style: const TextStyle(fontSize: 14, color: Color(0xFF6E6E73)),
        ),
      ),
    );
  }
}
