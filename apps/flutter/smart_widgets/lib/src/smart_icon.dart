// Hand-written rendering for Smart Icon (`smart_icon`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_icon + smart/shared). The generator never overwrites this
// file; generated properties live in smart_icon.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_icon.props.g.dart';

/// Smart Icon (`smart_icon`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_icon.props.g.dart; see README.md for the full API.
class SmartIcon extends SmartIconProps {
  const SmartIcon({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.height,
    super.iconFillColor,
    super.iconId,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.visualStyle,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _buildBound(bound)),
    );
  }

  Widget _buildBound(SmartBinding bound) {
    // Web: the picked icon, else a shape:* glyph, else the house fallback.
    // A bound value/displayText is the host-resolved icon id and wins.
    final String boundId = smartBindingText(bound)?.trim() ?? '';
    final String selectedId = bound.working == true
        ? 'spinner'
        : boundId.isNotEmpty
            ? boundId
            : iconId;
    final SmartIconData? icon = smartIcons[selectedId];
    final SmartShapeData? shape = smartShapes[selectedId];
    final bool useShape = icon == null && shape != null;
    final String effectiveId = icon != null || useShape ? selectedId : 'house';
    final String semanticsLabel =
        '${icon?.label ?? _shapeLabels[selectedId] ?? 'Home'} icon';
    // Web glyph colour: iconFillColor when picked, else iOS blue. The
    // generated default is that same blue, and the web drops a saved value
    // equal to the default before drawing, so the default blue does not
    // count as a picked colour: a coloured brand icon (PayPal) keeps its
    // own colours until another colour is picked.
    final bool customColor =
        iconFillColor.isNotEmpty && iconFillColor.toLowerCase() != '#007aff';
    final Color glyphColor =
        smartColor(iconFillColor) ?? const Color(0xFF007AFF);
    final fill = smartFill(backgroundColor);
    final double cornerRadius = smartNumber(radius, 12, maximum: 1000);
    // Web shadow: large/medium only; small and none draw no shadow here.
    final List<BoxShadow>? boxShadow = switch (shadow) {
      'large' => const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 8), blurRadius: 20)
        ],
      'medium' => const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 3), blurRadius: 9)
        ],
      _ => null,
    };
    final Widget glyph = FractionallySizedBox(
      widthFactor: 0.7,
      heightFactor: 0.7,
      child: useShape
          ? CustomPaint(
              painter: _SmartShapeGlyphPainter(shape, glyphColor),
              size: Size.infinite,
            )
          : SmartIconGlyph(
              iconId: effectiveId,
              color: glyphColor,
              customColor: customColor,
            ),
    );
    Widget surface = DecoratedBox(
      decoration: SmartDecoration(
        color: fill.color,
        gradient: fill.gradient,
        // Web always draws a 1px border: the picked colour, else
        // transparent (the generated default).
        border: Border.all(
            color: smartColor(borderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(cornerRadius),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(cornerRadius),
        child: Center(child: glyph),
      ),
    );
    surface = _SmartOuterShadow(
        shadows: boxShadow, radius: cornerRadius, child: surface);
    final bool tappable = bound.onTap != null && bound.disabled != true;
    if (bound.onTap != null) {
      surface = MouseRegion(
        cursor:
            tappable ? SystemMouseCursors.click : SystemMouseCursors.forbidden,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: tappable
              ? () => bound.onTap!.call(bound.record ?? effectiveId)
              : null,
          child: surface,
        ),
      );
    }
    // Web role="img" aria-label="<label> icon"; a host tap handler makes
    // it a button with the same label.
    return Semantics(
      image: bound.onTap == null,
      button: bound.onTap != null,
      enabled: bound.onTap == null ? null : tappable,
      label: semanticsLabel,
      child: surface,
    );
  }

  /// Shape labels from web SmartShapes.tsx (the generated shape data
  /// carries geometry only).
  static const Map<String, String> _shapeLabels = <String, String>{
    'shape:line': 'Line',
    'shape:arrow-line': 'Arrow line',
    'shape:elbow': 'Elbow connector',
    'shape:curve': 'Curve',
    'shape:rectangle': 'Rectangle',
    'shape:round-rectangle': 'Rounded rectangle',
    'shape:circle': 'Circle',
    'shape:oval': 'Oval',
    'shape:triangle': 'Triangle',
    'shape:diamond': 'Diamond',
    'shape:pentagon': 'Pentagon',
    'shape:hexagon': 'Hexagon',
    'shape:cross': 'Cross',
    'shape:arrow-right': 'Right arrow',
    'shape:arrow-left': 'Left arrow',
    'shape:arrow-up': 'Up arrow',
    'shape:arrow-down': 'Down arrow',
    'shape:decision': 'Decision',
    'shape:document': 'Document',
    'shape:terminator': 'Terminator',
    'shape:star': 'Five-point star',
    'shape:banner': 'Banner',
  };
}

/// One shape:* glyph as the web SmartShapeGlyph draws it: a 24x24 SVG
/// viewBox fitted (meet) into the box, stroke 1.5, round caps/joins,
/// filled unless the shape is an outline (line/arrow/elbow/curve).
class _SmartShapeGlyphPainter extends CustomPainter {
  const _SmartShapeGlyphPainter(this.shape, this.color);

  final SmartShapeData shape;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final double side = size.width < size.height ? size.width : size.height;
    if (side <= 0) return;
    final double scale = side / 24;
    final Offset offset =
        Offset((size.width - side) / 2, (size.height - side) / 2);
    final Path path;
    if (shape.circle) {
      path = Path()
        ..addOval(Rect.fromCircle(
            center: offset + Offset(12 * scale, 12 * scale),
            radius: 10 * scale));
    } else if (shape.ellipse) {
      path = Path()
        ..addOval(Rect.fromCenter(
            center: offset + Offset(12 * scale, 12 * scale),
            width: 20 * scale,
            height: 16 * scale));
    } else {
      path = smartSvgPath(shape.path,
          scaleX: scale, scaleY: scale, offset: offset);
    }
    if (!shape.outline) {
      canvas.drawPath(path, Paint()..color = color);
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5 * scale
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_SmartShapeGlyphPainter oldDelegate) =>
      oldDelegate.shape != shape || oldDelegate.color != color;
}

/// CSS box-shadow is clipped out of the element's own box; Flutter's
/// BoxShadow paints behind the whole decoration and shows through a
/// transparent fill. This paints the same shadow outside only.
class _SmartOuterShadow extends StatelessWidget {
  const _SmartOuterShadow({
    required this.shadows,
    required this.radius,
    required this.child,
  });

  final List<BoxShadow>? shadows;
  final double radius;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (shadows == null || shadows!.isEmpty) return child;
    return CustomPaint(
      painter: _SmartOuterShadowPainter(shadows!, radius),
      child: child,
    );
  }
}

class _SmartOuterShadowPainter extends CustomPainter {
  const _SmartOuterShadowPainter(this.shadows, this.radius);

  final List<BoxShadow> shadows;
  final double radius;

  @override
  void paint(Canvas canvas, Size size) {
    final Rect rect = Offset.zero & size;
    for (final BoxShadow shadow in shadows) {
      canvas.saveLayer(rect.inflate(shadow.blurRadius + 24), Paint());
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          rect.shift(shadow.offset).inflate(shadow.spreadRadius),
          Radius.circular(radius),
        ),
        Paint()
          ..color = shadow.color
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, shadow.blurSigma),
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, Radius.circular(radius)),
        Paint()..blendMode = BlendMode.clear,
      );
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(_SmartOuterShadowPainter oldDelegate) =>
      oldDelegate.shadows != shadows || oldDelegate.radius != radius;
}
