// Page layout rules copied from the web runtime (pageComponentLayout.ts,
// ResponsivePageCanvas.tsx, runtimeCanvasSizing.ts, useFormFactor.ts,
// TemplatePageRuntimeLayout.tsx). Pure functions so they unit-test
// without widgets.
import 'dart:math' as math;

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
}) {
  final double byWidth = availableWidth / canvasWidth;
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

/// layoutStyle merged with layoutResponsive[device] (device wins), as
/// resolvePageComponentStyle does on the web.
Map<String, dynamic> componentLayoutStyle(
  Map<String, dynamic> component, {
  String device = 'Desktop',
}) {
  final Map<String, dynamic> properties =
      component['properties'] as Map<String, dynamic>? ?? const {};
  final Map<String, dynamic> base =
      properties['layoutStyle'] as Map<String, dynamic>? ?? const {};
  final Map<String, dynamic> responsive =
      properties['layoutResponsive'] as Map<String, dynamic>? ?? const {};
  final Map<String, dynamic> deviceStyle =
      responsive[device] as Map<String, dynamic>? ?? const {};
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
