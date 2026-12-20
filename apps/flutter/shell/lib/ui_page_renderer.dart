// Renders one page of a GO Publish ui.json (Agent 1 contract) with
// smart_widgets, copying the web runtime layout exactly
// (pageComponentLayout.ts / TemplatePageRuntime / ResponsivePageCanvas):
// variant picked by viewport width, template regions with 14px grid gap,
// free-canvas absolute positions scaled like the published app screen,
// container children absolute in canvas and flowing in template,
// MultiPage children filling the page area. Bindings ({kind: binding})
// are not resolved yet - no data engine in the shell yet - so a bound
// text shows the component label. No login/fetch/offline here.
import 'dart:math' as math;

import 'package:flutter/widgets.dart';
import 'package:smart_widgets/smart_widgets.dart';

import 'page_layout.dart';

/// A component event, as the web onAction({event, value}) plus the id of
/// the component that fired it, so the shell can route it to the server.
typedef ShellActionCallback = void Function(
    String componentId, String event, Object? value);

/// One ui.json page as a widget tree.
class UiPageRenderer extends StatelessWidget {
  const UiPageRenderer({
    super.key,
    required this.uiPackage,
    this.pageApiName,
    this.onAction,
  });

  final Map<String, dynamic> uiPackage;
  final String? pageApiName;
  final ShellActionCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final double width =
            constraints.hasBoundedWidth ? constraints.maxWidth : 1280;
        final double height =
            constraints.hasBoundedHeight ? constraints.maxHeight : 800;
        final List<Map<String, dynamic>> pages = [
          for (final dynamic page in uiPackage['pages'] as List<dynamic>? ?? const [])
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
        final String mode =
            layout['mode'] as String? ?? meta['layoutMode'] as String? ?? 'template';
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
        final Widget body = mode == 'free-canvas'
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
              )
            : _TemplatePage(
                roots: roots,
                template: layout['template'] as String? ??
                    meta['template'] as String? ??
                    'one-region',
                device: device,
                onAction: onAction,
              );
        return ColoredBox(color: background, child: body);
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
  });

  final List<Map<String, dynamic>> roots;
  final double canvasWidth;
  final double canvasHeight;
  final double availableWidth;
  final double availableHeight;
  final String device;
  final ShellActionCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final ({double scale, bool scrolls}) sizing = canvasScale(
      canvasWidth: canvasWidth,
      canvasHeight: canvasHeight,
      availableWidth: availableWidth,
      availableHeight: availableHeight,
    );
    final List<Map<String, dynamic>> ordered = [...roots];
    // Stable z-order: array order, layoutStyle.zIndex on top.
    final Map<Map<String, dynamic>, int> order = {
      for (int index = 0; index < ordered.length; index++) ordered[index]: index,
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
    final Widget canvas = SizedBox(
      width: canvasWidth,
      height: canvasHeight,
      child: Stack(
        clipBehavior: Clip.hardEdge,
        children: [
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
              ),
            ),
        ],
      ),
    );
    final double frameHeight = (canvasHeight * sizing.scale).floorToDouble();
    final double marginLeft =
        math.max(0, ((availableWidth - canvasWidth * sizing.scale) / 2).floorToDouble());
    final Widget scaled = SizedBox(
      height: sizing.scrolls ? frameHeight : availableHeight,
      child: Padding(
        padding: EdgeInsets.only(left: marginLeft),
        child: Align(
          alignment: Alignment.topLeft,
          child: Transform.scale(
            scale: sizing.scale,
            alignment: Alignment.topLeft,
            child: canvas,
          ),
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
  });

  final List<Map<String, dynamic>> roots;
  final String template;
  final String device;
  final ShellActionCallback? onAction;

  List<Map<String, dynamic>> _region(String region) => [
        for (final Map<String, dynamic> component in roots)
          if ((component['region'] as String? ?? 'main') == region) component,
      ];

  Widget _column(List<Map<String, dynamic>> components) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        for (int index = 0; index < components.length; index++) ...[
          if (index > 0) const SizedBox(height: 14),
          _FlowComponent(
              component: components[index], device: device, onAction: onAction),
        ],
      ],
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
    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (header.isNotEmpty) ...[_column(header), const SizedBox(height: 14)],
          if (sidebar.isEmpty)
            _column(main)
          else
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
}

/// A component in template/flow layout: full region width, intrinsic or
/// footprint height, layoutStyle width/height/padding/margin/opacity.
class _FlowComponent extends StatelessWidget {
  const _FlowComponent(
      {required this.component, required this.device, required this.onAction});

  final Map<String, dynamic> component;
  final String device;
  final ShellActionCallback? onAction;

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
        component: component, canvasMode: false, device: device, onAction: onAction);
    if (height != null) rendered = SizedBox(height: height, child: rendered);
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
    return rendered;
  }
}

class _ComponentRenderer extends StatelessWidget {
  const _ComponentRenderer({
    required this.component,
    required this.canvasMode,
    required this.device,
    required this.onAction,
  });

  final Map<String, dynamic> component;
  final bool canvasMode;
  final String device;
  final ShellActionCallback? onAction;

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
      final RegExpMatch? match = RegExp(
              r'^(\d{1,3}):(#[0-9a-fA-F]{6}):(#[0-9a-fA-F]{6})$')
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

  String _text(String name, [String fallback = '']) {
    final Object? value = _properties[name];
    return value is String ? value : fallback;
  }

  bool _flag(String name, [bool fallback = false]) {
    final Object? value = _properties[name];
    return value is bool ? value : fallback;
  }

  Object _number(String name, Object fallback) {
    final Object? value = _properties[name];
    return value is num || value is String ? value! : fallback;
  }

  String _boundText(String name) {
    final Object? value = _properties[name];
    return value is String ? value : _label;
  }

  void _fire(String event, Object? value) => onAction?.call(_id, event, value);

  Map<String, Object?>? get _position =>
      (component['position'] as Map?)?.cast<String, Object?>();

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
              component: _children[index], device: device, onAction: onAction),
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
      SizedBox(
        width: frameWidth,
        height: frameHeight,
        child: Stack(
          clipBehavior: Clip.none,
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
                    onAction: onAction),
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
                            onAction: onAction),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final String? label =
        _text('label', _label).isEmpty ? null : _text('label', _label);
    return switch (_type) {
      'smart_container' => SmartContainer(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          backgroundColor: _properties['backgroundColor'] as String?,
          borderColor: _text('borderColor', 'none'),
          imageBackgroundColor: _text('imageBackgroundColor', 'transparent'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          children: _containerChildren(),
        ),
      'smart_multipage' => SmartMultipage(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          backgroundColor: _text('backgroundColor', '#ffffff'),
          borderColor: _text('borderColor', 'none'),
          multiPageActive: _text('multiPageActive'),
          multiPageEmptyText: _text('multiPageEmptyText'),
          multiPageIconColor: _text('multiPageIconColor', '#1d1d1f'),
          multiPageSelectedIconColor:
              _text('multiPageSelectedIconColor', '#1d1d1f'),
          multiPageTabAlign: _text('multiPageTabAlign', 'none'),
          multiPageTabBar: _properties['multiPageTabBar'] != false,
          multiPageTabShape: _text('multiPageTabShape', 'none'),
          multiPageTabSize: _text('multiPageTabSize', 'none'),
          multiPageTabStyle: _text('multiPageTabStyle', 'none'),
          multiPageVisible: _text('multiPageVisible'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          pages: [
            for (int index = 0; index < _children.length; index++)
              SmartMultipagePage(
                pageKey: () {
                  final Map<String, dynamic> childProperties =
                      _children[index]['properties']
                              as Map<String, dynamic>? ??
                          const {};
                  final String pageKey =
                      (childProperties['pageKey'] as String? ?? '').trim();
                  if (pageKey.isNotEmpty) return pageKey;
                  final String childLabel =
                      _children[index]['label'] as String? ?? '';
                  return childLabel.isNotEmpty ? childLabel : '$index';
                }(),
                label: _children[index]['label'] as String?,
                icon: ((_children[index]['properties']
                            as Map<String, dynamic>? ??
                        const {})['pageIcon'] as String?) ??
                    '',
                child: _ComponentRenderer(
                    component: _children[index],
                    canvasMode: canvasMode,
                    device: device,
                    onAction: onAction),
              ),
          ],
          onChange: (Object? value) => _fire('change', value),
        ),
      'smart_label' => SmartLabel(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          textSource: _boundText('textSource'),
          defaultValue: _text('defaultValue'),
          labelAlignment: _text('labelAlignment', 'left'),
          labelColor: _text('labelColor', '#1d1d1f'),
          backgroundColor: _text('backgroundColor', 'transparent'),
          borderColor: _text('borderColor', 'transparent'),
          headerBold: _flag('headerBold'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
        ),
      'smart_button' => SmartButton(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          disabled: _flag('disabled'),
          backgroundColor: _text('backgroundColor', '#007aff'),
          borderColor: _text('borderColor', 'transparent'),
          headerBold: _flag('headerBold'),
          iconFillColor: _properties['iconFillColor'] as String?,
          iconPlacement: _properties['iconPlacement'] as String?,
          underlineColor: _properties['underlineColor'] as String?,
          underlineWidth: _properties['underlineWidth'] as Object?,
          labelAlignment: _properties['labelAlignment'] as String?,
          labelColor: _text('labelColor', '#ffffff'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
          onClick: (Object? value) => _fire('click', value),
        ),
      'smart_textbox' => SmartTextbox(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          textSource: _boundText('textSource'),
          backgroundColor: _text('backgroundColor', '#f1f5f9'),
          borderColor: _text('borderColor', '#d2dbe5'),
          labelAlignment: _text('labelAlignment', 'left'),
          labelColor: _text('labelColor', '#334155'),
          headerAlignment: _text('headerAlignment', 'left'),
          headerBodyColor: _text('headerBodyColor', '#ffffff'),
          headerBold: _flag('headerBold'),
          headerTextColor: _text('headerTextColor', '#1e293b'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
        ),
      'smart_toggle' => SmartToggle(
          id: _id,
          label: label,
          visible: component['visible'] as bool?,
          position: _position,
          region: component['region'] as String?,
          backgroundColor: _text('backgroundColor', '#34c759'),
          borderColor: _text('borderColor', 'none'),
          defaultCheck: _properties['defaultCheck'] ?? false,
          defaultValue: _text('defaultValue'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          onChange: (Object? value) => _fire('change', value),
          onClick: (Object? value) => _fire('click', value),
        ),
      _ => _Placeholder(label: '$_type${_label.isEmpty ? '' : ' - $_label'}'),
    };
  }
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
