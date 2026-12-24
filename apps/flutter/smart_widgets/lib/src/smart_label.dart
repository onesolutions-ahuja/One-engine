// Hand-written rendering for Smart Label (`smart_label`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_label + smart/shared). The generator never overwrites this
// file; generated properties live in smart_label.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_label.props.g.dart';

/// Smart Label (`smart_label`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_label.props.g.dart; see README.md for the full API.
class SmartLabel extends SmartLabelProps {
  const SmartLabel({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.borderWidth,
    super.allowImageUpload,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.contextApiName,
    super.defaultValue,
    super.defaultValueColor,
    super.headerBold,
    super.height,
    super.inputRows,
    super.keypad,
    super.labelAlignment,
    super.labelColor,
    super.maskInput,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.shapeId,
    super.textSize,
    super.textSource,
    super.value,
    super.visualStyle,
    super.width,
    super.wrapText,
  });

  @override
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) =>
            _buildBound(context, bound),
      );

  Widget _buildBound(BuildContext context, SmartBinding bound) {
    if (visible == false) return const SizedBox.shrink();
    // The sides alone take 24: a narrower label is as wide as they are, and
    // its letters show from the left side on, one under the other.
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints box) =>
          box.maxWidth >= 24
              ? _box(context, bound, false)
              : OverflowBox(
                  alignment: Alignment.topLeft,
                  minWidth: 24,
                  maxWidth: 24,
                  child: ClipRect(child: _box(context, bound, true)),
                ),
    );
  }

  Widget _box(BuildContext context, SmartBinding bound, bool narrow) {
    // Web text priority (SmartRuntime.jsx): bound displayText/value
    // wins, else first non-empty of textSource, defaultValue, value,
    // label.
    final String text = smartBindingText(bound) ??
        [textSource, defaultValue, value, label ?? '']
            .firstWhere((String item) => item.isNotEmpty, orElse: () => '');
    final fill = smartFill(backgroundColor);
    // Web: borderColor 'transparent' is the unset default, width 0; any
    // other colour draws a 1px solid border.
    final Color? border =
        borderColor == 'transparent' ? null : smartColor(borderColor);
    final double cornerRadius = smartNumber(radius, 12);
    return smartBindingWrap(
      bound,
      SmartOuterShadow(
        shadows: smartShadow(shadow),
        radius: smartShapeRadius(shapeId, cornerRadius),
        child: SmartShapeMask(
        shapeId: shapeId,
        child: Container(
          decoration: SmartDecoration(
            color: fill.color,
            gradient: fill.gradient,
            // Saved borderWidth (clamp 0-24) wins; unset is 1 with a
            // border colour, else 0 (no border drawn above).
            border: border == null
                ? null
                : Border.all(
                    color: border,
                    width: smartAppearanceNumber(borderWidth, 0, 24) ?? 1),
            borderRadius: smartShapeRadius(shapeId, cornerRadius),
          ),
          child: Padding(
            // Web .smart-display-text: padding 0 12px, vertically centred
            // (safe center), horizontal by labelAlignment, overflow hidden.
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Align(
              alignment: narrow ? Alignment.topLeft : switch (labelAlignment) {
                'center' => Alignment.center,
                'right' => Alignment.centerRight,
                _ => Alignment.centerLeft,
              },
              child: WebText(
                text,
                breakWords: true,
                textAlign: smartTextAlign(labelAlignment),
                // wrapText false is nowrap + clipped on the web (no ellipsis);
                // true is pre-wrap with overflow-wrap anywhere.
                softWrap: wrapText,
                maxLines: wrapText ? null : 1,
                overflow: narrow ? TextOverflow.visible : TextOverflow.clip,
                style: smartTextStyle(tight: true, 
                  fontSize: smartNumber(textSize, 16),
                  color: smartColor(labelColor) ?? const Color(0xFF1D1D1F),
                  fontWeight: headerBold ? FontWeight.w700 : FontWeight.w400,
                ),
              ),
            ),
          ),
        ),
      )),
    );
  }
}
