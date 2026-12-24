// Hand-written rendering for Smart Button (`smart_button`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_button + smart/shared SmartRuntime.jsx). The generator never
// overwrites this file; generated properties live in
// smart_button.props.g.dart.
//
// shapeId is overloaded on the web: a library icon id draws a glyph
// inside a normal rounded button; a shape:* value masks the whole
// button surface to that shape. iconPlacement / underlineColor /
// underlineWidth are real saved properties missing from the manifest,
// so they are hand-written parameters here (like disabled/working,
// which the host resolves) until the generator source carries them.

import 'dart:async';

import 'package:flutter/widgets.dart';

import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_paper.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_button.props.g.dart';

/// Smart Button (`smart_button`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_button.props.g.dart; see README.md for the full API.
class SmartButton extends SmartButtonProps {
  const SmartButton({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColorGradient,
    super.borderWidth,
    super.fontFamily,
    super.opacity,
    super.padding,
    super.textColor,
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
    this.working = false,
    this.iconPlacement,
    this.underlineColor,
    this.underlineWidth,
    this.clickValue,
  });

  /// Disabled state (web p.disabled / Disable when, host-resolved).
  final bool disabled;

  /// Host-forced working state; the button also enters it itself 300ms
  /// after a tap whose onClick returns a Future, until it settles
  /// (web working spinner + re-tap guard).
  final bool working;

  /// Saved iconPlacement: left / top / right / bottom of the caption.
  final String? iconPlacement;

  /// Saved underlineColor / underlineWidth: bar along the bottom edge.
  final String? underlineColor;
  final SmartNumber? underlineWidth;

  /// Record value passed to onClick (web fire('click', record)).
  final Object? clickValue;

  @override
  Widget build(BuildContext context) {
    // Buttons never print.
    if (visible == false || SmartPaperScope.isPaper(context)) {
      return const SizedBox.shrink();
    }
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartButtonSurface(button: this, bound: bound)),
    );
  }
}

class _SmartButtonSurface extends StatefulWidget {
  const _SmartButtonSurface({required this.button, required this.bound});

  final SmartButton button;
  final SmartBinding bound;

  @override
  State<_SmartButtonSurface> createState() => _SmartButtonSurfaceState();
}

class _SmartButtonSurfaceState extends State<_SmartButtonSurface> {
  bool _pressed = false;
  bool _focused = false;
  bool _working = false;
  bool _tapRunning = false;
  Timer? _workingTimer;

  @override
  void dispose() {
    _workingTimer?.cancel();
    super.dispose();
  }

  bool get _disabled => widget.button.disabled || widget.bound.disabled == true;

  void _tap() {
    final SmartButton button = widget.button;
    if (_disabled || widget.bound.working == true || _tapRunning) return;
    _tapRunning = true;
    _workingTimer = Timer(const Duration(milliseconds: 300), () {
      if (mounted) setState(() => _working = true);
    });
    // Binding wins for the value (record, like web fire('click',
    // record)); the saved click event still fires with the same value.
    final Object? tapValue =
        widget.bound.record ?? widget.bound.value ?? button.clickValue;
    Future<void>.sync(() async {
      await widget.bound.onTap?.call(tapValue);
      // The page's action: the button stays busy until it is done.
      final dynamic running = (button.onClick as dynamic)?.call(tapValue);
      if (running is Future) await running;
    }).catchError((Object _) {}).whenComplete(() {
      _workingTimer?.cancel();
      _tapRunning = false;
      if (mounted) setState(() => _working = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final SmartButton button = widget.button;
    final bool disabled = _disabled;
    final bool working =
        button.working || widget.bound.working == true || _working;
    final SmartIconData? icon = smartIcons[button.shapeId];
    final String labelText =
        smartBindingText(widget.bound) ?? button.label ?? '';
    final bool hasLabel = labelText.isNotEmpty;
    final double fontSize = smartNumber(button.textSize, 16);
    // Page appearance textColor (colour !important) beats labelColor;
    // backgroundColorGradient companion replaces the flat fill.
    final Color labelColor = smartColor(button.textColor) ??
        smartColor(button.labelColor) ??
        const Color(0xFFFFFFFF);
    final fill = smartFillWithCompanion(
        button.backgroundColor, button.backgroundColorGradient);
    final double cornerRadius = smartNumber(button.radius, 12);
    final String? placement = hasLabel &&
            const ['left', 'top', 'right', 'bottom']
                .contains(button.iconPlacement)
        ? button.iconPlacement
        : null;
    final bool stacked = placement == 'top' || placement == 'bottom';
    // Web icon side: explicit placement wins; else labelAlignment left
    // puts the icon far right, right far left, centre/unset before label.
    final String iconSide = placement != null
        ? 'inline'
        : icon != null && hasLabel
            ? button.labelAlignment == 'left'
                ? 'end'
                : button.labelAlignment == 'right'
                    ? 'start'
                    : 'inline'
            : 'inline';

    Widget glyph(String iconId, Color color, bool customColor) {
      // Glyph box min(65%, max(24px, 1.1em)) of the content box.
      return LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double wanted = fontSize * 1.1 > 24 ? fontSize * 1.1 : 24;
          final double width = constraints.hasBoundedWidth
              ? (constraints.maxWidth * 0.65 < wanted
                  ? constraints.maxWidth * 0.65
                  : wanted)
              : wanted;
          final double height = constraints.hasBoundedHeight
              ? (constraints.maxHeight * 0.65 < wanted
                  ? constraints.maxHeight * 0.65
                  : wanted)
              : wanted;
          return SizedBox(
            width: width,
            height: height,
            child: SmartIconGlyph(
                iconId: iconId, color: color, customColor: customColor),
          );
        },
      );
    }

    final Widget? glyphWidget = working
        ? glyph('spinner', labelColor, false)
        : icon != null
            ? glyph(
                button.shapeId,
                smartColor(button.iconFillColor) ?? labelColor,
                (button.iconFillColor ?? '').isNotEmpty)
            : null;
    final Widget? labelWidget = hasLabel
        ? Flexible(
            child: WebText(
              labelText,
              breakWords: true,
              textAlign: smartTextAlign(button.labelAlignment),
              softWrap: button.wrapText,
              maxLines: button.wrapText ? null : 1,
              overflow:
                  button.wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
              style: smartTextStyle(
                fontSize: fontSize,
                color: labelColor,
                fontFamily: smartFontFamily(button.fontFamily),
                // headerBold three-state (web): null unset = 600,
                // true = 700, false = 400.
                fontWeight: button.headerBold == null
                    ? FontWeight.w600
                    : button.headerBold!
                        ? FontWeight.w700
                        : FontWeight.w400,
              ),
            ),
          )
        : null;

    final List<Widget> rowChildren = [
      if (glyphWidget != null &&
          placement != 'right' &&
          placement != 'bottom' &&
          iconSide != 'end')
        glyphWidget,
      if (labelWidget != null) labelWidget,
      if (glyphWidget != null &&
          (placement == 'right' || placement == 'bottom' || iconSide == 'end'))
        glyphWidget,
    ];
    final MainAxisAlignment justify = stacked
        ? MainAxisAlignment.center
        : !hasLabel
            ? MainAxisAlignment.center
            : switch (button.labelAlignment) {
                'right' => MainAxisAlignment.end,
                'center' => MainAxisAlignment.center,
                _ => MainAxisAlignment.start,
              };
    final CrossAxisAlignment crossAlign = stacked
        ? switch (button.labelAlignment) {
            'left' => CrossAxisAlignment.start,
            'right' => CrossAxisAlignment.end,
            _ => CrossAxisAlignment.center,
          }
        : CrossAxisAlignment.center;
    // marginLeft/Right auto for far-side icons.
    final List<Widget> spacedChildren = [
      for (int index = 0; index < rowChildren.length; index++) ...[
        if (index > 0)
          SizedBox(width: stacked ? 0 : 6, height: stacked ? 4 : 0),
        if ((iconSide == 'end' && index == rowChildren.length - 1) ||
            (iconSide == 'start' && index == 1))
          const Spacer(),
        rowChildren[index],
      ],
    ];
    Widget content = stacked
        ? Column(
            mainAxisAlignment: justify,
            crossAxisAlignment: crossAlign,
            mainAxisSize: MainAxisSize.min,
            children: spacedChildren)
        : Row(
            mainAxisAlignment: justify,
            crossAxisAlignment: crossAlign,
            children: spacedChildren);

    final Color? underline = smartColor(button.underlineColor);
    final double underlineBarWidth = underline == null
        ? 0
        : smartNumber(button.underlineWidth, 3, maximum: 24);
    Widget surface = DecoratedBox(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFF007AFF),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(button.borderColor) ?? const Color(0x00000000),
            // Page appearance borderWidth (number 0-24) when saved.
            width: smartAppearanceNumber(button.borderWidth, 0, 24) ?? 1),
        borderRadius: smartShapeRadius(button.shapeId, cornerRadius),
        boxShadow: smartPageShadow(button.shadow),
      ),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Padding(
            // Page appearance padding (number 0-128, all sides
            // !important) replaces the runtime padding when saved.
            padding: smartAppearanceNumber(button.padding, 0, 128) != null
                ? EdgeInsets.all(
                    smartAppearanceNumber(button.padding, 0, 128)!)
                : icon != null && !hasLabel && !working
                    ? const EdgeInsets.all(4)
                    : stacked
                        ? const EdgeInsets.symmetric(
                            horizontal: 9, vertical: 7)
                        // 10px and the 1px border CSS lays outside it.
                        : const EdgeInsets.symmetric(horizontal: 11),
            // The caption starts at its own side, across the whole button.
            child: Align(
              alignment: stacked
                  ? switch (button.labelAlignment) {
                      'left' => Alignment.centerLeft,
                      'right' => Alignment.centerRight,
                      _ => Alignment.center,
                    }
                  : Alignment.center,
              child: content,
            ),
          ),
          if (underlineBarWidth > 0)
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: underlineBarWidth,
              child: ColoredBox(color: underline!),
            ),
        ],
      ),
    );
    // Shape mask clips fill/border/label/underline/shadow together.
    surface = SmartShapeMask(shapeId: button.shapeId, child: surface);
    if (_focused && !disabled) {
      surface = DecoratedBox(
        decoration: SmartDecoration(
          border: Border.all(color: const Color(0x73007AFF), width: 3),
          borderRadius: smartShapeRadius(button.shapeId, cornerRadius),
        ),
        child: surface,
      );
    }
    if (disabled) {
      surface = Opacity(
        // Page appearance opacity overrides the disabled 0.4.
        opacity: smartAppearanceOpacity(button.opacity) ?? 0.4,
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
    if (!disabled && smartAppearanceOpacity(button.opacity) != null) {
      surface = Opacity(
          opacity: smartAppearanceOpacity(button.opacity)!, child: surface);
    }
    final bool reducedMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    surface = AnimatedScale(
      scale: _pressed && !disabled && !reducedMotion ? 0.96 : 1,
      duration: const Duration(milliseconds: 180),
      curve: const Cubic(0.2, 0.8, 0.2, 1),
      child: surface,
    );
    return Semantics(
      button: true,
      enabled: !disabled,
      label: hasLabel ? labelText : icon?.label ?? 'Button',
      child: Focus(
        onFocusChange: (bool focused) => setState(() => _focused = focused),
        child: MouseRegion(
          cursor: disabled
              ? SystemMouseCursors.forbidden
              : SystemMouseCursors.click,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: disabled ? null : _tap,
            onTapDown: (_) => setState(() => _pressed = true),
            onTapUp: (_) => setState(() => _pressed = false),
            onTapCancel: () => setState(() => _pressed = false),
            child: surface,
          ),
        ),
      ),
    );
  }
}
