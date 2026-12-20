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

  return byVariant(wanted) ?? byVariant('Desktop') ?? byVariant(null) ?? pages.first;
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
bool componentHidden(Map<String, dynamic> component, {String device = 'Desktop'}) {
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
