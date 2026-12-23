// Hand-written rendering for Smart Keyboard (`smart_keyboard`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_keyboard/SmartKeyboard.jsx + keyboardValue.mjs and
// SmartComponent.css). The generator never overwrites this file;
// generated properties live in smart_keyboard.props.g.dart.
//
// Web truth copied here:
// - iOS-style keyboard: letters / numbers (123) / symbols (#+=)
//   pages, shift (⇧, double-tap ⇪ caps lock), backspace (⌫), page
//   toggle, space, return (return/done/go/search/next/send), and a
//   hide key (⌄) when Show on focus is on. Email layout adds @ and
//   . beside a shorter space; URL adds / . .com; number layout
//   starts on the numbers page. Row 2 of letters is inset by half
//   keys. Keys stretch to the component width, rows share height,
//   key height 42 fallback.
// - It types into the text field the user last tapped (the focused
//   EditableText, at its caret/selection, firing that field's own
//   onChanged); with no field it keeps its own value. Every key
//   publishes Change with the full value; Return fires Click with
//   the value (next also moves focus; return in a multiline field
//   types a newline); Hide fires Dismiss with its own value.
// - Show on focus: hidden until a text field gains focus, hidden
//   again when focus leaves. Hide device keyboard asks the platform
//   to hide the soft keyboard while this one is used. Auto
//   capitalize starts shift-once at sentence starts.
// - Colours: body #d1d4d9, letter keys white/black, special keys
//   customButton1 (#abb0ba), return customButton3 (blue/white),
//   pressed key #d1d5db with an iOS callout bubble above a letter.
//   A colour equal to the generic smartDefault (#1d1d1f) means "not
//   set" (the web renderer drops it), so the renderer fallback wins.
// - Keys never take focus from the field. Disabled/readonly keys
//   are 55% opacity and inert. Binding value seeds/follows its own
//   value (echo-safe); binding onChange gets each new value,
//   onTap the Return value.

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_keyboard.props.g.dart';

/// Smart Keyboard (`smart_keyboard`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_keyboard.props.g.dart; see README.md for the full API.
class SmartKeyboard extends SmartKeyboardProps {
  const SmartKeyboard({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.customButton1Bold,
    super.customButton1BorderColor,
    super.customButton1Fill,
    super.customButton1Radius,
    super.customButton1TextColor,
    super.customButton1TextSize,
    super.customButton3Bold,
    super.customButton3BorderColor,
    super.customButton3Fill,
    super.customButton3Radius,
    super.customButton3TextColor,
    super.customButton3TextSize,
    super.gap,
    super.height,
    super.keyboardAutoCapitalize,
    super.keyboardHideDeviceKeyboard,
    super.keyboardLayout,
    super.keyboardReturnLabel,
    super.keyboardShowOnFocus,
    super.numpadFocusedFill,
    super.numpadFocusedTextColor,
    super.numpadKeyBold,
    super.numpadKeyBorderColor,
    super.numpadKeyFill,
    super.numpadKeyHeight,
    super.numpadKeyRadius,
    super.numpadKeyShadow,
    super.numpadKeyTextColor,
    super.numpadKeyTextSize,
    super.numpadPadding,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.visualStyle,
    super.width,
    super.onChange,
    super.onClick,
    super.onDismiss,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartKeyboardSurface(this, bound)),
    );
  }
}

class _KeyboardKey {
  const _KeyboardKey(this.key, this.label, this.kind, this.width);

  final String key;
  final String label;
  final String kind; // char | shift | backspace | page | space | return | hide
  final double width;
}

class _SmartKeyboardSurface extends StatefulWidget {
  const _SmartKeyboardSurface(this.component, this.bound);

  final SmartKeyboard component;
  final SmartBinding bound;

  @override
  State<_SmartKeyboardSurface> createState() => _SmartKeyboardSurfaceState();
}

class _SmartKeyboardSurfaceState extends State<_SmartKeyboardSurface> {
  late String _page = _startPage;
  late String _shift = _autoCapitalize && _layout == 'text' ? 'once' : 'off';
  late bool _visible = !_showOnFocus;
  String _pressed = '';
  String _own = '';
  String? _lastExternal;
  EditableTextState? _target;
  int _lastShiftTapMs = 0;

  SmartKeyboard get _component => widget.component;
  SmartBinding get _bound => widget.bound;
  bool get _disabled =>
      _bound.disabled == true ||
      _bound.readonly == true ||
      _bound.working == true;

  String get _layout => const <String>['text', 'email', 'url', 'number']
          .contains(_component.keyboardLayout)
      ? _component.keyboardLayout
      : 'text';
  String get _returnLabel => const <String>[
        'return',
        'done',
        'go',
        'search',
        'next',
        'send'
      ].contains(_component.keyboardReturnLabel)
          ? _component.keyboardReturnLabel
          : 'return';
  bool get _autoCapitalize => _component.keyboardAutoCapitalize;
  bool get _showOnFocus => _component.keyboardShowOnFocus;
  bool get _hideDeviceKeyboard => _component.keyboardHideDeviceKeyboard;
  String get _startPage => _layout == 'number' ? 'numbers' : 'letters';

  @override
  void initState() {
    super.initState();
    _own = _externalText(widget.bound) ?? '';
    _lastExternal = _externalText(widget.bound);
    FocusManager.instance.addListener(_focusChanged);
  }

  @override
  void didUpdateWidget(_SmartKeyboardSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.component.keyboardLayout != widget.component.keyboardLayout) {
      _page = _startPage;
    }
    if (!_showOnFocus) _visible = true;
    final String? external = _externalText(widget.bound);
    if (external != _lastExternal) {
      _lastExternal = external;
      if (external != null && external != _own) _own = external;
    }
  }

  @override
  void dispose() {
    FocusManager.instance.removeListener(_focusChanged);
    super.dispose();
  }

  static String? _externalText(SmartBinding bound) =>
      bound.displayText ?? bound.value?.toString();

  EditableTextState? _focusedField() {
    final BuildContext? focusContext =
        FocusManager.instance.primaryFocus?.context;
    if (focusContext == null) return null;
    final EditableTextState? field =
        focusContext.findAncestorStateOfType<EditableTextState>();
    if (field == null || !field.mounted) return null;
    if (field.widget.readOnly) return null;
    return field;
  }

  void _focusChanged() {
    if (!mounted) return;
    final EditableTextState? field = _focusedField();
    if (field != null) {
      _target = field;
      if (_hideDeviceKeyboard) {
        SystemChannels.textInput.invokeMethod<void>('TextInput.hide');
      }
      bool changed = false;
      if (_showOnFocus && !_visible) {
        _visible = true;
        changed = true;
      }
      if (_autoCapitalize && _layout == 'text' && _shift != 'lock') {
        final TextEditingValue value = field.widget.controller.value;
        final int caret =
            value.selection.isValid ? value.selection.start : value.text.length;
        final String next =
            _shouldAutoCapitalize(value.text, caret) ? 'once' : 'off';
        if (next != _shift) {
          _shift = next;
          changed = true;
        }
      }
      if (changed) setState(() {});
    } else if (_showOnFocus && _visible) {
      // Wait for the next focus target before deciding it was left.
      scheduleMicrotask(() {
        if (mounted && _focusedField() == null && _visible) {
          setState(() => _visible = false);
        }
      });
    }
  }

  static bool _shouldAutoCapitalize(String value, int? caret) {
    final String before = caret == null
        ? value
        : value.substring(0, caret.clamp(0, value.length));
    return before.trim().isEmpty ||
        RegExp(r'[.!?]\s+$').hasMatch(before) ||
        before.endsWith('\n');
  }

  /// Web applyKeyboardKey: insert / space / newline / backspace at a
  /// selection, removing a whole surrogate pair on backspace.
  static ({String value, int caret}) _applyKey(
      String value, String key, int? start, int? end) {
    final int from = (start ?? value.length).clamp(0, value.length);
    final int to = (end ?? from).clamp(from, value.length);
    if (key == 'backspace') {
      if (from != to) {
        return (
          value: value.substring(0, from) + value.substring(to),
          caret: from
        );
      }
      if (from == 0) return (value: value, caret: 0);
      final int code = value.codeUnitAt(from - 1);
      final int size = from > 1 && code >= 0xDC00 && code <= 0xDFFF ? 2 : 1;
      return (
        value: value.substring(0, from - size) + value.substring(to),
        caret: from - size
      );
    }
    final String insert = key == 'space'
        ? ' '
        : key == 'newline'
            ? '\n'
            : key;
    return (
      value: value.substring(0, from) + insert + value.substring(to),
      caret: from + insert.length
    );
  }

  EditableTextState? get _liveTarget {
    final EditableTextState? target = _target;
    if (target != null && target.mounted) return target;
    // The field's element may have been recreated under the same
    // focus node (e.g. a focus ring wrapper): re-detect it.
    final EditableTextState? field = _focusedField();
    if (field != null) _target = field;
    return field;
  }

  void _publish(String value) {
    _lastExternal = value;
    _bound.onChange?.call(value);
    _component.onChange?.call(value);
  }

  String _type(String key) {
    final EditableTextState? field = _liveTarget;
    final String value;
    if (field != null) {
      final TextEditingController controller = field.widget.controller;
      final TextSelection selection = controller.selection;
      final result = _applyKey(
        controller.text,
        key,
        selection.isValid ? selection.start : null,
        selection.isValid ? selection.end : null,
      );
      controller.value = TextEditingValue(
        text: result.value,
        selection: TextSelection.collapsed(offset: result.caret),
      );
      field.widget.onChanged?.call(result.value);
      value = result.value;
      if (_hideDeviceKeyboard) {
        SystemChannels.textInput.invokeMethod<void>('TextInput.hide');
      }
    } else {
      value = _applyKey(_own, key, null, null).value;
      _own = value;
    }
    _publish(value);
    return value;
  }

  void _press(_KeyboardKey item) {
    if (_disabled) return;
    if (item.kind == 'shift') {
      final int now = DateTime.now().millisecondsSinceEpoch;
      final bool doubleTap = now - _lastShiftTapMs < 350;
      _lastShiftTapMs = now;
      setState(() {
        _shift = _shift == 'lock'
            ? 'off'
            : _shift == 'once'
                ? doubleTap
                    ? 'lock'
                    : 'off'
                : 'once';
      });
      return;
    }
    if (item.kind == 'page') {
      setState(() => _page = item.key);
      return;
    }
    if (item.kind == 'hide') {
      _liveTarget?.widget.focusNode.unfocus();
      setState(() => _visible = false);
      _component.onDismiss?.call(_own);
      return;
    }
    final EditableTextState? field = _liveTarget;
    if (item.kind == 'return') {
      final bool multiline = field != null && (field.widget.maxLines ?? 1) != 1;
      if (multiline && _returnLabel == 'return') {
        _type('newline');
        return;
      }
      final String value = field?.widget.controller.text ?? _own;
      if (_returnLabel == 'next' && field != null) {
        FocusScope.of(context).nextFocus();
      }
      _bound.onTap?.call(value);
      _component.onClick?.call(value);
      return;
    }
    final String value = _type(item.kind == 'space' ? 'space' : item.key);
    setState(() {
      if (_shift == 'once' && item.kind == 'char') _shift = 'off';
      final bool onLetters =
          _page == 'letters' || (item.kind == 'space' && _layout != 'number');
      if (_autoCapitalize &&
          _layout == 'text' &&
          _shift != 'lock' &&
          onLetters) {
        final int? caret = field?.widget.controller.selection.start;
        if (_shouldAutoCapitalize(value, caret)) _shift = 'once';
      }
      // iOS returns to letters after a space from the numbers page.
      if (item.kind == 'space' && _page != 'letters' && _layout != 'number') {
        _page = 'letters';
      }
    });
  }

  List<List<_KeyboardKey>> _rows() {
    const List<String> letters = <String>['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    const List<String> numbers = <String>['1234567890', '-/:;()£&@"', ".,?!'"];
    const List<String> symbols = <String>['[]{}#%^*+=', r'_\|~<>€$¥•', ".,?!'"];
    final bool upper = _shift != 'off';
    final List<String> chars = _page == 'numbers'
        ? numbers
        : _page == 'symbols'
            ? symbols
            : letters;
    List<_KeyboardKey> row(String text) => text.runes.map((int rune) {
          final String ch = String.fromCharCode(rune);
          final String value =
              _page == 'letters' && upper ? ch.toUpperCase() : ch;
          return _KeyboardKey(value, value, 'char', 1);
        }).toList();
    final List<_KeyboardKey> third = <_KeyboardKey>[
      if (_page == 'letters')
        _KeyboardKey('shift', _shift == 'lock' ? '⇪' : '⇧', 'shift', 1.4)
      else if (_page == 'numbers')
        const _KeyboardKey('symbols', '#+=', 'page', 1.4)
      else
        const _KeyboardKey('numbers', '123', 'page', 1.4),
      ...row(chars[2]),
      const _KeyboardKey('backspace', '⌫', 'backspace', 1.4),
    ];
    final _KeyboardKey toggle = _page == 'letters'
        ? const _KeyboardKey('numbers', '123', 'page', 1.4)
        : const _KeyboardKey('letters', 'ABC', 'page', 1.4);
    final _KeyboardKey ret = _KeyboardKey('return', _returnLabel, 'return', 2);
    final List<_KeyboardKey> bottom = switch (_layout) {
      'email' => <_KeyboardKey>[
          toggle,
          const _KeyboardKey('space', 'space', 'space', 3.6),
          const _KeyboardKey('@', '@', 'char', 1),
          const _KeyboardKey('.', '.', 'char', 1),
          ret,
        ],
      'url' => <_KeyboardKey>[
          toggle,
          const _KeyboardKey('/', '/', 'char', 1),
          const _KeyboardKey('.', '.', 'char', 1),
          const _KeyboardKey('.com', '.com', 'char', 1.6),
          const _KeyboardKey('space', 'space', 'space', 2),
          ret,
        ],
      _ => <_KeyboardKey>[
          toggle,
          const _KeyboardKey('space', 'space', 'space', 5.6),
          ret,
        ],
    };
    if (_showOnFocus) {
      bottom.add(const _KeyboardKey('hide', '⌄', 'hide', 1.2));
    }
    return <List<_KeyboardKey>>[row(chars[0]), row(chars[1]), third, bottom];
  }

  /// A colour equal to the generic smartDefault means "not set": the
  /// web renderer drops it and its own fallback paints.
  static Color? _setColor(String? value) {
    if (value == null || value.trim().toLowerCase() == '#1d1d1f') {
      return null;
    }
    return smartColor(value);
  }

  static List<BoxShadow>? _keyShadow(String shadow) => switch (shadow) {
        'large' => const <BoxShadow>[
            BoxShadow(
                color: Color(0x33000000), offset: Offset(0, 8), blurRadius: 20)
          ],
        'medium' => const <BoxShadow>[
            BoxShadow(
                color: Color(0x33000000), offset: Offset(0, 3), blurRadius: 9)
          ],
        _ => null,
      };

  @override
  Widget build(BuildContext context) {
    if (!_visible) return const SizedBox.shrink();
    final SmartKeyboard component = _component;
    final double gap = smartNumber(component.gap, 6, maximum: 24);
    final double padding = smartNumber(component.numpadPadding, 6, maximum: 48);
    final double keyHeight =
        smartNumber(component.numpadKeyHeight, 42, minimum: 24, maximum: 160);
    final double keyRadius =
        smartNumber(component.numpadKeyRadius, 6, maximum: 64);
    final Color letterFill =
        _setColor(component.numpadKeyFill) ?? const Color(0xFFFFFFFF);
    final Color letterText =
        smartColor(component.numpadKeyTextColor) ?? const Color(0xFF000000);
    final Color? letterBorder = smartColor(component.numpadKeyBorderColor);
    final double letterSize =
        smartNumber(component.numpadKeyTextSize, 22, minimum: 10, maximum: 64);
    final Color specialFill =
        smartColor(component.customButton1Fill) ?? const Color(0xFFABB0BA);
    final Color specialText =
        _setColor(component.customButton1TextColor) ?? letterText;
    final Color? specialBorder =
        smartColor(component.customButton1BorderColor) ?? letterBorder;
    final Color returnFill =
        smartColor(component.customButton3Fill) ?? const Color(0xFF007AFF);
    final Color returnText =
        smartColor(component.customButton3TextColor) ?? const Color(0xFFFFFFFF);
    final Color? returnBorder = smartColor(component.customButton3BorderColor);
    final Color pressedFill =
        _setColor(component.numpadFocusedFill) ?? const Color(0xFFD1D5DB);
    final Color? pressedText = _setColor(component.numpadFocusedTextColor);
    final List<BoxShadow> keyShadow = _keyShadow(component.numpadKeyShadow) ??
        const <BoxShadow>[
          BoxShadow(color: Color(0x4D000000), offset: Offset(0, 1))
        ];
    final bool hasError = _bound.error != null && _bound.error!.isNotEmpty;

    Widget keyWidget(_KeyboardKey item, int rowIndex, double width) {
      final bool special = item.kind == 'shift' ||
          item.kind == 'backspace' ||
          item.kind == 'page' ||
          item.kind == 'hide';
      final bool isReturn = item.kind == 'return';
      final String pressedId = '${item.key}$rowIndex';
      final bool isPressed = _pressed == pressedId;
      final bool shiftActive = item.kind == 'shift' && _shift != 'off';
      Color fill = isReturn
          ? returnFill
          : special
              ? specialFill
              : letterFill;
      Color text = isReturn
          ? returnText
          : special
              ? specialText
              : letterText;
      if (isPressed || shiftActive) {
        fill = pressedFill;
        text = pressedText ?? text;
      }
      if (shiftActive) {
        fill = const Color(0xFFFFFFFF);
        text = const Color(0xFF000000);
      }
      final Color? border = isReturn
          ? returnBorder
          : special
              ? specialBorder
              : letterBorder;
      final double radius = isReturn
          ? smartNumber(component.customButton3Radius, keyRadius, maximum: 64)
          : special
              ? smartNumber(component.customButton1Radius, keyRadius,
                  maximum: 64)
              : keyRadius;
      final double fontSize = isReturn
          ? smartNumber(component.customButton3TextSize, 16,
              minimum: 10, maximum: 64)
          : special
              ? smartNumber(component.customButton1TextSize, 16,
                  minimum: 10, maximum: 64)
              : letterSize;
      final FontWeight weight = isReturn
          ? component.customButton3Bold
              ? FontWeight.w600
              : FontWeight.w400
          : special
              ? component.customButton1Bold
                  ? FontWeight.w700
                  : FontWeight.w400
              : component.numpadKeyBold
                  ? FontWeight.w700
                  : FontWeight.w400;
      final String semanticsLabel = switch (item.kind) {
        'backspace' => 'Delete',
        'shift' => _shift == 'lock' ? 'Caps lock on' : 'Shift',
        'space' => 'Space',
        'hide' => 'Hide keyboard',
        _ => item.label,
      };
      final bool reducedMotion =
          MediaQuery.maybeDisableAnimationsOf(context) ?? false;
      Widget surface = AnimatedScale(
        scale: isPressed && !_disabled && !reducedMotion ? 0.96 : 1,
        duration: const Duration(milliseconds: 180),
        curve: const Cubic(0.2, 0.8, 0.2, 1),
        child: Container(
          height: keyHeight,
          padding: const EdgeInsets.symmetric(horizontal: 2),
          decoration: SmartDecoration(
            color: fill,
            border: border == null ? null : Border.all(color: border),
            borderRadius: BorderRadius.circular(radius),
            boxShadow: keyShadow,
          ),
          child: Center(
            // The label box is one line high and cuts what sticks out.
            child: ClipRect(child: WebText(
              item.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: smartTextStyle(
                fontSize: (item.kind == 'space' ||
                        item.kind == 'return' ||
                        item.kind == 'page')
                    ? fontSize * 0.95
                    : fontSize,
                color: text,
                fontWeight: weight,
                height: 1,
              ),
            )),
          ),
        ),
      );
      if (_disabled) surface = Opacity(opacity: 0.55, child: surface);
      return SizedBox(
        width: width,
        child: Semantics(
          button: true,
          enabled: !_disabled,
          toggled: item.kind == 'shift' ? _shift != 'off' : null,
          label: semanticsLabel,
          child: MouseRegion(
            cursor: _disabled
                ? SystemMouseCursors.forbidden
                : SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              // Keys never take focus from the field being typed into.
              onTapDown: _disabled
                  ? null
                  : (_) => setState(() => _pressed = pressedId),
              onTapUp: (_) => setState(() => _pressed = ''),
              onTapCancel: () => setState(() => _pressed = ''),
              onTap: _disabled ? null : () => _press(item),
              child: Stack(
                clipBehavior: Clip.none,
                children: <Widget>[
                  surface,
                  if (item.kind == 'char' &&
                      isPressed &&
                      item.label.length == 1)
                    Positioned.fill(
                      child: Align(
                        alignment: Alignment.topCenter,
                        child: Transform.translate(
                          offset: const Offset(0, -56),
                          child: Container(
                            constraints: const BoxConstraints(minWidth: 44),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 6),
                            decoration: SmartDecoration(
                              color: const Color(0xFFFFFFFF),
                              borderRadius: BorderRadius.circular(10),
                              boxShadow: const <BoxShadow>[
                                BoxShadow(
                                    color: Color(0x40000000),
                                    offset: Offset(0, 4),
                                    blurRadius: 14),
                              ],
                            ),
                            child: WebText(
                              item.label,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                color: Color(0xFF000000),
                                fontSize: 28,
                                height: 1.2,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final List<List<_KeyboardKey>> rows = _rows();
    final Color bodyFill =
        _setColor(component.backgroundColor) ?? const Color(0xFFD1D4D9);
    final Color? bodyBorder =
        hasError ? const Color(0xFFDC2626) : smartColor(component.borderColor);
    // Keys are inside the field's tap region (web pointerdown
    // preventDefault): tapping a key never unfocuses the field.
    return TextFieldTapRegion(
      child: Semantics(
        container: true,
        label: 'On-screen keyboard',
        child: Container(
          padding: EdgeInsets.all(padding),
          decoration: SmartDecoration(
            color: bodyFill,
            border: bodyBorder == null ? null : Border.all(color: bodyBorder),
            borderRadius: BorderRadius.circular(
                smartNumber(component.radius, 12, maximum: 64)),
            boxShadow: _keyShadow(component.shadow),
          ),
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              final bool bounded = constraints.hasBoundedHeight;
              return Column(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: bounded ? MainAxisSize.max : MainAxisSize.min,
                children: <Widget>[
                  for (int rowIndex = 0;
                      rowIndex < rows.length;
                      rowIndex++) ...<Widget>[
                    if (rowIndex > 0) SizedBox(height: gap),
                    if (bounded)
                      Expanded(
                          child: _rowWidget(rows, rowIndex, gap, keyWidget))
                    else
                      SizedBox(
                          height: keyHeight,
                          child: _rowWidget(rows, rowIndex, gap, keyWidget)),
                  ],
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  /// CSS flex row: every key keeps its own 2px side padding and shares the
  /// room that is left by its weight.
  Widget _rowWidget(
    List<List<_KeyboardKey>> rows,
    int rowIndex,
    double gap,
    Widget Function(_KeyboardKey, int, double) keyWidget,
  ) {
    final List<_KeyboardKey> keys = rows[rowIndex];
    final bool indented = rowIndex == 1 && _page == 'letters';
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final double weights = keys.fold<double>(indented ? 1 : 0,
            (double sum, _KeyboardKey key) => sum + key.width);
        final int gaps = keys.length - 1 + (indented ? 2 : 0);
        final double share = (constraints.maxWidth -
                gaps * gap -
                keys.length * 4) /
            weights;
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            if (indented) SizedBox(width: share * 0.5 + gap),
            for (int index = 0; index < keys.length; index++) ...<Widget>[
              if (index > 0) SizedBox(width: gap),
              keyWidget(keys[index], rowIndex, 4 + share * keys[index].width),
            ],
          ],
        );
      },
    );
  }
}
