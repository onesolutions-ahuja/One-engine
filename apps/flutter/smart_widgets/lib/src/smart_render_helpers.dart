// Hand-written rendering helpers shared by the smart widgets. Every rule here
// copies the web runtime (apps/web/src/component-libraries/smart/shared):
// SmartRuntime.jsx number()/shadow mapping, SmartShapeAppearance.js shape
// radius, fillGradient.mjs gradient fills. Not generated; the generator never
// overwrites this file.
import 'dart:math' as math;

import 'dart:ui' as ui show LineMetrics, TextBox;
import 'dart:ui' show ColorFilter, ImageFilter;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'smart_font.dart';
import 'smart_icon_library.g.dart' show smartShapes;

/// Web number(value, fallback, min, max): a numeric value clamped to
/// [minimum]..[maximum], anything else the fallback. Saved '' means "not
/// set" (the converter fills it as the default), so it takes the fallback
/// like a missing value on the web, not Number('') == 0.
double smartNumber(Object? value, double fallback,
    {double minimum = 0, double maximum = 2000}) {
  final double? parsed = value is num
      ? value.toDouble()
      : value is String && value.trim().isNotEmpty
          ? double.tryParse(value.trim())
          : null;
  if (parsed == null || !parsed.isFinite) return fallback;
  return parsed.clamp(minimum, maximum).toDouble();
}

/// True when a saved number property was actually typed (not '', 'auto',
/// '100%' or null), matching the web isTyped checks before number().
bool smartNumberIsTyped(Object? value) =>
    value is num ||
    (value is String &&
        value.trim().isNotEmpty &&
        double.tryParse(value.trim()) != null);

const Map<String, Color> _namedColors = {
  'transparent': Color(0x00000000),
  'white': Color(0xFFFFFFFF),
  'black': Color(0xFF000000),
  'red': Color(0xFFFF0000),
  'green': Color(0xFF008000),
  'blue': Color(0xFF0000FF),
  'grey': Color(0xFF808080),
  'gray': Color(0xFF808080),
  'orange': Color(0xFFFFA500),
  'yellow': Color(0xFFFFFF00),
  'purple': Color(0xFF800080),
  'pink': Color(0xFFFFC0CB),
  'brown': Color(0xFFA52A2A),
};

/// A saved CSS colour as a Flutter colour: #rgb, #rrggbb, #rrggbbaa,
/// rgb()/rgba() and the common colour names. 'none', '' and anything
/// unparseable give null (the web paints nothing / inherits for those).
Color? smartColor(String? value) {
  if (value == null) return null;
  final String text = value.trim().toLowerCase();
  if (text.isEmpty || text == 'none') return null;
  final Color? named = _namedColors[text];
  if (named != null) return named;
  final RegExpMatch? hex =
      RegExp(r'^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$').firstMatch(text);
  if (hex != null) {
    String digits = hex.group(1)!;
    if (digits.length == 3) {
      digits = digits.split('').map((String digit) => '$digit$digit').join();
    }
    final int parsed = int.parse(digits, radix: 16);
    return digits.length == 8
        ? Color(((parsed & 0xFF) << 24) | (parsed >> 8))
        : Color(0xFF000000 | parsed);
  }
  final RegExpMatch? rgb = RegExp(
          r'^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$')
      .firstMatch(text);
  if (rgb != null) {
    double alpha = 1;
    final String? alphaText = rgb.group(4);
    if (alphaText != null) {
      alpha = alphaText.endsWith('%')
          ? (double.tryParse(alphaText.dropLast()) ?? 100) / 100
          : double.tryParse(alphaText) ?? 1;
    }
    return Color.fromRGBO(
      int.parse(rgb.group(1)!),
      int.parse(rgb.group(2)!),
      int.parse(rgb.group(3)!),
      alpha.clamp(0, 1).toDouble(),
    );
  }
  return null;
}

extension on String {
  String dropLast() => substring(0, length - 1);
}

/// A saved fill (backgroundColor and friends) as a BoxDecoration colour or
/// gradient. The web substitutes a gradient companion key as the CSS string
/// 'linear-gradient(angledeg,from,to)' before rendering
/// (fillGradient.mjs), so that exact string is understood here too.
({Color? color, Gradient? gradient}) smartFill(String? value) {
  if (value == null) return (color: null, gradient: null);
  final RegExpMatch? gradient = RegExp(
          r'^linear-gradient\(\s*(\d+)deg\s*,\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$',
          caseSensitive: false)
      .firstMatch(value.trim());
  if (gradient != null) {
    // CSS angles: 180deg paints top to bottom, 90deg left to right.
    final int angle = int.parse(gradient.group(1)!);
    final (Alignment begin, Alignment end) = switch (angle) {
      90 => (Alignment.centerLeft, Alignment.centerRight),
      45 => (Alignment.bottomLeft, Alignment.topRight),
      135 => (Alignment.topLeft, Alignment.bottomRight),
      _ => (Alignment.topCenter, Alignment.bottomCenter),
    };
    return (
      color: null,
      gradient: LinearGradient(
        begin: begin,
        end: end,
        colors: [
          smartColor(gradient.group(2))!,
          smartColor(gradient.group(3))!
        ],
      ),
    );
  }
  return (color: smartColor(value), gradient: null);
}

/// A fill with its gradient companion key (fillGradient.mjs
/// applyFillGradients): a saved companion 'angle:#from:#to' with
/// angle 45/90/135/180 replaces the flat base fill; anything else
/// keeps the base exactly.
({Color? color, Gradient? gradient}) smartFillWithCompanion(
    String? base, String? companion) {
  if (companion != null && companion.trim().isNotEmpty) {
    final RegExpMatch? match = RegExp(
            r'^(\d{1,3}):(#[0-9a-f]{6}):(#[0-9a-f]{6})$',
            caseSensitive: false)
        .firstMatch(companion.trim());
    if (match != null &&
        const [45, 90, 135, 180].contains(int.parse(match.group(1)!))) {
      return smartFill(
          'linear-gradient(${match.group(1)}deg,${match.group(2)},${match.group(3)})');
    }
  }
  return smartFill(base);
}

/// Page appearance number (pageComponentLayout.ts): read only when
/// the saved value is a number inside [minimum]..[maximum]; a saved
/// string or out-of-range value adds no token (null here).
double? smartAppearanceNumber(Object? value, double minimum, double maximum) {
  if (value is! num || !value.isFinite) return null;
  final double number = value.toDouble();
  return number >= minimum && number <= maximum ? number : null;
}

/// Page appearance opacity: saved number 0..100, drawn /100.
double? smartAppearanceOpacity(Object? value) {
  final double? number = smartAppearanceNumber(value, 0, 100);
  return number == null ? null : number / 100;
}

/// Page appearance fontFamily (pageComponentLayout.ts families +
/// fontChoices.ts): only the known keys map; anything else inherits.
/// Flutter family names are the first family of each web stack.
String? smartFontFamily(String? value) => switch (value) {
      // fontChoices.ts keys (first family of each stack) + the older
      // pageComponentLayout families. 'system' is the platform font.
      'system' => null,
      'sf-pro' => 'SF Pro Text',
      'sf-pro-rounded' => 'SF Pro Rounded',
      'new-york' => 'New York',
      'sf-mono' => 'SF Mono',
      'helvetica-neue' => 'Helvetica Neue',
      'segoe-ui' => 'Segoe UI',
      'segoe-ui-variable' => 'Segoe UI Variable Text',
      'cascadia-mono' => 'Cascadia Mono',
      'inter' => smartWebFontFamily,
      'sans' => 'Arial',
      'serif' => 'Georgia',
      'mono' => 'Consolas',
      _ => null,
    };

/// Web shadow mapping: large 0 8px 20px #0003, medium 0 3px 9px #0003,
/// small 0 1px 4px #0002, anything else none.
List<BoxShadow>? smartShadow(String shadow) => switch (shadow) {
      'large' => const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 8), blurRadius: 20)
        ],
      'medium' => const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 3), blurRadius: 9)
        ],
      'small' => const [
          BoxShadow(
              color: Color(0x22000000), offset: Offset(0, 1), blurRadius: 4)
        ],
      _ => null,
    };

/// The page's own shadow (pageComponentLayout.ts), which takes the place of
/// [smartShadow] on buttons, boxes, drop-downs, tabs, menus and containers.
List<BoxShadow>? smartPageShadow(String shadow) => switch (shadow) {
      'large' => const [
          BoxShadow(
              color: Color(0x2B0F172A), offset: Offset(0, 10), blurRadius: 24)
        ],
      'medium' => const [
          BoxShadow(
              color: Color(0x240F172A), offset: Offset(0, 4), blurRadius: 12)
        ],
      'small' => const [
          BoxShadow(
              color: Color(0x1F0F172A), offset: Offset(0, 1), blurRadius: 3)
        ],
      _ => null,
    };

/// A saved fill the page puts on the component's own parts
/// (pageComponentLayout.ts): a hex colour or a plain colour name.
Color? smartPageFill(String? value) {
  final String text = (value ?? '').trim();
  return RegExp(r'^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+)$').hasMatch(text)
      ? (text.toLowerCase() == 'transparent'
          ? const Color(0x00000000)
          : smartColor(text))
      : null;
}

/// Web smartShapeAppearance radius: shape:oval is a 50% radius (a capsule
/// on a wide box), shape:round-rectangle at least 14, shape:rectangle and
/// 'none' the plain radius. Other shape:* values are whole-surface masks
/// (SmartShapeMask in smart_mask.dart) with radius 0.
BorderRadius smartShapeRadius(String shapeId, double radius) {
  if (shapeId == 'shape:oval') return const _OvalRadius();
  // A shape name the library does not have rounds like a plain box.
  if (smartShapes.containsKey(shapeId) &&
      shapeId != 'shape:rectangle' &&
      shapeId != 'shape:round-rectangle') {
    return BorderRadius.zero;
  }
  if (shapeId == 'shape:round-rectangle') {
    return BorderRadius.circular(radius < 14 ? 14 : radius);
  }
  return BorderRadius.circular(radius);
}

/// CSS border-radius 50%: an ellipse as wide and high as the box, not a
/// capsule.
class _OvalRadius extends BorderRadius {
  const _OvalRadius() : super.all(const Radius.circular(9999));

  @override
  RRect toRRect(Rect rect) =>
      RRect.fromRectXY(rect, rect.width / 2, rect.height / 2);

  @override
  BorderRadius resolve(TextDirection? direction) => this;
}

/// A CSS box shadow: drawn outside the box only, so it never shows
/// through a see-through fill.
class SmartOuterShadow extends StatelessWidget {
  const SmartOuterShadow({
    super.key,
    required this.shadows,
    required this.radius,
    required this.child,
  });

  final List<BoxShadow>? shadows;
  final BorderRadius radius;
  final Widget child;

  @override
  Widget build(BuildContext context) => shadows == null || shadows!.isEmpty
      ? child
      : CustomPaint(
          painter: _OuterShadowPainter(shadows!, radius), child: child);
}

class _OuterShadowPainter extends CustomPainter {
  const _OuterShadowPainter(this.shadows, this.radius);

  final List<BoxShadow> shadows;
  final BorderRadius radius;

  @override
  void paint(Canvas canvas, Size size) {
    final Rect box = Offset.zero & size;
    final Path outside = Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(box.inflate(200))
      ..addRRect(radius.toRRect(box));
    canvas.save();
    canvas.clipPath(outside);
    for (final BoxShadow shadow in shadows) {
      canvas.drawRRect(
        radius.toRRect(box.shift(shadow.offset).inflate(shadow.spreadRadius)),
        shadow.toPaint(),
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_OuterShadowPainter old) =>
      old.shadows != shadows || old.radius != radius;
}

/// Web text alignment choices: left / center / right, anything else left.
TextAlign smartTextAlign(String? alignment) => switch (alignment) {
      'center' => TextAlign.center,
      'right' => TextAlign.right,
      _ => TextAlign.left,
    };

/// The same choice as a flex main-axis alignment.
MainAxisAlignment smartMainAxisAlignment(String? alignment) =>
    switch (alignment) {
      'center' => MainAxisAlignment.center,
      'right' => MainAxisAlignment.end,
      _ => MainAxisAlignment.start,
    };

/// iOS font stack from smart-ios.css; Flutter falls back per platform.
const List<String> smartFontFamilyFallback = [
  '-apple-system',
  'BlinkMacSystemFont',
  'SF Pro Text',
  'Segoe UI',
  'system-ui',
  'sans-serif',
];

/// Base text style: web font stack, line-height set by each component.
/// [tight] is the Smart runtime's own letter-spacing (-.005em of its 14px
/// base, inherited as a fixed -0.07px); buttons and typing boxes reset it.
TextStyle smartTextStyle({
  required double fontSize,
  required Color color,
  FontWeight fontWeight = FontWeight.w400,
  double height = 1.2,
  String? fontFamily,
  bool tight = false,
}) {
  return TextStyle(
    fontFamily: fontFamily,
    fontSize: fontSize,
    color: color,
    fontWeight: fontWeight,
    height: height,
    // CSS shares the room above and below a line evenly.
    leadingDistribution: TextLeadingDistribution.even,
    letterSpacing: tight ? -0.07 : 0,
    fontFamilyFallback: smartFontFamilyFallback,
  );
}

/// A typing box in the font around it: EditableText does not take the
/// surrounding font by itself (web inputs use font: inherit).
TextStyle smartInputStyle(BuildContext context, TextStyle style) =>
    style.fontFamily != null
        ? style
        : style.copyWith(
            fontFamily: DefaultTextStyle.of(context).style.fontFamily);

/// Card overlay box (SmartCardOverlay.js smartOverlayBoxStyle): solid
/// card-body colour, or frosted - that colour at 60% alpha over a
/// backdrop blur (overlayBlur, default 12, clamped 0..60) with
/// saturate(160%) and a 1px white 35% border, no shadow. The web
/// prefers-reduced-transparency solid fallback has no Flutter
/// equivalent signal, so frosted always blurs here.
Widget smartOverlayBox({
  required bool frosted,
  required Object? blur,
  required double radius,
  required Color color,
  required Widget child,
}) {
  final BorderRadius borderRadius = BorderRadius.circular(radius);
  if (!frosted) {
    return Container(
      decoration: BoxDecoration(
        color: color,
        borderRadius: borderRadius,
        boxShadow: const [
          BoxShadow(
              color: Color(0x22000000), offset: Offset(0, 4), blurRadius: 14),
        ],
      ),
      child: child,
    );
  }
  final double sigma = smartNumber(blur, 12, maximum: 60).roundToDouble();
  const double saturation = 1.6;
  const List<double> saturateMatrix = <double>[
    0.213 + 0.787 * saturation, 0.715 - 0.715 * saturation,
    0.072 - 0.072 * saturation, 0, 0, //
    0.213 - 0.213 * saturation, 0.715 + 0.285 * saturation,
    0.072 - 0.072 * saturation, 0, 0, //
    0.213 - 0.213 * saturation, 0.715 - 0.715 * saturation,
    0.072 + 0.928 * saturation, 0, 0, //
    0, 0, 0, 1, 0,
  ];
  return ClipRRect(
    borderRadius: borderRadius,
    child: BackdropFilter(
      filter: ImageFilter.compose(
        outer: const ColorFilter.matrix(saturateMatrix),
        inner: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma),
      ),
      child: Container(
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.6),
          border: Border.all(color: const Color(0x59FFFFFF)),
          borderRadius: borderRadius,
        ),
        child: child,
      ),
    ),
  );
}

/// The settings the server worked out for one row (engine
/// pagebindings.go rowPropertiesKey): property name -> answer. A plain
/// row value under the property name is the older host convention.
const String smartRowPropertiesKey = '__props';

bool smartHasRowProperty(Map<String, Object?> row, String property) {
  final Object? resolved = row[smartRowPropertiesKey];
  return resolved is Map && resolved.containsKey(property) ||
      row.containsKey(property);
}

Object? smartRowProperty(Map<String, Object?> row, String property) {
  final Object? resolved = row[smartRowPropertiesKey];
  return resolved is Map && resolved.containsKey(property)
      ? resolved[property]
      : row[property];
}

/// The row's own answer as text, or null when the server sent none.
String? smartRowPropertyText(Map<String, Object?>? row, String property) =>
    row == null || !smartHasRowProperty(row, property)
        ? null
        : '${smartRowProperty(row, property) ?? ''}';

/// Web formula truth: TRUE, a non-zero number, or text other than
/// blank / 0 / FALSE.
bool smartRowPropertyTruth(Map<String, Object?> row, String property) {
  final Object? value = smartRowProperty(row, property);
  if (value is bool) return value;
  if (value is num) return value != 0;
  final String text = '${value ?? ''}'.trim().toLowerCase();
  return text.isNotEmpty && text != '0' && text != 'false';
}

/// The hint inside an empty box on a page: the page's own grey, whatever the
/// label colour is.
const Color smartPageHint = Color(0xFF5C5C63);

final Map<Object, double> _textWidths = <Object, double>{};

/// How wide [text] is on one line, for layouts CSS sizes by content.
/// Answers are kept, so scrolling a long list never measures twice.
double smartTextWidth(BuildContext context, String text, TextStyle style) {
  final TextStyle full = DefaultTextStyle.of(context).style.merge(style);
  final TextScaler scaler = MediaQuery.textScalerOf(context);
  final Object key = (text, full, scaler);
  final double? known = _textWidths[key];
  if (known != null) return known;
  if (_textWidths.length > 4000) _textWidths.clear();
  final TextPainter painter = TextPainter(
    text: TextSpan(text: text, style: full),
    textDirection: TextDirection.ltr,
    textScaler: scaler,
  )..layout();
  // painter.width is rounded up to a whole pixel; a browser keeps the part.
  final double width = painter.computeLineMetrics().fold<double>(
      0, (double widest, ui.LineMetrics line) => math.max(widest, line.width));
  painter.dispose();
  return _textWidths[key] = width;
}

/// Web readableText: the picked colour when it can be read on [fill], else
/// white or near-black, whichever stands out more.
Color smartReadableText(Color fill, Color? preferred) {
  double luminance(Color color) {
    double channel(double value) => value <= 0.04045
        ? value / 12.92
        : math.pow((value + 0.055) / 1.055, 2.4).toDouble();
    return channel(color.r) * 0.2126 +
        channel(color.g) * 0.7152 +
        channel(color.b) * 0.0722;
  }

  double contrast(Color a, Color b) {
    final double first = luminance(a) + 0.05;
    final double second = luminance(b) + 0.05;
    return first > second ? first / second : second / first;
  }

  if (preferred != null && contrast(fill, preferred) >= 3) return preferred;
  const Color white = Color(0xFFFFFFFF);
  const Color ink = Color(0xFF1D1D1F);
  return contrast(fill, white) >= contrast(fill, ink) ? white : ink;
}

/// Web .smart-image-none: 10px bands at 135 degrees, starting in the top
/// left corner.
class SmartStripesPainter extends CustomPainter {
  const SmartStripesPainter();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    canvas.drawRect(
        Offset.zero & size, Paint()..color = const Color(0xFFF1F5F9));
    final Paint stripe = Paint()..color = const Color(0xFFE9EFF6);
    final double band = 10 * math.sqrt2;
    for (double start = band;
        start < size.width + size.height;
        start += band * 2) {
      canvas.drawPath(
        Path()
          ..moveTo(start, 0)
          ..lineTo(start + band, 0)
          ..lineTo(start + band - size.height, size.height)
          ..lineTo(start - size.height, size.height)
          ..close(),
        stripe,
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(SmartStripesPainter oldDelegate) => false;
}

/// Where a browser puts the letters of a line: the distance from the top of
/// the line to its baseline, in whole screen dots. Chrome rounds the font's
/// height above and below the line, and rounds the free room down. Only for
/// the shared web font, whose measures are known: null for any other font,
/// so a phone keeps its own font and its own rhythm.
double? smartWebBaseline(TextStyle style, double dots) {
  final double? size = style.fontSize;
  final double? height = style.height;
  if (style.fontFamily != smartWebFontFamily || size == null) return null;
  final double top = (size * dots * 1984 / 2048).roundToDouble();
  final double bottom = (size * dots * 494 / 2048).roundToDouble();
  final double line = height == null ? top + bottom : size * height * dots;
  return (((line - top - bottom) / 2).floorToDouble() + top) / dots;
}

/// Text on the same pixel rows as the published web app.
class WebText extends StatelessWidget {
  const WebText(
    this.data, {
    super.key,
    this.style,
    this.textAlign,
    this.softWrap,
    this.overflow,
    this.maxLines,
    this.semanticsLabel,
    this.breakWords = false,
  });

  final String data;

  /// A word wider than its box may be cut over two lines (CSS overflow-wrap
  /// anywhere). Normally a browser keeps a word whole and lets it stick out.
  final bool breakWords;
  final TextStyle? style;
  final TextAlign? textAlign;
  final bool? softWrap;
  final TextOverflow? overflow;
  final int? maxLines;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) => SmartTextShift(
        style: DefaultTextStyle.of(context).style.merge(style),
        wholeWords: !breakWords && maxLines != 1 && softWrap != false,
        child: Text(
          data,
          style: style,
          textAlign: textAlign,
          softWrap: softWrap,
          overflow: overflow,
          maxLines: maxLines,
          semanticsLabel: semanticsLabel,
        ),
      );
}

/// CSS `align-items: safe center`: in the middle of a set height, but text
/// higher than its room starts at the top instead of being cut there.
class SmartSafeCenter extends StatelessWidget {
  const SmartSafeCenter({super.key, required this.alignment, this.child});

  /// 'left', 'center' or 'right'.
  final String alignment;
  final Widget? child;

  @override
  Widget build(BuildContext context) => CustomSingleChildLayout(
        delegate: _SafeCenter(switch (alignment) {
          'center' => 0.5,
          'right' => 1,
          _ => 0,
        }),
        child: child,
      );
}

class _SafeCenter extends SingleChildLayoutDelegate {
  const _SafeCenter(this.across);
  final double across;

  @override
  BoxConstraints getConstraintsForChild(BoxConstraints constraints) =>
      BoxConstraints(maxWidth: constraints.maxWidth);

  @override
  Offset getPositionForChild(Size size, Size childSize) => Offset(
      (size.width - childSize.width) * across,
      math.max(0, (size.height - childSize.height) / 2));

  @override
  bool shouldRelayout(_SafeCenter oldDelegate) => oldDelegate.across != across;
}

/// Where the picture layer being painted starts on the screen. A scrolling
/// list paints into a layer of its own, which may start on part of a dot.
Offset _layerOrigin = Offset.zero;

/// Put round the content of a scrolling list, so that what is inside can find
/// the whole dots of the screen.
class SmartLayerOrigin extends SingleChildRenderObjectWidget {
  const SmartLayerOrigin({super.key, super.child});

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderLayerOrigin();
}

class _RenderLayerOrigin extends RenderProxyBox {
  @override
  void paint(PaintingContext context, Offset offset) {
    final Offset before = _layerOrigin;
    _layerOrigin = localToGlobal(Offset.zero) - offset;
    super.paint(context, offset);
    _layerOrigin = before;
  }
}

/// Draws the text lines inside it on the pixel rows a browser uses
/// ([smartWebBaseline]); their size and place in the layout stay the same.
class SmartTextShift extends SingleChildRenderObjectWidget {
  const SmartTextShift({
    super.key,
    required this.style,
    this.sideways = 0,
    this.wholeWords = false,
    super.child,
  });

  final TextStyle style;

  /// Moves the drawing to the right: a typing box keeps room for its caret.
  final double sideways;

  /// Words are never cut in two.
  final bool wholeWords;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderTextShift(
      style,
      MediaQuery.maybeDevicePixelRatioOf(context) ?? 1,
      sideways,
      wholeWords);

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) =>
      (renderObject as _RenderTextShift).change(
          style,
          MediaQuery.maybeDevicePixelRatioOf(context) ?? 1,
          sideways,
          wholeWords);
}

class _RenderTextShift extends RenderProxyBox {
  _RenderTextShift(
      this._style, this._dots, this._sideways, this._wholeWords);

  TextStyle _style;
  double _dots;
  double _sideways;
  bool _wholeWords;
  Offset _moved = Offset.zero;

  /// Text starts this far into its own (rounded up) box.
  double _inset = 0;

  void change(TextStyle style, double dots, double sideways, bool wholeWords) {
    if (style == _style &&
        dots == _dots &&
        sideways == _sideways &&
        wholeWords == _wholeWords) return;
    _wholeWords = wholeWords;
    _style = style;
    _dots = dots;
    _sideways = sideways;
    markNeedsLayout();
  }

  /// The width the lines are made for: never less than the longest word.
  double _lineWidth(double width) => _wholeWords && child != null
      ? math.max(width, child!.getMinIntrinsicWidth(double.infinity))
      : width;

  @override
  double computeMinIntrinsicHeight(double width) =>
      super.computeMinIntrinsicHeight(_lineWidth(width));

  @override
  double computeMaxIntrinsicHeight(double width) =>
      super.computeMaxIntrinsicHeight(_lineWidth(width));

  /// Flutter rounds a text box up to whole pixels; a browser keeps the parts
  /// of a pixel, so ten lines would end up lower.
  @override
  void performLayout() {
    _inset = 0;
    // A forced height is not the text's own height.
    if (child is RenderParagraph && smartWebBaseline(_style, _dots) != null) {
      child!.layout(
          constraints.copyWith(
              minHeight: 0, maxWidth: _lineWidth(constraints.maxWidth)),
          parentUsesSize: true);
      size = constraints.constrain(child!.size);
    } else {
      super.performLayout();
    }
    final RenderBox? text = child;
    final double line = (_style.fontSize ?? 0) * (_style.height ?? 0);
    if (text is! RenderParagraph ||
        line <= 0 ||
        smartWebBaseline(_style, _dots) == null) return;
    final int lines = math.max(1, ((text.size.height - 0.5) / line).round());
    double width = text.size.width;
    if (lines == 1 && constraints.minWidth < width) {
      final List<ui.TextBox> boxes = text.getBoxesForSelection(TextSelection(
          baseOffset: 0,
          extentOffset: text.text.toPlainText(includeSemanticsLabels: false).length));
      if (boxes.isNotEmpty) {
        final double left = boxes.map((ui.TextBox box) => box.left).reduce(math.min);
        final double right =
            boxes.map((ui.TextBox box) => box.right).reduce(math.max);
        if (right - left > width - 1.01 && right - left <= width) {
          _inset = left;
          width = right - left;
        }
      }
    }
    if (text.maxLines == 1 &&
        text.getMaxIntrinsicWidth(double.infinity) > text.size.width + 0.5) {
      // Text cut off with dots starts at the left edge, also when centred.
      final List<ui.TextBox> first = text.getBoxesForSelection(
          const TextSelection(baseOffset: 0, extentOffset: 1));
      if (first.isNotEmpty) _inset = first.first.left;
    }
    size = constraints.constrain(Size(width, lines * line));
  }

  @override
  double? computeDistanceToActualBaseline(TextBaseline baseline) =>
      smartWebBaseline(_style, _dots) ??
      super.computeDistanceToActualBaseline(baseline);

  @override
  void applyPaintTransform(RenderObject child, Matrix4 transform) =>
      transform.multiply(Matrix4.translationValues(_moved.dx, _moved.dy, 0));

  @override
  void paint(PaintingContext context, Offset offset) {
    final RenderBox? text = child;
    final double? web = smartWebBaseline(_style, _dots);
    if (text == null || web == null) {
      _moved = Offset(_sideways, 0);
      super.paint(context, offset + _moved);
      return;
    }
    final double own =
        text.getDistanceToBaseline(TextBaseline.alphabetic, onlyReal: true) ??
            web;
    double moveOf(double top) =>
        ((top + web + _layerOrigin.dy) * _dots + 0.01).roundToDouble() / _dots -
        _layerOrigin.dy -
        (top + own);
    _moved = Offset(_sideways - _inset, moveOf(offset.dy));
    final double line = (_style.fontSize ?? 0) * (_style.height ?? 0);
    final int lines =
        line <= 0 || text is! RenderParagraph
            ? 1
            : ((text.size.height - 0.5) / line).round();
    if (lines <= 1) {
      super.paint(context, offset + _moved);
      return;
    }
    // Every line is rounded by itself, so each is drawn on its own.
    for (int index = 0; index < lines; index++) {
      final double top = offset.dy + index * line;
      final double move = moveOf(top);
      context.canvas.save();
      context.canvas.clipRect(Rect.fromLTRB(
          offset.dx - 20,
          index == 0 ? top - line : top + move,
          offset.dx + size.width + 20,
          index == lines - 1 ? top + line * 2 : top + line + move));
      context.paintChild(text, offset + Offset(_sideways - _inset, move));
      context.canvas.restore();
    }
  }
}

/// The one line of a typing box, as high as its line and on the same pixel
/// rows as the published web app. Flutter keeps 3px free for the caret at the
/// end of the line; a browser does not.
Widget smartInputLine(BuildContext context, TextStyle style, Widget child,
        {TextAlign align = TextAlign.left}) =>
    SmartTextShift(
      style: DefaultTextStyle.of(context).style.merge(style),
      sideways: smartCaretRoom(align),
      child: SizedBox(
        height: (style.fontSize ?? 16) * (style.height ?? 1.2),
        child: child,
      ),
    );

double smartCaretRoom(TextAlign align) => switch (align) {
      TextAlign.right || TextAlign.end => 3,
      TextAlign.center => 1.5,
      _ => 0,
    };

/// [rect] with its edges on whole screen dots, the way a browser draws every
/// box, so an edge is never half a dot wide.
Rect smartSnap(Rect rect, double? dots) {
  final double d = dots ?? 1;
  double at(double value, double origin) =>
      ((value + origin) * d + 0.01).roundToDouble() / d - origin;
  return Rect.fromLTRB(
      at(rect.left, _layerOrigin.dx),
      at(rect.top, _layerOrigin.dy),
      at(rect.right, _layerOrigin.dx),
      at(rect.bottom, _layerOrigin.dy));
}

/// A box drawn like a CSS box: its edges on whole screen dots, and its shadow
/// outside the box only, so it never shows through a see-through fill.
class SmartDecoration extends BoxDecoration {
  const SmartDecoration({
    super.color,
    super.image,
    super.border,
    super.borderRadius,
    super.boxShadow,
    super.gradient,
    super.shape,
  });

  @override
  BoxPainter createBoxPainter([VoidCallback? onChanged]) => _SmartBoxPainter(
        this,
        BoxDecoration(
          color: color,
          image: image,
          border: border,
          borderRadius: borderRadius,
          gradient: gradient,
          shape: shape,
        ).createBoxPainter(onChanged ?? () {}),
        onChanged,
      );
}

/// A CSS dashed or dotted 1px line along the bottom of a box.
class SmartDashedBottom extends Decoration {
  const SmartDashedBottom({required this.color, required this.dotted});

  final Color color;
  final bool dotted;

  @override
  BoxPainter createBoxPainter([VoidCallback? onChanged]) =>
      _DashedBottomPainter(this);
}

class _DashedBottomPainter extends BoxPainter {
  _DashedBottomPainter(this.line);

  final SmartDashedBottom line;

  @override
  void paint(Canvas canvas, Offset offset, ImageConfiguration configuration) {
    final Rect box = smartSnap(
        offset & configuration.size!, configuration.devicePixelRatio);
    final double dash = line.dotted ? 1 : 3;
    final double wish = line.dotted ? 1 : 2;
    // Chrome picks the number of dashes whose gap is nearest to the wish.
    double gapFor(int count) => count < 2
        ? 0
        : (box.width - count * dash) / (count - 1);
    final int fewer = math.max(1, (box.width + wish) ~/ (dash + wish));
    final double wide = gapFor(fewer);
    final double narrow = gapFor(fewer + 1);
    final double gap =
        narrow <= 0 || (wide - wish).abs() < (narrow - wish).abs()
            ? wide
            : narrow;
    final Paint paint = Paint()..color = line.color;
    for (double x = 0; x < box.width; x += dash + gap) {
      canvas.drawRect(
          Rect.fromLTRB(box.left + x, box.bottom - 1,
              math.min(box.right, box.left + x + dash), box.bottom),
          paint);
      if (dash + gap <= 0) break;
    }
  }
}

class _SmartBoxPainter extends BoxPainter {
  _SmartBoxPainter(this.decoration, this.box, super.onChanged);

  final SmartDecoration decoration;
  final BoxPainter box;

  @override
  void paint(Canvas canvas, Offset offset, ImageConfiguration configuration) {
    final Rect rect = smartSnap(
        offset & configuration.size!, configuration.devicePixelRatio);
    final BorderRadius radius =
        decoration.borderRadius?.resolve(configuration.textDirection) ??
            BorderRadius.zero;
    RRect shapeOf(Rect area) => decoration.shape == BoxShape.circle
        ? RRect.fromRectXY(
            Rect.fromCircle(center: area.center, radius: area.shortestSide / 2),
            area.shortestSide / 2,
            area.shortestSide / 2)
        : radius.toRRect(area);
    final List<BoxShadow>? shadows = decoration.boxShadow;
    if (shadows != null && shadows.isNotEmpty) {
    canvas.save();
    canvas.clipPath(Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(rect.inflate(200))
      ..addRRect(shapeOf(rect)));
    for (final BoxShadow shadow in shadows) {
      canvas.drawRRect(
        shapeOf(rect.shift(shadow.offset).inflate(shadow.spreadRadius)),
        shadow.toPaint(),
      );
    }
    canvas.restore();
    }
    box.paint(canvas, rect.topLeft, configuration.copyWith(size: rect.size));
  }

  @override
  void dispose() {
    box.dispose();
    super.dispose();
  }
}

/// Gives [child] the room there is, but never less than [width]; what does not
/// fit sticks out on the right, as in a browser.
class SmartAtLeast extends StatelessWidget {
  const SmartAtLeast({super.key, required this.width, required this.child});

  final double width;
  final Widget child;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (BuildContext context, BoxConstraints box) {
          final double wide = math.max(box.maxWidth, width);
          return OverflowBox(
            fit: OverflowBoxFit.deferToChild,
            alignment: Alignment.topLeft,
            minWidth: wide,
            maxWidth: wide,
            child: child,
          );
        },
      );
}
