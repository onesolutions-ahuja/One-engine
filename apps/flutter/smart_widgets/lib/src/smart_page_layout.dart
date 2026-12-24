// Page layout rules copied from the web runtime (pageComponentLayout.ts,
// ResponsivePageCanvas.tsx, runtimeCanvasSizing.ts, useFormFactor.ts,
// TemplatePageRuntimeLayout.tsx). ONE copy for both GO apps: the phone
// shell reads them from ui.json, the generated web app gets the widgets
// at the end of this file. Never fork these rules into the generator.
import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_render_helpers.dart';
import 'smart_scroll.dart';

/// Web form factor from viewport size: Phone if width <= 599, or
/// width <= 1023 and height <= 500; Tablet if width <= 1023; else Desktop.
String formFactor(double width, double height) {
  if (width <= 599 || (width <= 1023 && height <= 500)) return 'Phone';
  if (width <= 1023) return 'Tablet';
  return 'Desktop';
}

/// Saved page variant for a form factor (Phone->Mobile, Tablet->Tablet,
/// else Desktop).
String variantForFormFactor(String factor) => switch (factor) {
      'Phone' => 'Mobile',
      'Tablet' => 'Tablet',
      _ => 'Desktop',
    };

/// Picks the page variant to render from pages sharing one apiName:
/// a Custom variant whose custom target range contains the width wins;
/// else the form-factor variant; Tablet/Custom fall back to Desktop;
/// a null variant (single-layout page) matches anything.
Map<String, dynamic>? pickPageVariant(
  List<Map<String, dynamic>> pages, {
  required double width,
  required double height,
}) {
  if (pages.isEmpty) return null;
  for (final Map<String, dynamic> page in pages) {
    if (page['variant'] != 'Custom') continue;
    final Map<String, dynamic> meta =
        page['meta'] as Map<String, dynamic>? ?? const {};
    if (meta['customTargetEnabled'] == true) {
      final double minimum =
          (meta['customTargetMinWidth'] as num?)?.toDouble() ?? 320;
      final double maximum =
          (meta['customTargetMaxWidth'] as num?)?.toDouble() ?? 10000;
      if (width >= minimum && width <= maximum) return page;
    }
  }
  final String wanted = variantForFormFactor(formFactor(width, height));
  Map<String, dynamic>? byVariant(String? variant) {
    for (final Map<String, dynamic> page in pages) {
      if (page['variant'] == variant) return page;
    }
    return null;
  }

  return byVariant(wanted) ??
      byVariant('Desktop') ??
      byVariant(null) ??
      pages.first;
}

/// Published-app-screen canvas scale (ResponsivePageCanvas): fit width
/// and height, but a long page (height scale under 45% of width scale)
/// fits width only (capped at 1) and scrolls vertically.
({double scale, bool scrolls}) canvasScale({
  required double canvasWidth,
  required double canvasHeight,
  required double availableWidth,
  required double availableHeight,
  double scrollbar = 0,
}) {
  final double byWidth = availableWidth / canvasWidth;
  if (availableWidth <= 600) {
    // A phone: as wide as the screen, never enlarged, and scrolls. The web
    // measures the page before it is shrunk: when it is longer than the
    // screen then, its [scrollbar] takes room, and the page keeps the whole
    // number of pixels in height it got from that.
    final double room = canvasHeight > availableHeight
        ? math.max(1, availableWidth - scrollbar)
        : availableWidth;
    final double fitted = math.min(1, math.max(0.01, room / canvasWidth));
    final double scale =
        math.max(1, (canvasHeight * fitted).floorToDouble()) / canvasHeight;
    return (scale: scale, scrolls: canvasHeight * scale > availableHeight + 1);
  }
  final double byHeight = availableHeight / canvasHeight;
  if (byHeight < byWidth * 0.45) {
    return (scale: math.min(1, math.max(0.01, byWidth)), scrolls: true);
  }
  return (scale: math.max(0.01, math.min(byWidth, byHeight)), scrolls: false);
}

/// Free-canvas root frame: position x/y/width/height with web fallbacks
/// 0/0/320/180. layoutStyle width/height/top/left override when numeric.
({double left, double top, double width, double height}) canvasFrame(
  Map<String, dynamic> component,
) {
  final Map<String, dynamic> position =
      component['position'] as Map<String, dynamic>? ?? const {};
  final Map<String, dynamic> layoutStyle = componentLayoutStyle(component);
  double pick(String layoutKey, String positionKey, double fallback) {
    final Object? layoutValue = layoutStyle[layoutKey];
    if (layoutValue is num) return layoutValue.toDouble();
    final Object? positionValue = position[positionKey];
    if (positionValue is num) return positionValue.toDouble();
    return fallback;
  }

  return (
    left: pick('left', 'x', 0),
    top: pick('top', 'y', 0),
    width: pick('width', 'width', 320),
    height: pick('height', 'height', 180),
  );
}

/// A saved object, or the source of the converter's binding wrapper around
/// it ({kind: 'binding', source: {...}}); anything else is empty.
Map<String, dynamic> _savedMap(Object? value) {
  if (value is! Map) return const <String, dynamic>{};
  if (value['kind'] == 'binding') return _savedMap(value['source']);
  return Map<String, dynamic>.from(value);
}

/// layoutStyle merged with layoutResponsive[device] (device wins), as
/// resolvePageComponentStyle does on the web.
Map<String, dynamic> componentLayoutStyle(
  Map<String, dynamic> component, {
  String device = 'Desktop',
}) {
  final Map<String, dynamic> properties =
      component['properties'] as Map<String, dynamic>? ?? const {};
  final Map<String, dynamic> base = _savedMap(properties['layoutStyle']);
  final Map<String, dynamic> responsive =
      _savedMap(properties['layoutResponsive']);
  final Map<String, dynamic> deviceStyle = _savedMap(responsive[device]);
  return {...base, ...deviceStyle};
}

/// True when the component is not rendered at all: visible false or
/// layoutStyle.hidden (web visibility layers 1 and 3; formula layers
/// need resolved values from the host).
bool componentHidden(Map<String, dynamic> component,
    {String device = 'Desktop'}) {
  if (component['visible'] == false) return true;
  return componentLayoutStyle(component, device: device)['hidden'] == true;
}

/// Builder insertion footprints (component.json resize), used only as
/// flow-mode placeholder heights; free-canvas fallback is 320x180.
const Map<String, double> flowFootprintHeights = {
  'smart_button': 48,
  'smart_label': 40,
  'smart_textbox': 46,
  'smart_toggle': 40,
  'smart_multipage': 320,
  'smart_card_grid': 350,
  'smart_cart': 520,
  'smart_dock': 72,
  'smart_icon': 64,
  'smart_image': 300,
  'smart_table': 440,
};

/// Presentation keys live in component properties (contract: they carry
/// on any component type); the page also lifts standalonePresentation /
/// presentationLayout. Web derivation (pageRuntimePresentation.ts):
/// standalone when the page flag is true or any root component flag is.
bool pageStandalonePresentation(Map<String, dynamic> page) {
  if (page['standalonePresentation'] == true) return true;
  final Map<String, dynamic> meta =
      page['meta'] as Map<String, dynamic>? ?? const {};
  if (meta['standalonePresentation'] == true) return true;
  for (final dynamic component
      in page['components'] as List<dynamic>? ?? const []) {
    if (component is Map<String, dynamic> &&
        componentStandalonePresentation(component)) {
      return true;
    }
  }
  return false;
}

bool componentStandalonePresentation(Map<String, dynamic> component) {
  final Map<String, dynamic> properties =
      component['properties'] as Map<String, dynamic>? ?? const {};
  return properties['standalonePresentation'] == true ||
      component['standalonePresentation'] == true;
}

/// Layout variant: page lift first, else the first standalone
/// component's presentationLayout (web pageRuntimeViews).
String? pagePresentationLayout(Map<String, dynamic> page) {
  final Object? lifted = page['presentationLayout'];
  if (lifted is String && lifted.isNotEmpty) return lifted;
  for (final dynamic component
      in page['components'] as List<dynamic>? ?? const []) {
    if (component is Map<String, dynamic> &&
        componentStandalonePresentation(component)) {
      final Map<String, dynamic> properties =
          component['properties'] as Map<String, dynamic>? ?? const {};
      final Object? layout =
          properties['presentationLayout'] ?? component['presentationLayout'];
      return layout is String && layout.isNotEmpty ? layout : null;
    }
  }
  return null;
}

/// fillRegion: component fills its region height (web height:100%,
/// flex column) instead of its footprint height.
bool componentFillRegion(Map<String, dynamic> component) {
  final Map<String, dynamic> properties =
      component['properties'] as Map<String, dynamic>? ?? const {};
  return properties['fillRegion'] == true || component['fillRegion'] == true;
}

/// templatePlacement {x, y, rotation}: non-destructive offset/rotate in
/// template flow (web resolvePageComponentStyle): x/y clamped to
/// +/-10000, rotation to +/-360, non-numeric = 0, all-zero = no
/// transform. Layout flow is unchanged (CSS translate/rotate).
({double x, double y, double rotation})? templatePlacement(
    Map<String, dynamic> component) {
  final Map<String, dynamic> properties =
      component['properties'] as Map<String, dynamic>? ?? const {};
  final Object? raw =
      properties['templatePlacement'] ?? component['templatePlacement'];
  if (raw is! Map) return null;
  double bounded(Object? value, double bound) => value is num && value.isFinite
      ? value.toDouble().clamp(-bound, bound).toDouble()
      : 0;
  final double x = bounded(raw['x'], 10000);
  final double y = bounded(raw['y'], 10000);
  final double rotation = bounded(raw['rotation'], 360);
  if (x == 0 && y == 0 && rotation == 0) return null;
  return (x: x, y: y, rotation: rotation);
}

/// Width-first canvas scale (runtimeCanvasWidthScale): never enlarge.
double canvasWidthScale(double canvasWidth, double availableWidth) {
  if (!canvasWidth.isFinite ||
      canvasWidth <= 0 ||
      !availableWidth.isFinite ||
      availableWidth <= 0) {
    return 1;
  }
  return math.min(1, math.max(0.01, availableWidth / canvasWidth));
}

/// Extra width when the viewport is wider than the authored canvas
/// (runtimeCanvasExtraWidth). Zero for equal/smaller screens, so the
/// saved geometry is reproduced exactly.
double canvasExtraWidth(double canvasWidth, double availableWidth) {
  if (!canvasWidth.isFinite || canvasWidth <= 0 || !availableWidth.isFinite) {
    return 0;
  }
  return math.max(0, availableWidth - canvasWidth);
}

/// Genuine large right column start (runtimeRightColumnStart), or null.
double? rightColumnStart(
  List<Map<String, dynamic>> roots, {
  required double canvasWidth,
  required double canvasHeight,
}) {
  Map<String, dynamic>? best;
  double bestHeight = -1;
  for (final Map<String, dynamic> component in roots) {
    final Map<String, dynamic> position =
        component['position'] as Map<String, dynamic>? ?? const {};
    final Object? x = position['x'];
    final Object? width = position['width'];
    final Object? height = position['height'];
    if (component['visible'] == false ||
        x is! num ||
        width is! num ||
        height is! num) {
      continue;
    }
    final double gap = canvasWidth - (x + width);
    if (x >= canvasWidth * .43 &&
        width >= canvasWidth * .16 &&
        width <= canvasWidth * .49 &&
        height >= canvasHeight * .38 &&
        gap >= -canvasWidth * .04 &&
        gap <= canvasWidth * .12 &&
        height > bestHeight) {
      best = component;
      bestHeight = height.toDouble();
    }
  }
  if (best == null) return null;
  return ((best['position'] as Map<String, dynamic>)['x'] as num).toDouble();
}

/// Extra-width frame adjustment (runtimeResponsiveComponentStyle):
/// right-side components move right by the extra width, page-covering
/// or left-filling surfaces widen by it, small controls keep authored
/// size and place. Returns the adjusted frame.
({double left, double width}) extraWidthFrame(
  Map<String, dynamic> component, {
  required double canvasWidth,
  required double extraWidth,
  required double? rightColumn,
}) {
  final ({double left, double top, double width, double height}) frame =
      canvasFrame(component);
  if (extraWidth <= 0 || canvasWidth <= 0) {
    return (left: frame.left, width: frame.width);
  }
  final double rightGap = canvasWidth - (frame.left + frame.width);
  final bool coversPage = frame.left <= canvasWidth * .08 &&
      frame.width >= canvasWidth * .8 &&
      rightGap <= canvasWidth * .12;
  final bool rightSide = rightColumn != null
      ? (frame.left >= rightColumn - 12 ||
              frame.left + frame.width / 2 >= rightColumn) &&
          !coversPage
      : frame.left >= canvasWidth * .55 &&
          frame.width <= canvasWidth * .45 &&
          rightGap >= -canvasWidth * .03 &&
          rightGap <= canvasWidth * .09;
  final bool fillsLeft = rightColumn != null &&
      frame.left < rightColumn - 12 &&
      frame.left <= canvasWidth * .26 &&
      frame.width >= canvasWidth * .28 &&
      frame.left + frame.width >= rightColumn - math.max(64, canvasWidth * .06);
  if (rightSide) return (left: frame.left + extraWidth, width: frame.width);
  if (coversPage || fillsLeft) {
    return (left: frame.left, width: frame.width + extraWidth);
  }
  return (left: frame.left, width: frame.width);
}

/// One saved layout of a page, for [SmartPageVariants].
class SmartPageVariant {
  const SmartPageVariant({
    required this.variant,
    required this.builder,
    this.customMinWidth,
    this.customMaxWidth,
  });

  /// Desktop, Tablet, Mobile, Custom, or null for a single-layout page.
  final String? variant;
  final WidgetBuilder builder;

  /// Set only when a Custom layout has its own target widths switched on.
  final double? customMinWidth;
  final double? customMaxWidth;
}

/// Shows the layout the web would show at this screen size.
class SmartPageVariants extends StatelessWidget {
  const SmartPageVariants({super.key, required this.variants});

  final List<SmartPageVariant> variants;

  @override
  Widget build(BuildContext context) {
    final Size screen = MediaQuery.sizeOf(context);
    final Map<String, dynamic>? picked = pickPageVariant(
      <Map<String, dynamic>>[
        for (int index = 0; index < variants.length; index++)
          <String, dynamic>{
            'index': index,
            'variant': variants[index].variant,
            'meta': <String, dynamic>{
              'customTargetEnabled': variants[index].customMinWidth != null,
              'customTargetMinWidth': variants[index].customMinWidth,
              'customTargetMaxWidth': variants[index].customMaxWidth,
            },
          },
      ],
      width: screen.width,
      height: screen.height,
    );
    if (picked == null) return const SizedBox.shrink();
    return variants[picked['index'] as int].builder(context);
  }
}

/// A canvas of a fixed size drawn at [scale] from the top left. The canvas
/// keeps its own size whatever the screen is, so nothing is cut or squeezed.
class SmartScaledCanvas extends StatelessWidget {
  const SmartScaledCanvas({
    super.key,
    required this.width,
    required this.height,
    required this.scale,
    required this.child,
  });

  final double width;
  final double height;
  final double scale;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return OverflowBox(
      alignment: Alignment.topLeft,
      minWidth: 0,
      minHeight: 0,
      maxWidth: width,
      maxHeight: height,
      child: Transform.scale(
        scale: scale,
        alignment: Alignment.topLeft,
        child: SizedBox(width: width, height: height, child: child),
      ),
    );
  }
}

/// A free-canvas page as the published web app draws it: every component at
/// its saved place and size, and the whole page scaled evenly to the screen
/// (text, corners and borders too). A long page fits the width and scrolls.
class SmartPageCanvas extends StatelessWidget {
  const SmartPageCanvas({
    super.key,
    required this.canvasWidth,
    required this.canvasHeight,
    this.canvasFillColor,
    this.standalone = false,
    this.children = const <Widget>[],
  });

  final double canvasWidth;
  final double canvasHeight;
  final String? canvasFillColor;

  /// The page fills the screen at its own size (standalonePresentation).
  final bool standalone;

  /// Positioned widgets, in drawing order.
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final Widget canvas = Stack(clipBehavior: Clip.hardEdge, children: children);
    final Color fill = smartColor(canvasFillColor) ?? const Color(0xFFFFFFFF);
    return ColoredBox(
      color: standalone ? fill : smartPageSurround,
      child: LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          double width =
              constraints.hasBoundedWidth ? constraints.maxWidth : canvasWidth;
          final double height = constraints.hasBoundedHeight
              ? constraints.maxHeight
              : canvasHeight;
          if (standalone) {
            return SizedBox(
                width: width, height: height, child: ClipRect(child: canvas));
          }
          // Only the page of a narrow window; a pop-up has no bar of its own.
          final double screen = MediaQuery.maybeSizeOf(context)?.width ?? 0;
          ({double scale, bool scrolls}) sizing = canvasScale(
            canvasWidth: canvasWidth,
            canvasHeight: canvasHeight,
            availableWidth: width,
            availableHeight: height,
            scrollbar: width >= screen ? smartScrollbarWidth() : 0,
          );
          final bool longer = canvasHeight * sizing.scale > height + 1;
          if (sizing.scrolls && longer && smartScrollbarWidth() > 0) {
            // The scrollbar takes its room and the page fits the rest.
            width = math.max(1, width - smartScrollbarWidth());
            sizing = canvasScale(
              canvasWidth: canvasWidth,
              canvasHeight: canvasHeight,
              availableWidth: width,
              availableHeight: height,
            );
          }
          final double left = math.max(
              0, ((width - canvasWidth * sizing.scale) / 2).floorToDouble());
          final Widget scaled = SizedBox(
            width: width,
            height: sizing.scrolls
                ? (canvasHeight * sizing.scale).floorToDouble()
                : height,
            child: Padding(
              padding: EdgeInsets.only(left: left),
              child: SmartScaledCanvas(
                width: canvasWidth,
                height: canvasHeight,
                scale: sizing.scale,
                // Shadows stop at the edge of the page.
                child: ClipRect(child: ColoredBox(color: fill, child: canvas)),
              ),
            ),
          );
          return sizing.scrolls
              ? SmartScrollArea(
                  page: longer,
                  builder: (BuildContext context,
                          ScrollController controller) =>
                      SingleChildScrollView(
                          controller: controller, child: scaled),
                )
              : ClipRect(child: scaled);
        },
      ),
    );
  }
}

/// The children of a container on a free canvas: each at its saved place
/// inside the container, never moved or resized. When some stick out, the
/// container scrolls to them (it scrolls down by itself).
class SmartContainerCanvas extends StatelessWidget {
  const SmartContainerCanvas({
    super.key,
    required this.width,
    required this.height,
    required this.children,
  });

  final double width;
  final double height;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    double right = 0;
    double bottom = 0;
    for (final Widget child in children) {
      if (child is! Positioned || child.width == null || child.height == null) {
        // Stretches over the whole container.
        bottom = math.max(bottom, height);
        continue;
      }
      right = math.max(right, (child.left ?? 0) + child.width!);
      bottom = math.max(bottom, (child.top ?? 0) + child.height!);
    }
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints box) {
        final double shown = box.hasBoundedWidth ? box.maxWidth : width;
        final Widget canvas = SizedBox(
          width: math.max(shown, right),
          // The container itself fills up to its own height.
          height: math.max(0, bottom),
          child: Stack(clipBehavior: Clip.none, children: children),
        );
        return right <= shown + 0.5
            ? canvas
            : SingleChildScrollView(
                scrollDirection: Axis.horizontal, child: canvas);
      },
    );
  }
}

/// What shows round a page that is smaller than the screen.
const Color smartPageSurround = Color(0xFFF5F5F7);

/// A template page on the screen: at most 1500 wide, in the middle, with room
/// round its content; it is as tall as its content and scrolls.
class SmartTemplateFrame extends StatelessWidget {
  const SmartTemplateFrame({super.key, this.fill, required this.child});

  final Color? fill;
  final Widget child;

  @override
  Widget build(BuildContext context) => ColoredBox(
        color: smartPageSurround,
        child: LayoutBuilder(
          builder: (BuildContext context, BoxConstraints screen) =>
              SingleChildScrollView(
            child: Align(
              alignment: Alignment.topCenter,
              heightFactor: 1,
              child: Container(
                width: math.min(1500, screen.maxWidth),
                color: fill ?? const Color(0xFFFFFFFF),
                padding: screen.maxWidth <= 820
                    ? const EdgeInsets.fromLTRB(14, 18, 14, 28)
                    : const EdgeInsets.fromLTRB(30, 26, 30, 40),
                child: child,
              ),
            ),
          ),
        ),
      );
}

/// One component in a template region: full region width, its saved or
/// footprint height, and its layout settings (web resolvePageComponentStyle).
class SmartFlowBox extends StatelessWidget {
  const SmartFlowBox({
    super.key,
    this.region = 'main',
    this.width,
    this.height,
    this.padding = 0,
    this.margin = 0,
    this.opacity,
    this.offsetX = 0,
    this.offsetY = 0,
    this.rotation = 0,
    this.fillRegion = false,
    required this.child,
  });

  /// header, main or sidebar.
  final String region;
  final double? width;
  final double? height;
  final double padding;
  final double margin;
  final double? opacity;

  /// templatePlacement: moved and turned without moving its neighbours.
  final double offsetX;
  final double offsetY;
  final double rotation;

  /// Takes all the height its region has left.
  final bool fillRegion;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    Widget rendered = child;
    if (!fillRegion && height != null) {
      rendered = SizedBox(height: height, child: rendered);
    }
    if (width != null) {
      rendered = Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(width: width, child: rendered),
      );
    }
    if (padding > 0) {
      rendered = Padding(padding: EdgeInsets.all(padding), child: rendered);
    }
    if (margin > 0) {
      rendered = Padding(padding: EdgeInsets.all(margin), child: rendered);
    }
    final double? shownOpacity = opacity;
    if (shownOpacity != null && shownOpacity < 1) {
      rendered = Opacity(
          opacity: shownOpacity.clamp(0, 1).toDouble(), child: rendered);
    }
    if (offsetX != 0 || offsetY != 0 || rotation != 0) {
      rendered = Transform.translate(
        offset: Offset(offsetX, offsetY),
        child: Transform.rotate(
          angle: rotation * math.pi / 180,
          child: rendered,
        ),
      );
    }
    return rendered;
  }
}

/// A template page (header / main / sidebar regions) as the web lays it out
/// (TemplatePageRuntimeLayout.tsx). [fullscreen] is a standalone page.
class SmartTemplatePage extends StatelessWidget {
  const SmartTemplatePage({
    super.key,
    this.template = 'one-region',
    this.fullscreen = false,
    this.presentationLayout,
    this.canvasFillColor,
    this.children = const <SmartFlowBox>[],
  });

  final String template;
  final bool fullscreen;
  final String? presentationLayout;
  final String? canvasFillColor;
  final List<SmartFlowBox> children;

  List<SmartFlowBox> _region(String region) => <SmartFlowBox>[
        for (final SmartFlowBox box in children)
          if (box.region == region) box,
      ];

  Widget _column(List<SmartFlowBox> boxes,
          {bool fillHeight = false, double gap = 14}) =>
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: fillHeight ? MainAxisSize.max : MainAxisSize.min,
        children: <Widget>[
          for (int index = 0; index < boxes.length; index++) ...<Widget>[
            if (index > 0 && gap > 0) SizedBox(height: gap),
            if (fillHeight && boxes[index].fillRegion)
              Expanded(child: boxes[index])
            else
              boxes[index],
          ],
        ],
      );

  Widget _scrolling(List<SmartFlowBox> boxes,
      {EdgeInsets padding = EdgeInsets.zero, double gap = 14}) {
    final bool fills = boxes.any((SmartFlowBox box) => box.fillRegion);
    final Widget column = _column(boxes, fillHeight: fills, gap: gap);
    return Padding(
      padding: padding,
      child: fills ? column : SingleChildScrollView(child: column),
    );
  }

  @override
  Widget build(BuildContext context) {
    final Size screen = MediaQuery.sizeOf(context);
    final bool phone = formFactor(screen.width, screen.height) == 'Phone';
    final bool hasSidebar =
        template == 'main-sidebar' || template == 'header-main-sidebar';
    final List<SmartFlowBox> header = _region('header');
    final List<SmartFlowBox> main = _region('main');
    final List<SmartFlowBox> sidebar =
        hasSidebar ? _region('sidebar') : const <SmartFlowBox>[];
    final Color? fill = smartColor(canvasFillColor);
    if (!fullscreen) {
      return SmartTemplateFrame(
        fill: fill,
        child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              // Header parts touch each other and what follows.
              _column(header, gap: 0),
              if (!hasSidebar)
                _column(main)
              else if (screen.width <= 600) ...<Widget>[
                _column(main),
                const SizedBox(height: 14),
                _column(sidebar),
              ] else
                LayoutBuilder(
                  builder: (BuildContext context, BoxConstraints constraints) {
                    // minmax(0,2fr) minmax(220px,1fr), gap 14.
                    final double sidebarWidth =
                        math.max(220, (constraints.maxWidth - 14) / 3);
                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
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
    if (presentationLayout == 'rail-checkout') {
      // Columns (phone 132 / else 224) + 1fr, rows 1fr + 84.
      return ColoredBox(
        color: fill ?? const Color(0xFFF7F7F7),
        child: Column(
          children: <Widget>[
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Container(
                    width: phone ? 132 : 224,
                    decoration: const SmartDecoration(
                      color: Color(0xFFFFFFFF),
                      border:
                          Border(right: BorderSide(color: Color(0xFFEEEEEE))),
                    ),
                    child: _scrolling(header, gap: 0),
                  ),
                  Expanded(
                    child: ColoredBox(
                      color: fill ?? const Color(0xFFF8F8F8),
                      child: _scrolling(main,
                          gap: 0, padding: EdgeInsets.all(phone ? 10 : 24)),
                    ),
                  ),
                ],
              ),
            ),
            if (hasSidebar)
              Container(
                height: 84,
                decoration: const SmartDecoration(
                  color: Color(0xFFFFFFFF),
                  border: Border(top: BorderSide(color: Color(0xFFE9E9E9))),
                ),
                child: _column(sidebar, fillHeight: true, gap: 0),
              ),
          ],
        ),
      );
    }
    final Widget mainRegion =
        _scrolling(main, padding: EdgeInsets.all(phone ? 12 : 20));
    return ColoredBox(
      color: fill ?? const Color(0xFFF7F7F7),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          if (header.isNotEmpty) _column(header, gap: 0),
          Expanded(
            child: !hasSidebar
                ? mainRegion
                : LayoutBuilder(
                    builder:
                        (BuildContext context, BoxConstraints constraints) {
                      final Widget side = Container(
                        decoration: SmartDecoration(
                          color: const Color(0xFFFFFFFF),
                          border: phone
                              ? null
                              : const Border(
                                  left: BorderSide(color: Color(0xFFE8E8E8))),
                        ),
                        child: _scrolling(sidebar),
                      );
                      if (phone) {
                        return Column(
                          children: <Widget>[
                            Expanded(child: mainRegion),
                            Expanded(child: side),
                          ],
                        );
                      }
                      // minmax(0,1fr) minmax(300px,30%).
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          Expanded(child: mainRegion),
                          SizedBox(
                            width: math.max(300, constraints.maxWidth * 0.30),
                            child: side,
                          ),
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
