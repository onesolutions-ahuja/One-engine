// Hand-written rendering for Smart Input Box (`smart_text`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_text + smart/shared). The generator never overwrites this
// file; generated properties live in smart_text.props.g.dart.

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_text.props.g.dart';

/// Smart Input Box (`smart_text`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// keypad number/decimal/date opens the web on-screen keypad popover
/// (264 wide, below the box or above when no room, Done/outside/
/// Escape closes, no OS keyboard). Image upload uses the binding's
/// onUploadImage host callback (host picks/stores, returns
/// asset:<uuid>); with none, a tap forwards to binding.onTap.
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
    super.borderWidth,
    super.displayMode,
    super.opacity,
    super.padding,
    super.placeholder,
    super.readonly,
    super.textColor,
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
          smartBindingWrap(bound, _buildBound(bound), hiddenDots: false),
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
    final String? boundText =
        bound.fieldRule?.hidden == true ? '••••' : smartBindingText(bound);
    // Web value chain: textSource, else defaultValue, else label for
    // display; the input itself never starts from the label. A formula
    // the host has not resolved shows blank, never the formula text.
    final String literalValue =
        textSource.isNotEmpty && !_isFormulaSource ? textSource : defaultValue;
    final String value = boundText ?? literalValue;
    final bool dataBound = textSource.trim().isNotEmpty;
    // Web: a data-bound box is display text, not an input, unless it is
    // saved readonly === false or has a change action of its own (the page
    // keeping its value is no such action); displayMode 'display' does the
    // same unbound. Any other box is typed in.
    final bool ownChange = readonly == false || onChange != null;
    final bool display =
        !ownChange && (dataBound || displayMode == 'display');
    final bool editable = !display &&
        (ownChange || bound.onChange != null) &&
        bound.readonly != true &&
        bound.disabled != true;
    final double fontSize = smartNumber(textSize, 16);
    final double cornerRadius = smartNumber(radius, 12);
    final bool missing =
        mandatory && bound.error != null && bound.error!.isNotEmpty;
    final Color? pickedBorder =
        borderColor == 'transparent' ? null : smartColor(borderColor);
    // Page appearance textColor colours the input only; display text
    // keeps labelColor.
    final Color fieldTextColor = display
        ? smartColor(labelColor) ?? const Color(0xFF1D1D1F)
        : smartColor(textColor) ??
            smartColor(defaultValueColor ?? labelColor) ??
            const Color(0xFF1D1D1F);
    // Web placeholder colour is the label colour when picked, else
    // grey; the generated labelColor default is the inherited text
    // colour, which the web drops before drawing, so it reads unset.
    final Color placeholderColor = mandatory
        // The required mark's wrapper leaves the page's own grey.
        ? smartPageHint
        : labelColor.isNotEmpty && labelColor.toLowerCase() != '#1d1d1f'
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
      // Web placeholder is label || placeholder; aria label is
      // label || placeholder || 'Input'. Display shows neither.
      placeholder: display
          ? ''
          : (label?.isNotEmpty ?? false)
              ? label!
              : placeholder ?? '',
      semanticsLabel: (label?.isNotEmpty ?? false)
          ? label!
          : (placeholder?.isNotEmpty ?? false)
              ? placeholder!
              : 'Input',
      textAlign: smartTextAlign(labelAlignment),
      alignment: switch (labelAlignment) {
        'center' => Alignment.center,
        'right' => Alignment.centerRight,
        _ => Alignment.centerLeft,
      },
      style: smartTextStyle(
        fontSize: fontSize,
        color: fieldTextColor,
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
        'number' || 'decimal' || 'date' => TextInputType.none,
        _ => rows > 1 ? TextInputType.multiline : TextInputType.text,
      },
      keypad: rows <= 1 ? keypad : '',
      allowImageUpload: allowImageUpload,
      onUploadTap: bound.onTap,
      onUploadImage: bound.onUploadImage,
      onChanged: (String next) {
        bound.onChange?.call(next);
        onChange?.call(next);
      },
    );
    Widget surface = SmartShapeMask(
      shapeId: shapeId,
      child: Container(
        decoration: SmartDecoration(
          color: missing ? const Color(0xFFFFF5F5) : fill.color,
          gradient: missing ? null : fill.gradient,
          // Web input: 1px solid, borderColor else transparent.
          // Display: 1px only when a border colour is picked.
          // Missing required: 2px red (field-rule CSS).
          border: missing
              ? Border.all(color: const Color(0xFFFF3B30), width: 2)
              : display && pickedBorder == null
                  ? null
                  : Border.all(
                      color: pickedBorder ?? const Color(0x00000000),
                      // Saved borderWidth clamp 0-24; display default
                      // 1 with a border colour else 0, input default 1.
                      width: smartAppearanceNumber(borderWidth, 0, 24) ?? 1),
          borderRadius: smartShapeRadius(shapeId, cornerRadius),
        ),
        child: ClipRRect(
          borderRadius: smartShapeRadius(shapeId, cornerRadius),
          child: field,
        ),
      ),
    );
    surface = _SmartOuterShadow(
      shadows: smartPageShadow(shadow),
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
              child: WebText(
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
    required this.onUploadImage,
    required this.keypad,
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
  final Future<String> Function()? onUploadImage;
  final String keypad;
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
  final LayerLink _keypadLink = LayerLink();
  OverlayEntry? _keypadEntry;
  Timer? _keypadCloseTimer;
  bool _uploadBusy = false;
  String _uploadError = '';

  bool get _keypadMode =>
      widget.editable &&
      (widget.keypad == 'number' ||
          widget.keypad == 'decimal' ||
          widget.keypad == 'date');

  @override
  void initState() {
    super.initState();
    _focusNode.addListener(_focusChanged);
  }

  void _focusChanged() {
    if (mounted && _focused != _focusNode.hasFocus) {
      setState(() => _focused = _focusNode.hasFocus);
    }
    if (_focusNode.hasFocus && _keypadMode) {
      _keypadCloseTimer?.cancel();
      _openKeypad();
    } else if (!_focusNode.hasFocus) {
      // Tapping a keypad key drops text focus first; the key press
      // refocuses and cancels this, a real outside tap closes.
      _scheduleKeypadClose();
    }
  }

  void _openKeypad() {
    if (_keypadEntry != null || !mounted) return;
    final RenderBox? box = context.findRenderObject() as RenderBox?;
    final Size screen = MediaQuery.sizeOf(context);
    final double top = box?.localToGlobal(Offset.zero).dy ?? 0;
    final double height = box?.size.height ?? 48;
    // Web: below the box, above when there is no room (264x~360).
    final bool above = top + height + 370 > screen.height && top > 370;
    _keypadEntry = OverlayEntry(
      builder: (BuildContext context) => Positioned(
        width: 264,
        child: CompositedTransformFollower(
          link: _keypadLink,
          showWhenUnlinked: false,
          targetAnchor: above ? Alignment.topLeft : Alignment.bottomLeft,
          followerAnchor: above ? Alignment.bottomLeft : Alignment.topLeft,
          offset: Offset(0, above ? -8 : 8),
          child: TapRegion(
            groupId: 'smart-text-keypad',
            child: _SmartKeypadPopover(
              mode: widget.keypad,
              onKey: _keypadKey,
              onDone: () {
                _closeKeypad();
                _focusNode.unfocus();
              },
            ),
          ),
        ),
      ),
    );
    Overlay.of(context).insert(_keypadEntry!);
  }

  void _scheduleKeypadClose() {
    _keypadCloseTimer?.cancel();
    _keypadCloseTimer = Timer(const Duration(milliseconds: 300), _closeKeypad);
  }

  void _closeKeypad() {
    _keypadCloseTimer?.cancel();
    _keypadEntry?.remove();
    _keypadEntry = null;
  }

  /// numpadValue.mjs: normalize + press for number/decimal/date.
  void _keypadKey(String key) {
    _keypadCloseTimer?.cancel();
    if (!_focusNode.hasFocus) _focusNode.requestFocus();
    String current = _controller.text;
    if (widget.keypad == 'date') {
      final RegExpMatch? iso =
          RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(current.trim());
      if (iso != null)
        current = '${iso.group(3)}/${iso.group(2)}/${iso.group(1)}';
    }
    String next;
    if (key == 'C') {
      next = '';
    } else if (key == '⌫') {
      String digits = current.replaceAll(RegExp(r'[^0-9.]'), '');
      if (widget.keypad == 'date') {
        digits = current.replaceAll(RegExp(r'[^0-9]'), '');
        if (digits.isNotEmpty) digits = digits.substring(0, digits.length - 1);
        next = _dateDigits(digits);
      } else {
        next = digits.isEmpty ? '' : digits.substring(0, digits.length - 1);
      }
    } else if (key == '.') {
      next = current.contains('.')
          ? current
          : '${current.isEmpty ? '0' : current}.';
    } else if (widget.keypad == 'date') {
      String digits = current.replaceAll(RegExp(r'[^0-9]'), '');
      if (digits.length >= 8) return;
      next = _dateDigits(digits + key);
    } else {
      String value = current.replaceAll(RegExp(r'[^0-9.]'), '');
      final int dot = value.indexOf('.');
      if (dot >= 0 && value.length - dot - 1 >= 2) return;
      if (value.replaceAll('.', '').length >= 12) return;
      next = value + key;
    }
    _controller.text = next;
    _controller.selection = TextSelection.collapsed(offset: next.length);
    _typed(next);
  }

  String _dateDigits(String digits) {
    if (digits.length <= 2) return digits;
    if (digits.length <= 4)
      return '${digits.substring(0, 2)}/${digits.substring(2)}';
    return '${digits.substring(0, 2)}/${digits.substring(2, 4)}/${digits.substring(4)}';
  }

  Future<void> _upload() async {
    final Future<String> Function()? upload = widget.onUploadImage;
    if (upload == null) {
      widget.onUploadTap?.call('upload');
      return;
    }
    if (_uploadBusy) return;
    setState(() {
      _uploadBusy = true;
      _uploadError = '';
    });
    try {
      final String asset = await upload();
      if (!mounted) return;
      setState(() => _uploadBusy = false);
      _controller.text = asset;
      _typed(asset);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _uploadBusy = false;
        _uploadError = '$error';
      });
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
    _closeKeypad();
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
        child: WebText(
          'Photo added',
          style: widget.style.copyWith(color: const Color(0xFF1D1D1F)),
        ),
      );
    } else if (widget.display || !widget.editable) {
      final String shown = widget.value;
      content = Align(
        alignment: widget.rows > 1 ? Alignment.topLeft : widget.alignment,
        child: WebText(
          shown.isNotEmpty
              ? (widget.masked ? '•' * shown.length : shown)
              : widget.display
                  ? ''
                  : widget.placeholder,
          breakWords: true,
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
                child: SmartTextShift(
                  style: DefaultTextStyle.of(context).style.merge(widget.style), sideways: smartCaretRoom(widget.textAlign),
                  child: EditableText(
                  controller: _controller,
                  focusNode: _focusNode,
                  style: smartInputStyle(context, widget.style),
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
                )),
              ),
            ),
          ),
          if (_controller.text.isEmpty && widget.placeholder.isNotEmpty)
            Positioned.fill(
              child: IgnorePointer(
                child: Align(
                  alignment:
                      widget.rows > 1 ? Alignment.topLeft : widget.alignment,
                  child: WebText(
                    widget.placeholder,
                    textAlign: widget.textAlign,
                    // A long hint is cut at the edge, not after a word.
                    softWrap: widget.rows > 1,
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
                label: _uploadError.isNotEmpty
                    ? _uploadError
                    : uploaded
                        ? 'Change photo'
                        : 'Upload image',
                glyph: _uploadBusy
                    ? '…'
                    : uploaded
                        ? '↻'
                        : '⇪',
                background: _uploadError.isNotEmpty
                    ? const Color(0xFFFFEBEA)
                    : const Color(0xFFE5F0FF),
                color: _uploadError.isNotEmpty
                    ? const Color(0xFFFF3B30)
                    : const Color(0xFF007AFF),
                fontSize: 18,
                onTap: _upload,
              ),
            ),
          ),
        ],
      );
    }
    if (_keypadMode) {
      content = CompositedTransformTarget(
        link: _keypadLink,
        child: TapRegion(
          groupId: 'smart-text-keypad',
          onTapOutside: (PointerDownEvent event) {
            _scheduleKeypadClose();
            _focusNode.unfocus();
          },
          child: Focus(
            onKeyEvent: (FocusNode node, KeyEvent event) {
              if (event is KeyDownEvent &&
                  event.logicalKey == LogicalKeyboardKey.escape) {
                _closeKeypad();
                _focusNode.unfocus();
                return KeyEventResult.handled;
              }
              return KeyEventResult.ignored;
            },
            child: content,
          ),
        ),
      );
    }
    // iOS focus ring: 3px accent at 35%, no offset.
    if (_focused && widget.editable) {
      content = DecoratedBox(
        decoration: SmartDecoration(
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
            decoration: SmartDecoration(
              color: background,
              borderRadius: BorderRadius.circular(10),
            ),
            child: ExcludeSemantics(
              child: WebText(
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

/// The web smartKeypadPopover: 264 wide, white, radius 16, 3-column
/// grid of 56-high keys, Done full width.
class _SmartKeypadPopover extends StatelessWidget {
  const _SmartKeypadPopover({
    required this.mode,
    required this.onKey,
    required this.onDone,
  });

  final String mode;
  final ValueChanged<String> onKey;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) {
    final List<String> keys = <String>[
      '7',
      '8',
      '9',
      '4',
      '5',
      '6',
      '1',
      '2',
      '3',
      if (mode == 'decimal') '.' else 'C',
      '0',
      '⌫',
    ];
    Widget keyButton(String key) {
      return Semantics(
        button: true,
        label: key == '⌫'
            ? 'Backspace'
            : key == 'C'
                ? 'Clear'
                : key,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => onKey(key),
          child: Container(
            height: 56,
            alignment: Alignment.center,
            decoration: SmartDecoration(
              color: const Color(0xFFF2F2F7),
              border: Border.all(color: const Color(0xFFE3E7ED)),
              borderRadius: BorderRadius.circular(12),
            ),
            child: WebText(key,
                style: smartTextStyle(
                    fontSize: 22,
                    color: const Color(0xFF1D1D1F),
                    fontWeight: FontWeight.w600)),
          ),
        ),
      );
    }

    return Container(
      width: 264,
      padding: const EdgeInsets.all(10),
      decoration: SmartDecoration(
        color: const Color(0xFFFFFFFF),
        borderRadius: BorderRadius.circular(16),
        boxShadow: const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 10), blurRadius: 28),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (int row = 0; row < 4; row++) ...[
            Row(
              children: [
                for (int column = 0; column < 3; column++) ...[
                  if (column > 0) const SizedBox(width: 8),
                  Expanded(child: keyButton(keys[row * 3 + column])),
                ],
              ],
            ),
            const SizedBox(height: 8),
          ],
          Semantics(
            button: true,
            label: 'Done',
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: onDone,
              child: Container(
                height: 48,
                alignment: Alignment.center,
                decoration: SmartDecoration(
                  color: const Color(0xFF007AFF),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: WebText('Done',
                    style: smartTextStyle(
                        fontSize: 17,
                        color: const Color(0xFFFFFFFF),
                        fontWeight: FontWeight.w600)),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
