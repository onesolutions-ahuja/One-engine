// Hand-written shape masks and library-icon glyphs, matching the web
// runtime: SmartShapeAppearance.js (whole-surface SVG mask, 24x24 viewBox
// stretched to the box, circle centred at min(w,h)) and iconPaint.js
// (monochrome icon = tinted stroke silhouette, contain/centred; coloured
// PayPal keeps its colours unless a custom colour is picked; spinner
// rotates .9s linear). Not generated.
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';

import 'smart_icon_library.g.dart';

/// Parses an SVG path (the subset the icon/shape library uses:
/// M L H V C S Q T A Z, absolute and relative) into a Flutter [Path],
/// scaled from the 24x24 viewBox by [scaleX]/[scaleY] and offset.
Path smartSvgPath(String data,
    {double scaleX = 1, double scaleY = 1, Offset offset = Offset.zero}) {
  final Path path = Path();
  final List<Object> tokens = [];
  for (final RegExpMatch match
      in RegExp(r'[MLHVCSQTAZmlhvcsqtaz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?')
          .allMatches(data)) {
    final String token = match.group(0)!;
    tokens.add(RegExp(r'^[A-Za-z]$').hasMatch(token)
        ? token
        : double.parse(token));
  }
  Offset point(double x, double y) =>
      Offset(offset.dx + x * scaleX, offset.dy + y * scaleY);
  double x = 0, y = 0, startX = 0, startY = 0;
  double? controlX, controlY;
  String command = '';
  int index = 0;
  double next() => tokens[index++] as double;
  bool hasNumber() => index < tokens.length && tokens[index] is double;
  while (index < tokens.length) {
    if (tokens[index] is String) command = tokens[index++] as String;
    final bool relative = command.toLowerCase() == command;
    switch (command.toUpperCase()) {
      case 'M':
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        startX = x;
        startY = y;
        path.moveTo(point(x, y).dx, point(x, y).dy);
        command = relative ? 'l' : 'L';
      case 'L':
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.lineTo(point(x, y).dx, point(x, y).dy);
      case 'H':
        x = next() + (relative ? x : 0);
        path.lineTo(point(x, y).dx, point(x, y).dy);
      case 'V':
        y = next() + (relative ? y : 0);
        path.lineTo(point(x, y).dx, point(x, y).dy);
      case 'C':
        final double x1 = next() + (relative ? x : 0);
        final double y1 = next() + (relative ? y : 0);
        final double x2 = next() + (relative ? x : 0);
        final double y2 = next() + (relative ? y : 0);
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.cubicTo(point(x1, y1).dx, point(x1, y1).dy, point(x2, y2).dx,
            point(x2, y2).dy, point(x, y).dx, point(x, y).dy);
        controlX = x2;
        controlY = y2;
        continue;
      case 'S':
        final double x1 = controlX == null ? x : 2 * x - controlX;
        final double y1 = controlY == null ? y : 2 * y - controlY;
        final double x2 = next() + (relative ? x : 0);
        final double y2 = next() + (relative ? y : 0);
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.cubicTo(point(x1, y1).dx, point(x1, y1).dy, point(x2, y2).dx,
            point(x2, y2).dy, point(x, y).dx, point(x, y).dy);
        controlX = x2;
        controlY = y2;
        continue;
      case 'Q':
        final double x1 = next() + (relative ? x : 0);
        final double y1 = next() + (relative ? y : 0);
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.quadraticBezierTo(point(x1, y1).dx, point(x1, y1).dy,
            point(x, y).dx, point(x, y).dy);
        controlX = x1;
        controlY = y1;
        continue;
      case 'T':
        final double x1 = controlX == null ? x : 2 * x - controlX;
        final double y1 = controlY == null ? y : 2 * y - controlY;
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.quadraticBezierTo(point(x1, y1).dx, point(x1, y1).dy,
            point(x, y).dx, point(x, y).dy);
        controlX = x1;
        controlY = y1;
        continue;
      case 'A':
        final double radiusX = next();
        final double radiusY = next();
        final double rotation = next();
        final bool largeArc = next() != 0;
        final bool sweep = next() != 0;
        x = next() + (relative ? x : 0);
        y = next() + (relative ? y : 0);
        path.arcToPoint(point(x, y),
            radius: Radius.elliptical(radiusX * scaleX, radiusY * scaleY),
            rotation: rotation,
            largeArc: largeArc,
            clockwise: sweep);
      case 'Z':
        path.close();
        x = startX;
        y = startY;
      default:
        index++;
    }
    if (command.toUpperCase() != 'C' &&
        command.toUpperCase() != 'S' &&
        command.toUpperCase() != 'Q' &&
        command.toUpperCase() != 'T') {
      controlX = null;
      controlY = null;
    }
    if (!hasNumber() && index < tokens.length) continue;
  }
  return path;
}

/// The mask path for a shape:* id in a box of [size], or null when the web
/// uses plain border-radius (rectangle, round-rectangle, oval, unknown).
/// Outline shapes return (path, strokeWidth) with anisotropic stroke like
/// the web mask; filled shapes strokeWidth 0.
({Path path, double strokeWidth})? smartShapeMask(String shapeId, Size size) {
  final SmartShapeData? shape = smartShapes[shapeId];
  if (shape == null ||
      shapeId == 'shape:rectangle' ||
      shapeId == 'shape:round-rectangle' ||
      shapeId == 'shape:oval') {
    return null;
  }
  if (shape.circle) {
    final double diameter = math.min(size.width, size.height);
    return (
      path: Path()
        ..addOval(Rect.fromCenter(
            center: Offset(size.width / 2, size.height / 2),
            width: diameter,
            height: diameter)),
      strokeWidth: 0,
    );
  }
  final double scaleX = size.width / 24;
  final double scaleY = size.height / 24;
  return (
    path: smartSvgPath(shape.path, scaleX: scaleX, scaleY: scaleY),
    // Web mask stroke-width 2 in viewBox units, stretched with the box;
    // a single Flutter stroke width uses the mean scale.
    strokeWidth: shape.outline ? (scaleX + scaleY) : 0,
  );
}

/// Clips [child] to a shape:* mask exactly like the CSS mask-image on the
/// web (fill, border, label, underline and shadow all masked; hit-testing
/// stays on the full rectangle, as on the web).
class SmartShapeMask extends StatelessWidget {
  const SmartShapeMask({super.key, required this.shapeId, required this.child});

  final String shapeId;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final SmartShapeData? shape = smartShapes[shapeId];
    if (shape == null ||
        shapeId == 'shape:rectangle' ||
        shapeId == 'shape:round-rectangle' ||
        shapeId == 'shape:oval') {
      return child;
    }
    if (shape.outline) {
      return _SmartOutlineMask(shapeId: shapeId, child: child);
    }
    return ClipPath(
      clipper: _SmartShapeClipper(shapeId),
      clipBehavior: Clip.antiAlias,
      child: child,
    );
  }
}

class _SmartShapeClipper extends CustomClipper<Path> {
  const _SmartShapeClipper(this.shapeId);

  final String shapeId;

  @override
  Path getClip(Size size) => smartShapeMask(shapeId, size)?.path ?? Path();

  @override
  bool shouldReclip(_SmartShapeClipper oldClipper) =>
      oldClipper.shapeId != shapeId;
}

class _SmartOutlineMask extends StatefulWidget {
  const _SmartOutlineMask({required this.shapeId, required this.child});

  final String shapeId;
  final Widget child;

  @override
  State<_SmartOutlineMask> createState() => _SmartOutlineMaskState();
}

class _SmartOutlineMaskState extends State<_SmartOutlineMask> {
  ui.Image? _maskImage;
  Size? _maskSize;
  String? _maskShape;

  ui.Image _imageFor(Size size) {
    if (_maskImage != null && _maskSize == size && _maskShape == widget.shapeId) {
      return _maskImage!;
    }
    final mask = smartShapeMask(widget.shapeId, size)!;
    final ui.PictureRecorder recorder = ui.PictureRecorder();
    final Canvas canvas = Canvas(recorder);
    canvas.drawPath(
      mask.path,
      Paint()
        ..color = const Color(0xFFFFFFFF)
        ..style = PaintingStyle.stroke
        ..strokeWidth = mask.strokeWidth
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
    _maskImage = recorder
        .endRecording()
        .toImageSync(size.width.ceil(), size.height.ceil());
    _maskSize = size;
    _maskShape = widget.shapeId;
    return _maskImage!;
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final Size size = constraints.biggest;
        if (!size.isFinite || size.isEmpty) return widget.child;
        final ui.Image image = _imageFor(size);
        return ShaderMask(
          blendMode: BlendMode.dstIn,
          shaderCallback: (Rect bounds) => ui.ImageShader(
            image,
            TileMode.clamp,
            TileMode.clamp,
            Matrix4.translationValues(bounds.left, bounds.top, 0).storage,
          ),
          child: widget.child,
        );
      },
    );
  }
}

/// One library icon glyph, tinted [color] (web iconPaint mask), or the
/// coloured asset when [customColor] is false and the icon is coloured.
/// [iconId] 'spinner' rotates .9s linear like the web.
class SmartIconGlyph extends StatefulWidget {
  const SmartIconGlyph({
    super.key,
    required this.iconId,
    required this.color,
    this.customColor = false,
  });

  final String iconId;
  final Color color;
  final bool customColor;

  @override
  State<SmartIconGlyph> createState() => _SmartIconGlyphState();
}

class _SmartIconGlyphState extends State<SmartIconGlyph>
    with SingleTickerProviderStateMixin {
  AnimationController? _spin;

  @override
  void initState() {
    super.initState();
    _syncSpin();
  }

  @override
  void didUpdateWidget(SmartIconGlyph oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncSpin();
  }

  void _syncSpin() {
    if (widget.iconId == 'spinner' && _spin == null) {
      _spin = AnimationController(
          vsync: this, duration: const Duration(milliseconds: 900))
        ..repeat();
    } else if (widget.iconId != 'spinner') {
      _spin?.dispose();
      _spin = null;
    }
  }

  @override
  void dispose() {
    _spin?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final SmartIconData? icon = smartIcons[widget.iconId];
    if (icon == null) return const SizedBox.shrink();
    Widget glyph;
    if (icon.coloredAsset != null && !widget.customColor) {
      glyph = Image.asset(icon.coloredAsset!,
          package: 'smart_widgets', fit: BoxFit.contain);
    } else if (icon.coloredAsset != null) {
      // Tinted alpha mask of the coloured asset (web iconPaint with a
      // custom colour): the asset's alpha, painted in the tint.
      glyph = ColorFiltered(
        colorFilter: ColorFilter.mode(widget.color, BlendMode.srcIn),
        child: Image.asset(icon.coloredAsset!,
            package: 'smart_widgets', fit: BoxFit.contain),
      );
    } else {
      glyph = CustomPaint(
        painter: _SmartIconPainter(icon, widget.color),
        size: Size.infinite,
      );
    }
    if (_spin != null) {
      glyph = RotationTransition(turns: _spin!, child: glyph);
    }
    return glyph;
  }
}

class _SmartIconPainter extends CustomPainter {
  const _SmartIconPainter(this.icon, this.color);

  final SmartIconData icon;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    // maskSize contain, centred: square viewBox letterboxed in the box.
    final double side = math.min(size.width, size.height);
    final double scale = side / 24;
    final Offset offset =
        Offset((size.width - side) / 2, (size.height - side) / 2);
    double attribute(SmartIconElement element, String name) =>
        double.tryParse(element.attributes[name] ?? '') ?? 0;
    for (final SmartIconElement element in icon.elements) {
      final bool filled = element.attributes['fill'] == 'currentColor';
      final Paint paint = Paint()
        ..color = color
        ..style = filled ? PaintingStyle.fill : PaintingStyle.stroke
        ..strokeWidth = icon.strokeWidth * scale
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round;
      final Path path = switch (element.tag) {
        'path' => smartSvgPath(element.attributes['d'] ?? '',
            scaleX: scale, scaleY: scale, offset: offset),
        'circle' => Path()
          ..addOval(Rect.fromCircle(
              center: offset +
                  Offset(attribute(element, 'cx') * scale,
                      attribute(element, 'cy') * scale),
              radius: attribute(element, 'r') * scale)),
        'rect' => Path()
          ..addRRect(RRect.fromRectAndRadius(
              Rect.fromLTWH(
                  offset.dx + attribute(element, 'x') * scale,
                  offset.dy + attribute(element, 'y') * scale,
                  attribute(element, 'width') * scale,
                  attribute(element, 'height') * scale),
              Radius.circular(attribute(element, 'rx') * scale))),
        'line' => Path()
          ..moveTo(offset.dx + attribute(element, 'x1') * scale,
              offset.dy + attribute(element, 'y1') * scale)
          ..lineTo(offset.dx + attribute(element, 'x2') * scale,
              offset.dy + attribute(element, 'y2') * scale),
        'polyline' => _polyline(element.attributes['points'] ?? '', scale, offset),
        _ => Path(),
      };
      canvas.drawPath(path, paint);
    }
  }

  Path _polyline(String points, double scale, Offset offset) {
    final List<double> numbers = RegExp(r'[-+]?(?:\d*\.\d+|\d+\.?)')
        .allMatches(points)
        .map((match) => double.parse(match.group(0)!))
        .toList();
    final Path path = Path();
    for (int index = 0; index + 1 < numbers.length; index += 2) {
      final Offset point =
          offset + Offset(numbers[index] * scale, numbers[index + 1] * scale);
      if (index == 0) {
        path.moveTo(point.dx, point.dy);
      } else {
        path.lineTo(point.dx, point.dy);
      }
    }
    return path;
  }

  @override
  bool shouldRepaint(_SmartIconPainter oldDelegate) =>
      oldDelegate.icon != icon || oldDelegate.color != color;
}
