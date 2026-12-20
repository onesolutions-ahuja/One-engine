// Hand-written rendering for Smart Textbox (`smart_textbox`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_textbox + smart/shared). The generator never overwrites this
// file; generated properties live in smart_textbox.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_textbox.props.g.dart';

/// Smart Textbox (`smart_textbox`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_textbox.props.g.dart; see README.md for the full API.
class SmartTextbox extends SmartTextboxProps {
  const SmartTextbox({
    super.key,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.boundField,
    super.displayMode,
    super.headerAlignment,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerBoxHeight,
    super.headerBoxWidth,
    super.headerRadius,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelAlignment,
    super.labelColor,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.shapeId,
    super.supportingAlignment,
    super.supportingBackgroundColor,
    super.supportingBold,
    super.supportingBorderColor,
    super.supportingBoxHeight,
    super.supportingBoxWidth,
    super.supportingRadius,
    super.supportingTextColor,
    super.supportingTextSize,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
    super.wrapText,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    // Web .smart-textbox-pair: exact 50/50 halves, 1px border, radius
    // fallback 6, pair font size fallback 14. Always read-only here:
    // readonly/recordId are host-injected on the web and not in this API.
    final double pairFontSize =
        smartNumber(textSize, 14, minimum: 8, maximum: 96);
    final double headerFontSize = headerTextSize == null
        ? pairFontSize
        : smartNumber(headerTextSize, 14, minimum: 8, maximum: 96);
    final double valueFontSize = supportingTextSize == null
        ? headerFontSize
        : smartNumber(supportingTextSize, 14, minimum: 8, maximum: 96);
    final bool narrow = MediaQuery.sizeOf(context).width <= 480;
    final double captionPadding = narrow ? 5 : 10;
    final double panelPadding = narrow ? 5 : 4;
    final double valuePadding = narrow ? 5 : 8;

    final captionFill = smartFill(backgroundColor);
    final Widget caption = DecoratedBox(
      decoration: BoxDecoration(
          color: captionFill.color, gradient: captionFill.gradient),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: captionPadding),
        child: Align(
          alignment: switch (labelAlignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: Text(
            label ?? '',
            textAlign: smartTextAlign(labelAlignment),
            style: smartTextStyle(
              fontSize: pairFontSize,
              color: smartColor(labelColor) ?? const Color(0xFF334155),
            ),
          ),
        ),
      ),
    );

    final valueFill = smartFill(supportingBackgroundColor);
    Widget value = DecoratedBox(
      decoration: BoxDecoration(
        color: valueFill.color,
        gradient: valueFill.gradient,
        border: Border.all(
            color:
                smartColor(supportingBorderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(
            smartNumber(supportingRadius, 3, maximum: 128)),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: valuePadding),
        child: Align(
          alignment: switch (supportingAlignment ?? headerAlignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: Text(
            // Host supplies resolved text for textSource.
            textSource,
            textAlign: smartTextAlign(supportingAlignment ?? headerAlignment),
            softWrap: wrapText,
            maxLines: wrapText ? null : 1,
            overflow: wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
            style: smartTextStyle(
              fontSize: valueFontSize,
              color: smartColor(supportingTextColor ?? headerTextColor) ??
                  const Color(0xFF1E293B),
              fontWeight: supportingBold || headerBold
                  ? FontWeight.w700
                  : FontWeight.w400,
            ),
          ),
        ),
      ),
    );
    if (smartNumberIsTyped(supportingBoxWidth) ||
        smartNumberIsTyped(supportingBoxHeight)) {
      value = SizedBox(
        width: smartNumberIsTyped(supportingBoxWidth)
            ? smartNumber(supportingBoxWidth, 0, maximum: 1200)
            : null,
        height: smartNumberIsTyped(supportingBoxHeight)
            ? smartNumber(supportingBoxHeight, 24, minimum: 12, maximum: 600)
            : null,
        child: value,
      );
    }

    final panelFill = smartFill(headerBodyColor);
    final Color? headerBorder = smartColor(headerBorderColor);
    Widget panel = DecoratedBox(
      decoration: BoxDecoration(
        color: panelFill.color,
        gradient: panelFill.gradient,
        border: headerBorder == null ? null : Border.all(color: headerBorder),
        borderRadius:
            BorderRadius.circular(smartNumber(headerRadius, 0, maximum: 128)),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: panelPadding),
        child: Row(
          mainAxisAlignment: smartMainAxisAlignment(headerAlignment),
          children: [Expanded(child: value)],
        ),
      ),
    );
    if (smartNumberIsTyped(headerBoxWidth) ||
        smartNumberIsTyped(headerBoxHeight)) {
      panel = Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: smartNumberIsTyped(headerBoxWidth)
              ? smartNumber(headerBoxWidth, 0, maximum: 1200)
              : null,
          height: smartNumberIsTyped(headerBoxHeight)
              ? smartNumber(headerBoxHeight, 0, maximum: 1200)
              : null,
          child: panel,
        ),
      );
    }

    return SmartShapeMask(
      shapeId: shapeId,
      child: DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(
            color: smartColor(borderColor) ?? const Color(0xFFD2DBE5)),
        borderRadius:
            BorderRadius.circular(smartNumber(radius, 6, maximum: 128)),
        boxShadow: smartShadow(shadow),
      ),
      child: ClipRRect(
        borderRadius:
            BorderRadius.circular(smartNumber(radius, 6, maximum: 128)),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: caption),
            Expanded(child: panel),
          ],
        ),
      ),
      ),
    );
  }
}
