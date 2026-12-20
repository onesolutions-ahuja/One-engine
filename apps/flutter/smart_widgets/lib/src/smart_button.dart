// Hand-written rendering for Smart Button (`smart_button`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_button + smart/shared). The generator never overwrites this
// file; generated properties live in smart_button.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_button.props.g.dart';

/// Smart Button (`smart_button`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_button.props.g.dart; see README.md for the full API.
class SmartButton extends SmartButtonProps {
  const SmartButton({
    super.key,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.headerBold,
    super.height,
    super.iconFillColor,
    super.labelAlignment,
    super.labelColor,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.shapeId,
    super.textSize,
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onClick,
    super.onChange,
    this.disabled = false,
  });

  /// Disabled state (web p.disabled / Disable when, host-resolved).
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    // Web: background backgroundColor || #007aff, text labelColor || #fff,
    // 1px border in borderColor, radius fallback 12, padding 0 10px,
    // font size fallback 16, weight 700 when headerBold else 400.
    // labelAlignment null resolves to 'left' (no icon drawn yet; library
    // icon shapeIds are SVG masks on the web and are not built yet).
    final String alignment = labelAlignment ?? 'left';
    final fill = smartFill(backgroundColor);
    final double cornerRadius = smartNumber(radius, 12);
    final Widget text = Text(
      label ?? '',
      textAlign: smartTextAlign(alignment),
      softWrap: wrapText,
      maxLines: wrapText ? null : 1,
      overflow: wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
      style: smartTextStyle(
        fontSize: smartNumber(textSize, 16),
        color: smartColor(labelColor) ?? const Color(0xFFFFFFFF),
        fontWeight: headerBold ? FontWeight.w700 : FontWeight.w400,
      ),
    );
    return _SmartButtonSurface(
      disabled: disabled,
      onTap: disabled ? null : () => onClick?.call(null),
      builder: (bool hovered, bool pressed) {
        Widget surface = DecoratedBox(
          decoration: BoxDecoration(
            color: fill.color ?? const Color(0xFF007AFF),
            gradient: fill.gradient,
            border: Border.all(
                color: smartColor(borderColor) ?? const Color(0x00000000)),
            borderRadius: smartShapeRadius(shapeId, cornerRadius),
            // iOS hover lift replaces the shadow on hover.
            boxShadow: hovered && !disabled
                ? const [
                    BoxShadow(
                        color: Color(0x1F000000),
                        offset: Offset(0, 4),
                        blurRadius: 12)
                  ]
                : smartShadow(shadow),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Align(
              alignment: switch (alignment) {
                'center' => Alignment.center,
                'right' => Alignment.centerRight,
                _ => Alignment.centerLeft,
              },
              child: text,
            ),
          ),
        );
        if (disabled) {
          // Web disabled: opacity .4, grayscale(.7), not-allowed.
          surface = Opacity(
            opacity: 0.4,
            child: ColorFiltered(
              colorFilter: const ColorFilter.matrix(<double>[
                0.51, 0.52, 0.07, 0, 0, //
                0.21, 0.82, 0.07, 0, 0, //
                0.21, 0.52, 0.37, 0, 0, //
                0, 0, 0, 1, 0,
              ]),
              child: surface,
            ),
          );
        }
        // iOS press: scale .96 (brightness .92 approximated by scale).
        return AnimatedScale(
          scale: pressed && !disabled ? 0.96 : 1,
          duration: const Duration(milliseconds: 180),
          curve: const Cubic(0.2, 0.8, 0.2, 1),
          child: surface,
        );
      },
    );
  }
}

/// Hover/press tracking for the button surface (web :hover / :active).
class _SmartButtonSurface extends StatefulWidget {
  const _SmartButtonSurface({
    required this.disabled,
    required this.onTap,
    required this.builder,
  });

  final bool disabled;
  final VoidCallback? onTap;
  final Widget Function(bool hovered, bool pressed) builder;

  @override
  State<_SmartButtonSurface> createState() => _SmartButtonSurfaceState();
}

class _SmartButtonSurfaceState extends State<_SmartButtonSurface> {
  bool _hovered = false;
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      enabled: !widget.disabled,
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.forbidden
            : SystemMouseCursors.click,
        onEnter: (_) => setState(() => _hovered = true),
        onExit: (_) => setState(() {
          _hovered = false;
          _pressed = false;
        }),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          onTapDown: (_) => setState(() => _pressed = true),
          onTapUp: (_) => setState(() => _pressed = false),
          onTapCancel: () => setState(() => _pressed = false),
          child: widget.builder(_hovered, _pressed),
        ),
      ),
    );
  }
}
