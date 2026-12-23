// Hand-written rendering for Smart Textbox (`smart_textbox`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_textbox + smart/shared). The generator never overwrites this
// file; generated properties live in smart_textbox.props.g.dart.

import 'dart:async';

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_textbox.props.g.dart';

/// Smart Textbox (`smart_textbox`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_textbox.props.g.dart; see README.md for the full API.
class SmartTextbox extends SmartTextboxProps {
  const SmartTextbox({
    super.key,
    super.binding,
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
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) =>
            _buildBound(context, bound),
      );

  Widget _buildBound(BuildContext context, SmartBinding bound) {
    if (visible == false) return const SizedBox.shrink();
    // Web .smart-textbox-pair: exact 50/50 halves, 1px border, radius
    // fallback 6, pair font size fallback 14. Editable only when the
    // host passes a binding with onChange and readonly/disabled are
    // not set (web: editable when readonly === false).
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
      decoration: SmartDecoration(
          color: captionFill.color, gradient: captionFill.gradient),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: captionPadding),
        child: Align(
          alignment: switch (labelAlignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: WebText(
            label ?? '',
            textAlign: smartTextAlign(labelAlignment),
            style: smartTextStyle(tight: true, 
              fontSize: pairFontSize,
              color: smartColor(labelColor) ?? const Color(0xFF334155),
            ),
          ),
        ),
      ),
    );

    final valueFill = smartFill(supportingBackgroundColor);
    // As tall as its text, in the middle of the panel.
    Widget value = Container(
      decoration: SmartDecoration(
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
          heightFactor: 1,
          // A box given its own height keeps its text at the top.
          alignment: switch ((
            supportingAlignment ?? headerAlignment,
            smartNumberIsTyped(supportingBoxHeight)
          )) {
            ('center', false) => Alignment.center,
            ('right', false) => Alignment.centerRight,
            (_, false) => Alignment.centerLeft,
            ('center', true) => Alignment.topCenter,
            ('right', true) => Alignment.topRight,
            _ => Alignment.topLeft,
          },
          child: _SmartTextboxValue(
            // Bound displayText/value wins; else resolved textSource.
            text: smartBindingText(bound) ?? textSource,
            editable: binding != null &&
                bound.onChange != null &&
                bound.readonly != true &&
                bound.disabled != true,
            onChanged: bound.onChange,
            textAlign: smartTextAlign(supportingAlignment ?? headerAlignment),
            wrapText: wrapText,
            style: smartTextStyle(tight: true, 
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
      decoration: SmartDecoration(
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
          children: [
            smartNumberIsTyped(supportingBoxWidth)
                ? Flexible(child: value)
                : Expanded(child: value),
          ],
        ),
      ),
    );
    if (smartNumberIsTyped(headerBoxWidth) ||
        smartNumberIsTyped(headerBoxHeight)) {
      panel = Align(
        alignment: Alignment.topLeft,
        child: SizedBox(
          width: smartNumberIsTyped(headerBoxWidth)
              ? smartNumber(headerBoxWidth, 0, maximum: 1200)
              : null,
          height: smartNumberIsTyped(headerBoxHeight)
              ? smartNumber(headerBoxHeight, 0, maximum: 1200)
              : double.infinity,
          child: panel,
        ),
      );
    }

    return smartBindingWrap(
      bound,
      SmartShapeMask(
        shapeId: shapeId,
        child: Container(
          decoration: SmartDecoration(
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
      ),
    );
  }
}

/// Textbox value: read-only text exactly as before when the host
/// supplies no editable binding; an EditableText when bound editable.
/// Typing calls the host onChange debounced 300ms (web search/input
/// debounce); the host owns the value and rebuilds this component only.
class _SmartTextboxValue extends StatefulWidget {
  const _SmartTextboxValue({
    required this.text,
    required this.editable,
    required this.onChanged,
    required this.textAlign,
    required this.wrapText,
    required this.style,
  });

  final String text;
  final bool editable;
  final Future<void> Function(Object? value)? onChanged;
  final TextAlign textAlign;
  final bool wrapText;
  final TextStyle style;

  @override
  State<_SmartTextboxValue> createState() => _SmartTextboxValueState();
}

class _SmartTextboxValueState extends State<_SmartTextboxValue> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.text);
  final FocusNode _focusNode = FocusNode();
  Timer? _debounce;
  String? _pendingText;

  @override
  void didUpdateWidget(_SmartTextboxValue oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Host value wins when it changes and the user is not mid-edit
    // with unsent text; never fight the cursor.
    if (widget.text != oldWidget.text &&
        _pendingText == null &&
        _controller.text != widget.text) {
      _controller.text = widget.text;
    }
  }

  void _typed(String next) {
    _pendingText = next;
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), _flush);
  }

  void _flush() {
    final String? pending = _pendingText;
    if (pending == null) return;
    _pendingText = null;
    widget.onChanged?.call(pending);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _flush();
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.editable) {
      return WebText(
        widget.text,
        breakWords: true,
        textAlign: widget.textAlign,
        softWrap: widget.wrapText,
        maxLines: widget.wrapText ? null : 1,
        overflow: widget.wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
        style: widget.style,
      );
    }
    return SmartTextShift(
      style: DefaultTextStyle.of(context).style.merge(widget.style), sideways: smartCaretRoom(widget.textAlign),
      child: EditableText(
      controller: _controller,
      focusNode: _focusNode,
      style: smartInputStyle(context, widget.style),
      cursorColor: widget.style.color ?? const Color(0xFF1E293B),
      backgroundCursorColor: const Color(0x00000000),
      textAlign: widget.textAlign,
      maxLines: widget.wrapText ? null : 1,
      onChanged: _typed,
      onSubmitted: (_) => _flush(),
    ));
  }
}
