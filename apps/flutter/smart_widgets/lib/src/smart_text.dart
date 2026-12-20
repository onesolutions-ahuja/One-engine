// Hand-written rendering for Smart Input Box (`smart_text`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_text + smart/shared). The generator never overwrites this
// file; generated properties live in smart_text.props.g.dart.

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_text.props.g.dart';

/// Smart Input Box (`smart_text`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// GAP: keypad number/decimal/date opens the web on-screen keypad
/// popover; here it selects the matching OS keyboard instead. Image
/// upload renders the exact web buttons, but picking/storing a file
/// needs a host upload callback (the binding has none yet), so a tap
/// is forwarded to binding.onTap and no file is picked.
/// in smart_text.props.g.dart; see README.md for the full API.
class SmartText extends SmartTextProps {
  const SmartText({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.allowImageUpload,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.boundField,
    super.contextApiName,
    super.defaultValue,
    super.defaultValueColor,
    super.headerBold,
    super.height,
    super.inputRows,
    super.keypad,
    super.labelAlignment,
    super.labelColor,
    super.mandatory,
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
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onChange,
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

  bool get _isFormulaSource {
    final String source = textSource.trim();
    return source.startsWith('=') ||
        source.contains('@') ||
        RegExp(r'^"').hasMatch(source) ||
        RegExp(r'^-?(\d+(\.\d*)?|\.\d+)\s*[+\-*/&]').hasMatch(source) ||
        RegExp(r'^[A-Za-z][A-Za-z0-9_]*\s*\(').hasMatch(source);
  }

  Widget _buildBound(SmartBinding bound) {
    final int rows =
        smartNumber(inputRows, 1, minimum: 1, maximum: 12).truncate();
    final String? boundText = smartBindingText(bound);
    // Web value chain: textSource, else defaultValue, else label for
    // display; the input itself never starts from the label. A formula
    // the host has not resolved shows blank, never the formula text.
    final String literalValue =
        textSource.isNotEmpty && !_isFormulaSource ? textSource : defaultValue;
    final String value = boundText ?? literalValue;
    final bool dataBound = textSource.trim().isNotEmpty;
    final bool hasChangeHandler = onChange != null || bound.onChange != null;
    final bool editable =
        hasChangeHandler && bound.readonly != true && bound.disabled != true;
    // Web: a data-bound box with no change action is display text, not
    // an input; an unbound box keeps the input look (placeholder).
    final bool display = !editable && dataBound;
    final double fontSize = smartNumber(textSize, 16);
    final double cornerRadius = smartNumber(radius, 12);
    final bool missing =
        mandatory && bound.error != null && bound.error!.isNotEmpty;
    final Color? pickedBorder =
        borderColor == 'transparent' ? null : smartColor(borderColor);
    final Color textColor = display
        ? smartColor(labelColor) ?? const Color(0xFF1D1D1F)
        : smartColor(defaultValueColor ?? labelColor) ??
            const Color(0xFF1D1D1F);
    // Web placeholder colour is the label colour when picked, else
    // grey; the generated labelColor default is the inherited text
    // colour, which the web drops before drawing, so it reads unset.
    final Color placeholderColor =
        labelColor.isNotEmpty && labelColor.toLowerCase() != '#1d1d1f'
            ? smartColor(labelColor) ?? const Color(0xFF64748B)
            : const Color(0xFF64748B);
    final fill =
        smartFill(backgroundColor ?? (display ? 'transparent' : '#f2f2f7'));
    final Widget field = _SmartTextField(
      value: value,
      editable: editable,
      display: display,
      rows: rows,
      masked: maskInput && rows <= 1,
      placeholder: label ?? '',
      semanticsLabel: (label?.isNotEmpty ?? false) ? label! : 'Input',
      textAlign: smartTextAlign(labelAlignment),
      alignment: switch (labelAlignment) {
        'center' => Alignment.center,
        'right' => Alignment.centerRight,
        _ => Alignment.centerLeft,
      },
      style: smartTextStyle(
        fontSize: fontSize,
        color: textColor,
        // Web display text honours headerBold; the native input does
        // not set a weight.
        fontWeight: display && headerBold ? FontWeight.w700 : FontWeight.w400,
        height: rows > 1 ? 1.35 : 1.2,
      ),
      placeholderStyle: smartTextStyle(
        fontSize: fontSize,
        color: placeholderColor,
        height: rows > 1 ? 1.35 : 1.2,
      ),
      wrapText: wrapText,
      keyboardType: switch (keypad) {
        'number' => TextInputType.number,
        'decimal' => const TextInputType.numberWithOptions(decimal: true),
        'date' => TextInputType.datetime,
        _ => rows > 1 ? TextInputType.multiline : TextInputType.text,
      },
      allowImageUpload: allowImageUpload,
      onUploadTap: bound.onTap,
      onChanged: (String next) {
        bound.onChange?.call(next);
        onChange?.call(next);
      },
    );
    Widget surface = SmartShapeMask(
      shapeId: shapeId,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: missing ? const Color(0xFFFFF5F5) : fill.color,
          gradient: missing ? null : fill.gradient,
          // Web input: 1px solid, borderColor else transparent.
          // Display: 1px only when a border colour is picked.
          // Missing required: 2px red (field-rule CSS).
          border: missing
              ? Border.all(color: const Color(0xFFFF3B30), width: 2)
              : display && pickedBorder == null
                  ? null
                  : Border.all(color: pickedBorder ?? const Color(0x00000000)),
          borderRadius: smartShapeRadius(shapeId, cornerRadius),
        ),
        child: ClipRRect(
          borderRadius: smartShapeRadius(shapeId, cornerRadius),
          child: field,
        ),
      ),
    );
    surface = _SmartOuterShadow(
      shadows: smartShadow(shadow),
      radius: cornerRadius,
      child: surface,
    );
    if (mandatory) {
      // Web required mark: red *, top 2 right 7, 15px bold.
      surface = Stack(
        children: [
          Positioned.fill(child: surface),
          const Positioned(
            top: 2,
            right: 7,
            child: IgnorePointer(
              child: Text(
                '*',
                style: TextStyle(
                  color: Color(0xFFFF3B30),
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                  height: 1,
                ),
              ),
            ),
          ),
        ],
      );
    }
    return Semantics(
      explicitChildNodes: true,
      textField: !display,
      label: (label?.isNotEmpty ?? false) ? label : 'Input',
      value: display ? null : value,
      readOnly: display ? null : !editable,
      obscured: maskInput && rows <= 1 ? true : null,
      enabled: bound.disabled == true ? false : null,
      child: surface,
    );
  }
}

/// The input/display surface: an [EditableText] when editable (typing
/// fires change on every keystroke, like the web), read-only text
/// otherwise, with the web placeholder and image-upload buttons.
class _SmartTextField extends StatefulWidget {
  const _SmartTextField({
    required this.value,
    required this.editable,
    required this.display,
    required this.rows,
    required this.masked,
    required this.placeholder,
    required this.semanticsLabel,
    required this.textAlign,
    required this.alignment,
    required this.style,
    required this.placeholderStyle,
    required this.wrapText,
    required this.keyboardType,
    required this.allowImageUpload,
    required this.onUploadTap,
    required this.onChanged,
  });

  final String value;
  final bool editable;
  final bool display;
  final int rows;
  final bool masked;
  final String placeholder;
  final String semanticsLabel;
  final TextAlign textAlign;
  final Alignment alignment;
  final TextStyle style;
  final TextStyle placeholderStyle;
  final bool wrapText;
  final TextInputType keyboardType;
  final bool allowImageUpload;
  final Future<void> Function(Object? value)? onUploadTap;
  final ValueChanged<String> onChanged;

  @override
  State<_SmartTextField> createState() => _SmartTextFieldState();
}

class _SmartTextFieldState extends State<_SmartTextField> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.value);
  final FocusNode _focusNode = FocusNode();
  bool _focused = false;
  DateTime? _ownEditAt;

  @override
  void initState() {
    super.initState();
    _focusNode.addListener(_focusChanged);
  }

  void _focusChanged() {
    if (mounted && _focused != _focusNode.hasFocus) {
      setState(() => _focused = _focusNode.hasFocus);
    }
  }

  @override
  void didUpdateWidget(_SmartTextField oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Web SmartReactiveInput: a value change arriving right after the
    // user's own keystroke is theirs and must not wipe what was just
    // typed; a later value from an action still shows.
    if (widget.value != oldWidget.value && _controller.text != widget.value) {
      final DateTime? ownEditAt = _ownEditAt;
      if (ownEditAt != null &&
          DateTime.now().difference(ownEditAt) <
              const Duration(milliseconds: 400)) {
        _ownEditAt = null;
        return;
      }
      _controller.text = widget.value;
    }
  }

  @override
  void dispose() {
    _focusNode.removeListener(_focusChanged);
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _typed(String next) {
    _ownEditAt = DateTime.now();
    setState(() {});
    widget.onChanged(next);
  }

  @override
  Widget build(BuildContext context) {
    final bool uploaded = widget.allowImageUpload &&
        RegExp(r'^asset:', caseSensitive: false)
            .hasMatch(_controller.text.trim());
    final double rightPadding =
        widget.allowImageUpload ? (uploaded ? 96 : 52) : 12;
    Widget content;
    if (uploaded) {
      // An uploaded photo is stored as asset:<id>; people see
      // "Photo added", never the code.
      content = Align(
        alignment: Alignment.centerLeft,
        child: Text(
          'Photo added',
          style: widget.style.copyWith(color: const Color(0xFF1D1D1F)),
        ),
      );
    } else if (widget.display || !widget.editable) {
      final String shown = widget.value;
      content = Align(
        alignment: widget.rows > 1 ? Alignment.topLeft : widget.alignment,
        child: Text(
          shown.isNotEmpty
              ? (widget.masked ? '•' * shown.length : shown)
              : widget.display
                  ? ''
                  : widget.placeholder,
          textAlign: widget.textAlign,
          softWrap: widget.display ? widget.wrapText : widget.rows > 1,
          maxLines: widget.display
              ? (widget.wrapText ? null : 1)
              : (widget.rows > 1 ? null : 1),
          overflow: TextOverflow.clip,
          style: shown.isNotEmpty ? widget.style : widget.placeholderStyle,
        ),
      );
    } else {
      content = Stack(
        children: [
          Positioned.fill(
            child: Align(
              alignment: widget.rows > 1 ? Alignment.topLeft : widget.alignment,
              child: SizedBox(
                width: double.infinity,
                child: EditableText(
                  controller: _controller,
                  focusNode: _focusNode,
                  style: widget.style,
                  cursorColor: widget.style.color ?? const Color(0xFF1D1D1F),
                  backgroundCursorColor: const Color(0x00000000),
                  selectionColor: const Color(0x4D007AFF),
                  textAlign: widget.textAlign,
                  maxLines: widget.rows > 1 ? null : 1,
                  obscureText: widget.masked,
                  autocorrect: !widget.masked,
                  enableSuggestions: !widget.masked,
                  keyboardType: widget.keyboardType,
                  textInputAction: widget.rows > 1
                      ? TextInputAction.newline
                      : TextInputAction.done,
                  onChanged: _typed,
                ),
              ),
            ),
          ),
          if (_controller.text.isEmpty && widget.placeholder.isNotEmpty)
            Positioned.fill(
              child: IgnorePointer(
                child: Align(
                  alignment:
                      widget.rows > 1 ? Alignment.topLeft : widget.alignment,
                  child: Text(
                    widget.placeholder,
                    textAlign: widget.textAlign,
                    maxLines: 1,
                    overflow: TextOverflow.clip,
                    style: widget.placeholderStyle,
                  ),
                ),
              ),
            ),
        ],
      );
    }
    content = Padding(
      padding: EdgeInsets.only(
        left: 12,
        right: rightPadding,
        top: widget.rows > 1 ? 8 : 0,
        bottom: widget.rows > 1 ? 8 : 0,
      ),
      child: content,
    );
    if (widget.allowImageUpload) {
      content = Stack(
        children: [
          Positioned.fill(child: content),
          if (uploaded)
            Positioned(
              right: 50,
              top: 0,
              bottom: 0,
              child: Center(
                child: _uploadButton(
                  label: 'Remove photo',
                  glyph: '✕',
                  background: const Color(0xFFFFEBEA),
                  color: const Color(0xFFFF3B30),
                  onTap: () {
                    _controller.text = '';
                    _typed('');
                  },
                ),
              ),
            ),
          Positioned(
            right: 6,
            top: 0,
            bottom: 0,
            child: Center(
              child: _uploadButton(
                label: uploaded ? 'Change photo' : 'Upload image',
                glyph: uploaded ? '↻' : '⇪',
                background: const Color(0xFFE5F0FF),
                color: const Color(0xFF007AFF),
                fontSize: 18,
                onTap: () => widget.onUploadTap?.call('upload'),
              ),
            ),
          ),
        ],
      );
    }
    // iOS focus ring: 3px accent at 35%, no offset.
    if (_focused && widget.editable) {
      content = DecoratedBox(
        decoration: BoxDecoration(
          border: Border.all(color: const Color(0x59007AFF), width: 3),
        ),
        child: content,
      );
    }
    return content;
  }

  Widget _uploadButton({
    required String label,
    required String glyph,
    required Color background,
    required Color color,
    double fontSize = 16,
    required VoidCallback onTap,
  }) {
    return Semantics(
      button: true,
      label: label,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: background,
              borderRadius: BorderRadius.circular(10),
            ),
            child: ExcludeSemantics(
              child: Text(
                glyph,
                style: TextStyle(
                  color: color,
                  fontSize: fontSize,
                  height: 1,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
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
