// Hand-written rendering helpers shared by the smart widgets. Every rule here
// copies the web runtime (apps/web/src/component-libraries/smart/shared):
// SmartRuntime.jsx number()/shadow mapping, SmartShapeAppearance.js shape
// radius, fillGradient.mjs gradient fills. Not generated; the generator never
// overwrites this file.
import 'dart:math' as math;

import 'dart:ui' show ColorFilter, ImageFilter;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'smart_font.dart';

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

/// Web smartShapeAppearance radius: shape:oval is a 50% radius (a capsule
/// on a wide box), shape:round-rectangle at least 14, shape:rectangle and
/// 'none' the plain radius. Other shape:* values are whole-surface masks
/// (SmartShapeMask in smart_mask.dart) with radius 0.
BorderRadius smartShapeRadius(String shapeId, double radius) {
  if (shapeId == 'shape:oval') return const _OvalRadius();
  if (shapeId.startsWith('shape:') &&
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

/// The hint inside an empty box: grey until a label colour is picked. The
/// inherited text colour is what a blank setting is saved as.
Color smartHintColor(String? labelColor) =>
    (labelColor ?? '').trim().toLowerCase() == '#1d1d1f'
        ? const Color(0xFF64748B)
        : smartColor(labelColor) ?? const Color(0xFF64748B);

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
  final double width = painter.width;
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

/// How far a line of [style] moves so its letters stand where a browser puts
/// them: Chrome rounds the font's height above and below the line to whole
/// pixels and the room round it down. Only for the shared web font, whose
/// measures are known; a phone keeps its own font and its own rhythm.
double smartTextShift(TextStyle style) {
  final double? size = style.fontSize;
  final double? height = style.height;
  if (style.fontFamily != smartWebFontFamily || size == null) return 0;
  const double above = 1984 / 2048;
  const double below = 494 / 2048;
  final double top = (size * above).roundToDouble();
  final double bottom = (size * below).roundToDouble();
  if (height == null) return top - size * above;
  final double line = size * height;
  final double browser = ((line - top - bottom) / 2).floorToDouble() + top;
  final double own = (line - size * (above + below)) / 2 + size * above;
  return browser - own;
}

/// Text on the same pixel rows as the published web app.
class SmartText extends StatelessWidget {
  const SmartText(
    this.data, {
    super.key,
    this.style,
    this.textAlign,
    this.softWrap,
    this.overflow,
    this.maxLines,
    this.semanticsLabel,
  });

  final String data;
  final TextStyle? style;
  final TextAlign? textAlign;
  final bool? softWrap;
  final TextOverflow? overflow;
  final int? maxLines;
  final String? semanticsLabel;

  @override
  Widget build(BuildContext context) => SmartTextShift(
        style: DefaultTextStyle.of(context).style.merge(style),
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

/// Moves the drawing of a text line by [smartTextShift]; its size and place
/// in the layout stay the same.
class SmartTextShift extends SingleChildRenderObjectWidget {
  const SmartTextShift({super.key, required this.style, super.child});

  final TextStyle style;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderTextShift(smartTextShift(style));

  @override
  void updateRenderObject(BuildContext context, RenderObject renderObject) {
    (renderObject as _RenderTextShift).shift = smartTextShift(style);
  }
}

class _RenderTextShift extends RenderProxyBox {
  _RenderTextShift(this._shift);

  double _shift;
  set shift(double value) {
    if (value == _shift) return;
    _shift = value;
    markNeedsLayout();
  }

  @override
  double? computeDistanceToActualBaseline(TextBaseline baseline) {
    final double? own = super.computeDistanceToActualBaseline(baseline);
    return own == null ? null : own + _shift;
  }

  @override
  void applyPaintTransform(RenderObject child, Matrix4 transform) =>
      transform.translateByDouble(0, _shift, 0, 1);

  @override
  void paint(PaintingContext context, Offset offset) =>
      super.paint(context, offset + Offset(0, _shift));
}

/// The one line of a typing box, as high as its line and on the same pixel
/// rows as the published web app.
Widget smartInputLine(BuildContext context, TextStyle style, Widget child) =>
    SmartTextShift(
      style: DefaultTextStyle.of(context).style.merge(style),
      child: SizedBox(
        height: (style.fontSize ?? 16) * (style.height ?? 1.2),
        child: child,
      ),
    );

/// A box whose shadow is drawn like a CSS box-shadow: outside the box only,
/// so it never shows through a see-through fill.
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
  BoxPainter createBoxPainter([VoidCallback? onChanged]) =>
      boxShadow == null || boxShadow!.isEmpty
          ? super.createBoxPainter(onChanged)
          : _SmartBoxPainter(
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

class _SmartBoxPainter extends BoxPainter {
  _SmartBoxPainter(this.decoration, this.box, super.onChanged);

  final SmartDecoration decoration;
  final BoxPainter box;

  @override
  void paint(Canvas canvas, Offset offset, ImageConfiguration configuration) {
    final Rect rect = offset & configuration.size!;
    final BorderRadius radius =
        decoration.borderRadius?.resolve(configuration.textDirection) ??
            BorderRadius.zero;
    RRect shapeOf(Rect area) => decoration.shape == BoxShape.circle
        ? RRect.fromRectXY(
            Rect.fromCircle(center: area.center, radius: area.shortestSide / 2),
            area.shortestSide / 2,
            area.shortestSide / 2)
        : radius.toRRect(area);
    canvas.save();
    canvas.clipPath(Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(rect.inflate(200))
      ..addRRect(shapeOf(rect)));
    for (final BoxShadow shadow in decoration.boxShadow!) {
      canvas.drawRRect(
        shapeOf(rect.shift(shadow.offset).inflate(shadow.spreadRadius)),
        shadow.toPaint(),
      );
    }
    canvas.restore();
    box.paint(canvas, offset, configuration);
  }

  @override
  void dispose() {
    box.dispose();
    super.dispose();
  }
}
