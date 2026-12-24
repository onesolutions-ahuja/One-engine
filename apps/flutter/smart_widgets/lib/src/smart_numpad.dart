// Hand-written rendering for Smart Numpad (`smart_numpad`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_numpad/SmartNumpad.jsx + numpadValue.mjs +
// numpadKeyboard.mjs). The generator never overwrites this file;
// generated properties live in smart_numpad.props.g.dart.
//
// Web truth copied here:
// - Header input (height 60, radius 8, right-aligned 26px, prefix /
//   suffix, placeholder "Enter number" / "DD/MM/YYYY"), a 3-column
//   key grid and a row of three custom buttons (labels default
//   Custom 1 / Custom 2 / Submit). Body padding 10, gap 8, keys
//   52 high, radius 9, fill #f1f5f9, border #cbd5e1. A colour equal
//   to the generic smartDefault (#1d1d1f) means "not set", so the
//   renderer fallback paints (key fill, focused fill/border/text).
// - Modes: integer (7-8-9 top, C), decimal (. instead of C, hold ⌫
//   600ms to clear), PIN (1-2-3 top, masked), date (DD/MM/YYYY
//   slashes added). Values are strings; normalize/apply-key rules,
//   max digits (12) and decimal places (2) copy numpadValue.mjs.
// - Every edit publishes Change; C also fires Clear, ⌫ Backspace,
//   Enter (header or physical) fires Click, custom buttons fire
//   their own event with the value. Binding onChange receives each
//   new value, onTap the Enter/custom value. An external binding
//   value that is not our own echo replaces the header.
// - Focused/pressed key takes the focused style (#dbeafe fill,
//   #2563eb border, #1d4ed8 text). Round (oval) keys are circles
//   with plain-text C / . / ⌫ (delete icon). Disabled/readonly
//   keys and header are inert at 60% opacity.
// - Physical keyboard: only the numpad last tapped (selected, its
//   header border turns #2563eb) takes keys; with none tapped, the
//   first "keyboard always" numpad does. Typing in another field
//   keeps its keys; digits, . or ,, Backspace, Delete/Escape
//   (clear) and Enter map like numpadKeyboard.mjs.

import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_numpad.props.g.dart';

/// Smart Numpad (`smart_numpad`), matching the web runtime in look
/// and behaviour. Constructor properties and defaults are generated
/// in smart_numpad.props.g.dart; see README.md for the full API.
class SmartNumpad extends SmartNumpadProps {
  const SmartNumpad({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.numpadKeyFillGradient,
    super.backgroundColor,
    super.borderColor,
    super.customButton1Alignment,
    super.customButton1Bold,
    super.customButton1BorderColor,
    super.customButton1Fill,
    super.customButton1Height,
    super.customButton1Label,
    super.customButton1Radius,
    super.customButton1Shadow,
    super.customButton1Shape,
    super.customButton1TextColor,
    super.customButton1TextSize,
    super.customButton1Visible,
    super.customButton1Width,
    super.customButton2Alignment,
    super.customButton2Bold,
    super.customButton2BorderColor,
    super.customButton2Fill,
    super.customButton2Height,
    super.customButton2Label,
    super.customButton2Radius,
    super.customButton2Shadow,
    super.customButton2Shape,
    super.customButton2TextColor,
    super.customButton2TextSize,
    super.customButton2Visible,
    super.customButton2Width,
    super.customButton3Alignment,
    super.customButton3Bold,
    super.customButton3BorderColor,
    super.customButton3Fill,
    super.customButton3Height,
    super.customButton3Label,
    super.customButton3Radius,
    super.customButton3Shadow,
    super.customButton3Shape,
    super.customButton3TextColor,
    super.customButton3TextSize,
    super.customButton3Visible,
    super.customButton3Width,
    super.defaultValue,
    super.gap,
    super.headerAlignment,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerBoxHeight,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.numpadDecimalPlaces,
    super.numpadFocusedBold,
    super.numpadFocusedBorderColor,
    super.numpadFocusedFill,
    super.numpadFocusedRadius,
    super.numpadFocusedShadow,
    super.numpadFocusedTextColor,
    super.numpadFocusedTextSize,
    super.numpadHeaderRadius,
    super.numpadHeaderShadow,
    super.numpadHeaderWidth,
    super.numpadInputMode,
    super.numpadKeyAlignment,
    super.numpadKeyBold,
    super.numpadKeyBorderColor,
    super.numpadKeyFill,
    super.numpadKeyHeight,
    super.numpadKeyRadius,
    super.numpadKeyShadow,
    super.numpadKeyShape,
    super.numpadKeyTextColor,
    super.numpadKeyTextSize,
    super.numpadKeyWidth,
    super.numpadKeyboardAlways,
    super.numpadMask,
    super.numpadMaxDigits,
    super.numpadPadding,
    super.numpadPlaceholder,
    super.numpadPrefix,
    super.numpadSuffix,
    super.objectApiName,
    super.objectApiName2,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.textSource,
    super.visualStyle,
    super.width,
    super.onClick,
    super.onChange,
    super.onClear,
    super.onBackspace,
    super.onCustomButton1,
    super.onCustomButton2,
    super.onCustomButton3,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartNumpadSurface(this, bound)),
    );
  }
}

// Physical-keyboard selection, shared by every numpad on the page
// (web numpadKeyboard.mjs): the last tapped numpad takes keys; with
// none tapped, the first live "keyboard always" numpad does.
int _numpadSerial = 0;
String? _selectedNumpadId;
final Set<void Function()> _selectionListeners = <void Function()>{};
final Map<String, bool Function()> _alwaysNumpads = <String, bool Function()>{};

void _selectNumpad(String? id) {
  if (_selectedNumpadId == id) return;
  _selectedNumpadId = id;
  for (final void Function() listener
      in List<void Function()>.of(_selectionListeners)) {
    listener();
  }
}

bool _numpadTakesKeys(String id) {
  if (_selectedNumpadId != null) return _selectedNumpadId == id;
  for (final MapEntry<String, bool Function()> entry
      in _alwaysNumpads.entries) {
    if (entry.value()) return entry.key == id;
  }
  return false;
}

class _SmartNumpadSurface extends StatefulWidget {
  const _SmartNumpadSurface(this.component, this.bound);

  final SmartNumpad component;
  final SmartBinding bound;

  @override
  State<_SmartNumpadSurface> createState() => _SmartNumpadSurfaceState();
}

class _SmartNumpadSurfaceState extends State<_SmartNumpadSurface> {
  final String _numpadId = 'numpad-${++_numpadSerial}';
  final FocusNode _headerFocus = FocusNode();
  final Map<String, FocusNode> _keyFocusNodes = <String, FocusNode>{};
  late final TextEditingController _controller =
      TextEditingController(text: _initialValue());
  String _value = '';
  String _focusedKey = '';
  bool _isSelected = false;
  Timer? _holdTimer;
  bool _heldClear = false;
  String? _lastExternal;

  SmartNumpad get _component => widget.component;
  SmartBinding get _bound => widget.bound;
  bool get _disabled =>
      _bound.disabled == true ||
      _bound.readonly == true ||
      _bound.working == true;

  String get _mode => const <String>['integer', 'decimal', 'pin', 'date']
          .contains(_component.numpadInputMode)
      ? _component.numpadInputMode
      : 'integer';
  int get _maxDigits =>
      smartNumber(_component.numpadMaxDigits, 12, minimum: 1, maximum: 64)
          .floor();
  int get _decimals =>
      smartNumber(_component.numpadDecimalPlaces, 2, maximum: 12).floor();
  bool get _isPin => _mode == 'pin' || _component.numpadMask;

  String _initialValue() {
    final String? external =
        widget.bound.displayText ?? widget.bound.value?.toString();
    final String source = external ??
        (_component.textSource.isNotEmpty
            ? _component.textSource
            : _component.defaultValue);
    _value = _normalize(source);
    _lastExternal = external;
    return _value;
  }

  // numpadValue.mjs, copied.
  String _dateText(String raw) {
    final RegExpMatch? iso =
        RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(raw);
    final String digits = iso != null
        ? '${iso.group(3)}${iso.group(2)}${iso.group(1)}'
        : raw.replaceAll(RegExp(r'\D'), '').padRight(8).substring(0, 8).trim();
    final String clean = digits.replaceAll(RegExp(r'\s'), '');
    return clean.substring(0, clean.length < 2 ? clean.length : 2) +
        (clean.length > 2
            ? '/${clean.substring(2, clean.length < 4 ? clean.length : 4)}'
            : '') +
        (clean.length > 4 ? '/${clean.substring(4)}' : '');
  }

  String _normalize(String raw) {
    if (_mode == 'date') return _dateText(raw);
    String input = raw.replaceAll(RegExp(r'[^0-9.]'), '');
    if (_mode != 'decimal') {
      input = input.replaceAll('.', '');
      return input.length > _maxDigits ? input.substring(0, _maxDigits) : input;
    }
    final int dot = input.indexOf('.');
    if (dot >= 0) {
      input = input.substring(0, dot + 1) +
          input.substring(dot + 1).replaceAll('.', '');
    }
    final List<String> parts = input.split('.');
    final String whole = parts[0].length > _maxDigits
        ? parts[0].substring(0, _maxDigits)
        : parts[0];
    if (parts.length < 2) return whole;
    final int remaining = _maxDigits - whole.length;
    final int fractionLength =
        _decimals < remaining ? _decimals : (remaining < 0 ? 0 : remaining);
    final String fraction = parts[1].length > fractionLength
        ? parts[1].substring(0, fractionLength)
        : parts[1];
    return _decimals > 0 ? '$whole.$fraction' : whole;
  }

  String _applyKey(String current, String key) {
    if (key == 'C') return '';
    if (_mode == 'date') {
      final String digits = current.replaceAll(RegExp(r'\D'), '');
      if (key == 'backspace') {
        return _dateText(
            digits.isEmpty ? '' : digits.substring(0, digits.length - 1));
      }
      return RegExp(r'^[0-9]$').hasMatch(key)
          ? _dateText(digits + key)
          : current;
    }
    if (key == 'backspace') {
      return current.isEmpty
          ? current
          : current.substring(0, current.length - 1);
    }
    if (key == '.' && _mode != 'decimal') return current;
    if (!RegExp(r'^[0-9.]$').hasMatch(key)) return current;
    if (key == '.' && current.contains('.')) return current;
    return _normalize(current + key);
  }

  @override
  void initState() {
    super.initState();
    _selectionListeners.add(_selectionChanged);
    HardwareKeyboard.instance.addHandler(_onPhysicalKey);
    GestureBinding.instance.pointerRouter.addGlobalRoute(_onGlobalPointer);
    _syncAlwaysRegistration();
  }

  void _syncAlwaysRegistration() {
    if (_component.numpadKeyboardAlways) {
      _alwaysNumpads[_numpadId] = () => mounted;
    } else {
      _alwaysNumpads.remove(_numpadId);
    }
  }

  void _selectionChanged() {
    final bool selected = _selectedNumpadId == _numpadId;
    if (mounted && selected != _isSelected) {
      setState(() => _isSelected = selected);
    }
  }

  void _onGlobalPointer(PointerEvent event) {
    if (event is! PointerDownEvent) return;
    final RenderObject? renderObject = context.findRenderObject();
    if (renderObject is RenderBox && renderObject.hasSize) {
      final Offset local = renderObject.globalToLocal(event.position);
      final bool inside = local.dx >= 0 &&
          local.dy >= 0 &&
          local.dx <= renderObject.size.width &&
          local.dy <= renderObject.size.height;
      if (inside) {
        _selectNumpad(_numpadId);
        return;
      }
    }
    if (_selectedNumpadId == _numpadId) _selectNumpad(null);
  }

  @override
  void didUpdateWidget(_SmartNumpadSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncAlwaysRegistration();
    final String? external =
        widget.bound.displayText ?? widget.bound.value?.toString();
    if (external != _lastExternal) {
      _lastExternal = external;
      // A value an action gives always replaces; our own echo (the
      // host writing back what we published) never fights typing.
      if (external != null && _normalize(external) != _value) {
        _value = _normalize(external);
        _controller.value = TextEditingValue(
          text: _value,
          selection: TextSelection.collapsed(offset: _value.length),
        );
      }
    }
  }

  @override
  void dispose() {
    _holdTimer?.cancel();
    _selectionListeners.remove(_selectionChanged);
    HardwareKeyboard.instance.removeHandler(_onPhysicalKey);
    GestureBinding.instance.pointerRouter.removeGlobalRoute(_onGlobalPointer);
    _alwaysNumpads.remove(_numpadId);
    if (_selectedNumpadId == _numpadId) _selectedNumpadId = null;
    for (final FocusNode node in _keyFocusNodes.values) {
      node.dispose();
    }
    _controller.dispose();
    _headerFocus.dispose();
    super.dispose();
  }

  void _update(String next, {String? event}) {
    if (_disabled) return;
    _value = next;
    _lastExternal = next;
    if (_controller.text != next) {
      _controller.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(offset: next.length),
      );
    }
    setState(() {});
    _bound.onChange?.call(next);
    _component.onChange?.call(next);
    if (event == 'clear') _component.onClear?.call(next);
    if (event == 'backspace') _component.onBackspace?.call(next);
  }

  void _press(String key) {
    if (_disabled) return;
    _update(_applyKey(_value, key),
        event: key == 'C'
            ? 'clear'
            : key == 'backspace'
                ? 'backspace'
                : null);
  }

  void _submit() {
    if (_disabled) return;
    _bound.onTap?.call(_value);
    _component.onClick?.call(_value);
  }

  bool _onPhysicalKey(KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) return false;
    if (!_numpadTakesKeys(_numpadId) || _disabled) return false;
    final HardwareKeyboard keyboard = HardwareKeyboard.instance;
    if (keyboard.isControlPressed ||
        keyboard.isMetaPressed ||
        keyboard.isAltPressed) {
      return false;
    }
    // Its own header types natively; another text field keeps its keys.
    final BuildContext? focusContext =
        FocusManager.instance.primaryFocus?.context;
    final EditableTextState? field =
        focusContext?.findAncestorStateOfType<EditableTextState>();
    if (field != null) {
      // Enter in its own header submits (web onKeyDown Enter).
      if (field.widget.controller == _controller &&
          (event.logicalKey == LogicalKeyboardKey.enter ||
              event.logicalKey == LogicalKeyboardKey.numpadEnter)) {
        _submit();
        return true;
      }
      return false;
    }
    final LogicalKeyboardKey key = event.logicalKey;
    final String? character = event.character;
    String? action;
    if (character != null && RegExp(r'^[0-9]$').hasMatch(character)) {
      action = character;
    } else if ((character == '.' || character == ',') && _mode == 'decimal') {
      action = '.';
    } else if (key == LogicalKeyboardKey.backspace) {
      action = 'backspace';
    } else if (key == LogicalKeyboardKey.delete ||
        key == LogicalKeyboardKey.escape) {
      action = 'C';
    } else if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.numpadEnter) {
      action = 'enter';
    }
    if (action == null) return false;
    if (action == 'enter') {
      _submit();
    } else {
      _press(action);
    }
    return true;
  }

  static Color? _setColor(String? value) {
    if (value == null || value.trim().toLowerCase() == '#1d1d1f') {
      return null;
    }
    return smartColor(value);
  }

  static List<BoxShadow>? _shadow(String shadow) => switch (shadow) {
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

  FocusNode _focusNodeFor(String key) => _keyFocusNodes.putIfAbsent(key, () {
        final FocusNode node = FocusNode();
        node.addListener(() {
          if (!mounted) return;
          setState(() {
            if (node.hasFocus) {
              _focusedKey = key;
            } else if (_focusedKey == key) {
              _focusedKey = '';
            }
          });
        });
        return node;
      });

  @override
  Widget build(BuildContext context) {
    final SmartNumpad component = _component;
    final double gap = smartNumber(component.gap, 8, maximum: 48);
    final double padding =
        smartNumber(component.numpadPadding, 10, maximum: 80);
    final double keyHeight =
        smartNumber(component.numpadKeyHeight, 52, minimum: 28, maximum: 200);
    final double keyRadius =
        smartNumber(component.numpadKeyRadius, 9, maximum: 128);
    final Color keyFill =
        _setColor(component.numpadKeyFill) ?? const Color(0xFFF1F5F9);
    final Color keyText =
        smartColor(component.numpadKeyTextColor) ?? const Color(0xFF0F172A);
    final Color keyBorder =
        smartColor(component.numpadKeyBorderColor) ?? const Color(0xFFCBD5E1);
    final double keyTextSize =
        smartNumber(component.numpadKeyTextSize, 20, minimum: 10, maximum: 96);
    final bool round = component.numpadKeyShape == 'shape:oval' &&
        !smartNumberIsTyped(component.numpadKeyWidth);
    final Alignment keyAlignment = switch (component.numpadKeyAlignment) {
      'left' => Alignment.centerLeft,
      'right' => Alignment.centerRight,
      _ => Alignment.center,
    };

    Widget keyButton({
      required String key,
      required Widget label,
      required String semanticsLabel,
      required VoidCallback onTap,
      Color? fill,
      Color? border,
      Color? textColor,
      double? fontSize,
      FontWeight? fontWeight,
      double? height,
      SmartNumber? width,
      String shapeId = 'none',
      double? radius,
      String shadow = 'none',
      Alignment alignment = Alignment.center,
      bool plainText = false,
    }) {
      final bool focused = _focusedKey == key;
      final Color effectiveFill = focused
          ? _setColor(component.numpadFocusedFill) ?? const Color(0xFFDBEAFE)
          : plainText
              ? const Color(0x00000000)
              : fill ?? keyFill;
      final Color effectiveBorder = focused
          ? _setColor(component.numpadFocusedBorderColor) ??
              const Color(0xFF2563EB)
          : plainText
              ? const Color(0x00000000)
              : border ?? keyBorder;
      final Color effectiveText = focused
          ? _setColor(component.numpadFocusedTextColor) ??
              const Color(0xFF1D4ED8)
          : textColor ?? keyText;
      final double effectiveRadius = focused
          ? smartNumber(component.numpadFocusedRadius, 9, maximum: 128)
          : radius ?? keyRadius;
      final double effectiveFontSize = focused
          ? smartNumber(component.numpadFocusedTextSize, 20,
              minimum: 10, maximum: 96)
          : fontSize ?? keyTextSize;
      final FontWeight effectiveWeight = focused
          ? component.numpadFocusedBold
              ? FontWeight.w700
              : FontWeight.w400
          : fontWeight ??
              (component.numpadKeyBold ? FontWeight.w700 : FontWeight.w400);
      // numpadKeyFillGradient companion replaces the flat key fill
      // (focused/plain/custom fills keep their own colour).
      final keyGradient = !focused && !plainText && fill == null
          ? smartFillWithCompanion(
                  component.numpadKeyFill, component.numpadKeyFillGradient)
              .gradient
          : null;
      Widget surface = Container(
        height: height ?? keyHeight,
        decoration: SmartDecoration(
          color: keyGradient == null ? effectiveFill : null,
          gradient: keyGradient,
          border: Border.all(color: effectiveBorder),
          borderRadius: shapeId == 'shape:oval'
              ? BorderRadius.circular(999)
              : smartShapeRadius(shapeId, effectiveRadius),
          boxShadow: plainText && !focused
              ? null
              : _shadow(focused
                  ? component.numpadFocusedShadow
                  : key.startsWith('key-')
                      ? component.numpadKeyShadow
                      : shadow),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Align(
          alignment: alignment,
          child: DefaultTextStyle.merge(
            style: smartTextStyle(
              fontSize: effectiveFontSize,
              color: effectiveText,
              fontWeight: effectiveWeight,
              height: 1.5,
            ),
            child: label,
          ),
        ),
      );
      surface = SmartShapeMask(shapeId: shapeId, child: surface);
      if (_disabled) surface = Opacity(opacity: 0.6, child: surface);
      // Width: typed number = px centred in the cell, "n%" = share
      // of the cell, anything else fills (web width rules).
      Widget sized = surface;
      if (round && key.startsWith('key-')) {
        sized = Center(
            child:
                SizedBox(width: keyHeight, height: keyHeight, child: surface));
      } else if (width is String && width.trim().endsWith('%')) {
        final double percent =
            double.tryParse(width.trim().replaceAll('%', '')) ?? 100;
        sized = FractionallySizedBox(
          widthFactor: (percent / 100).clamp(0.05, 1),
          child: surface,
        );
      } else if (smartNumberIsTyped(width)) {
        sized = Center(
          child: SizedBox(
            width: smartNumber(width, 100, minimum: 20, maximum: 400),
            child: surface,
          ),
        );
      }
      return Semantics(
        button: true,
        enabled: !_disabled,
        label: semanticsLabel,
        child: Focus(
          focusNode: _focusNodeFor(key),
          canRequestFocus: !_disabled,
          onKeyEvent: (FocusNode node, KeyEvent event) {
            if (event is KeyDownEvent &&
                (event.logicalKey == LogicalKeyboardKey.enter ||
                    event.logicalKey == LogicalKeyboardKey.space)) {
              onTap();
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          child: MouseRegion(
            cursor: _disabled
                ? SystemMouseCursors.forbidden
                : SystemMouseCursors.click,
            onExit: (_) {
              _holdTimer?.cancel();
              if (_focusedKey == key && !_focusNodeFor(key).hasFocus) {
                setState(() => _focusedKey = '');
              }
            },
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTapDown: _disabled
                  ? null
                  : (_) {
                      // Web keys are buttons: tapping one focuses it,
                      // so physical keys then reach this numpad.
                      _focusNodeFor(key).requestFocus();
                      setState(() => _focusedKey = key);
                      if (key == 'key-backspace') {
                        _holdTimer?.cancel();
                        _holdTimer =
                            Timer(const Duration(milliseconds: 600), () {
                          _heldClear = true;
                          _press('C');
                        });
                      }
                    },
              onTapUp: (_) => _holdTimer?.cancel(),
              onTapCancel: () => _holdTimer?.cancel(),
              onTap: _disabled ? null : onTap,
              child: sized,
            ),
          ),
        ),
      );
    }

    final List<String> labels = _mode == 'decimal'
        ? const <String>[
            '7',
            '8',
            '9',
            '4',
            '5',
            '6',
            '1',
            '2',
            '3',
            '.',
            '0',
            'backspace'
          ]
        : _mode == 'pin'
            ? const <String>[
                '1',
                '2',
                '3',
                '4',
                '5',
                '6',
                '7',
                '8',
                '9',
                'C',
                '0',
                'backspace'
              ]
            : const <String>[
                '7',
                '8',
                '9',
                '4',
                '5',
                '6',
                '1',
                '2',
                '3',
                'C',
                '0',
                'backspace'
              ];

    Widget gridRow(List<Widget> cells) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          for (int index = 0; index < cells.length; index++) ...<Widget>[
            if (index > 0) SizedBox(width: gap),
            Expanded(child: cells[index]),
          ],
        ],
      );
    }

    final List<Widget> keyCells = labels.map((String key) {
      final bool digit = RegExp(r'^[0-9]$').hasMatch(key);
      return keyButton(
        key: 'key-$key',
        label: key == 'backspace'
            ? round
                ? SizedBox(
                    width: 26,
                    height: 26,
                    child: SmartIconGlyph(
                      iconId: 'delete',
                      color: _focusedKey == 'key-backspace'
                          ? _setColor(component.numpadFocusedTextColor) ??
                              const Color(0xFF1D4ED8)
                          : keyText,
                    ),
                  )
                : const WebText('⌫')
            : WebText(key),
        semanticsLabel: key == 'backspace'
            ? 'Backspace (hold to clear)'
            : key == 'C'
                ? 'Clear'
                : key == '.'
                    ? 'Decimal point'
                    : key,
        alignment: keyAlignment,
        plainText: round && !digit,
        shapeId: component.numpadKeyShape,
        width: component.numpadKeyWidth,
        onTap: () {
          if (_heldClear) {
            _heldClear = false;
            return;
          }
          _press(key);
        },
      );
    }).toList();

    final List<
        ({
          String label,
          String alignment,
          bool bold,
          String? border,
          String? fill,
          SmartNumber height,
          SmartNumber radius,
          String shadow,
          String shape,
          String? textColor,
          SmartNumber textSize,
          SmartNumber width,
          bool visible,
          SmartEventCallback? callback
        })> customs = <({
      String label,
      String alignment,
      bool bold,
      String? border,
      String? fill,
      SmartNumber height,
      SmartNumber radius,
      String shadow,
      String shape,
      String? textColor,
      SmartNumber textSize,
      SmartNumber width,
      bool visible,
      SmartEventCallback? callback
    })>[
      (
        label: component.customButton1Label.isEmpty
            ? 'Custom 1'
            : component.customButton1Label,
        alignment: component.customButton1Alignment,
        bold: component.customButton1Bold,
        border: component.customButton1BorderColor,
        fill: component.customButton1Fill,
        height: component.customButton1Height,
        radius: component.customButton1Radius,
        shadow: component.customButton1Shadow,
        shape: component.customButton1Shape,
        textColor: component.customButton1TextColor,
        textSize: component.customButton1TextSize,
        width: component.customButton1Width,
        // Web: shown unless customButton1Visible === false.
        visible: component.customButton1Visible,
        callback: component.onCustomButton1,
      ),
      (
        label: component.customButton2Label.isEmpty
            ? 'Custom 2'
            : component.customButton2Label,
        alignment: component.customButton2Alignment,
        bold: component.customButton2Bold,
        border: component.customButton2BorderColor,
        fill: component.customButton2Fill,
        height: component.customButton2Height,
        radius: component.customButton2Radius,
        shadow: component.customButton2Shadow,
        shape: component.customButton2Shape,
        textColor: component.customButton2TextColor,
        textSize: component.customButton2TextSize,
        width: component.customButton2Width,
        // Web: shown unless customButton2Visible === false.
        visible: component.customButton2Visible,
        callback: component.onCustomButton2,
      ),
      (
        label: component.customButton3Label.isEmpty
            ? 'Submit'
            : component.customButton3Label,
        alignment: component.customButton3Alignment,
        bold: component.customButton3Bold,
        border: component.customButton3BorderColor,
        fill: component.customButton3Fill,
        height: component.customButton3Height,
        radius: component.customButton3Radius,
        shadow: component.customButton3Shadow,
        shape: component.customButton3Shape,
        textColor: component.customButton3TextColor,
        textSize: component.customButton3TextSize,
        width: component.customButton3Width,
        // Web: shown unless customButton3Visible === false.
        visible: component.customButton3Visible,
        callback: component.onCustomButton3,
      ),
    ];

    final String placeholder = component.numpadPlaceholder.isNotEmpty
        ? component.numpadPlaceholder
        : _mode == 'date'
            ? 'DD/MM/YYYY'
            : 'Enter number';
    final TextAlign headerAlign = switch (component.headerAlignment) {
      'left' => TextAlign.left,
      'center' => TextAlign.center,
      _ => TextAlign.right,
    };
    final double headerFontSize =
        smartNumber(component.headerTextSize, 26, minimum: 10, maximum: 96);
    final bool hasError = _bound.error != null && _bound.error!.isNotEmpty;
    final Color headerBorder = hasError
        ? const Color(0xFFDC2626)
        : _isSelected
            ? const Color(0xFF2563EB)
            : smartColor(component.headerBorderColor) ??
                const Color(0xFFCBD5E1);
    final fill = smartFill(component.headerBodyColor);

    Widget header = Container(
      height:
          smartNumber(component.headerBoxHeight, 60, minimum: 30, maximum: 300),
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(color: headerBorder),
        borderRadius: BorderRadius.circular(
            smartNumber(component.numpadHeaderRadius, 8, maximum: 128)),
        boxShadow: _shadow(component.numpadHeaderShadow),
      ),
      child: Stack(
        children: <Widget>[
          if (component.numpadPrefix.isNotEmpty && !_isPin)
            Positioned(
              left: 14,
              top: 0,
              bottom: 0,
              child: Center(
                child: WebText(
                  component.numpadPrefix,
                  style: smartTextStyle(
                      height: 1.5,
                      fontSize: 13.6,
                      color: smartPageHint),
                ),
              ),
            ),
          Padding(
            padding: EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 8,
            ).copyWith(
              left: component.numpadPrefix.isNotEmpty && !_isPin ? 42 : 12,
              right: component.numpadSuffix.isNotEmpty && !_isPin ? 42 : 12,
            ),
            child: Stack(
              fit: StackFit.expand,
              children: <Widget>[
                if (_controller.text.isEmpty)
                  Align(
                    alignment: switch (headerAlign) {
                      TextAlign.left => Alignment.centerLeft,
                      TextAlign.center => Alignment.center,
                      _ => Alignment.centerRight,
                    },
                    child: WebText(
                      placeholder,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      textAlign: headerAlign,
                      style: smartTextStyle(
                          fontSize: headerFontSize,
                          height: 1.5,
                          fontWeight: component.headerBold
                              ? FontWeight.w700
                              : FontWeight.w400,
                          color: smartPageHint),
                    ),
                  ),
                Semantics(
                  textField: true,
                  enabled: !_disabled,
                  label: _isPin ? 'PIN input' : 'Numpad input',
                  child: Center(
                    child: smartInputLine(
                      context,
                      smartTextStyle(
                          fontSize: headerFontSize,
                          color: const Color(0xFF0F172A),
                          height: 1.5),
                      EditableText(
                    controller: _controller,
                    focusNode: _headerFocus,
                    readOnly: _disabled,
                    obscureText: _isPin,
                    style: smartInputStyle(context, smartTextStyle(
                      fontSize: headerFontSize,
                      height: 1.5,
                      color: smartColor(component.headerTextColor) ??
                          const Color(0xFF0F172A),
                      fontWeight: component.headerBold
                          ? FontWeight.w700
                          : FontWeight.w400,
                    )),
                    cursorColor: const Color(0xFF2563EB),
                    backgroundCursorColor: const Color(0x00000000),
                    textAlign: headerAlign,
                    maxLines: 1,
                    keyboardType: _mode == 'decimal'
                        ? const TextInputType.numberWithOptions(decimal: true)
                        : TextInputType.number,
                    textInputAction: TextInputAction.done,
                    onChanged: _disabled
                        ? null
                        : (String value) => _update(_normalize(value)),
                    onSubmitted: (_) => _submit(),
                  ),
                      align: headerAlign,
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (component.numpadSuffix.isNotEmpty && !_isPin)
            Positioned(
              right: 14,
              top: 0,
              bottom: 0,
              child: Center(
                child: WebText(
                  component.numpadSuffix,
                  style: smartTextStyle(
                      height: 1.5,
                      fontSize: 13.6,
                      color: smartPageHint),
                ),
              ),
            ),
        ],
      ),
    );
    if (smartNumberIsTyped(component.numpadHeaderWidth)) {
      final double percent = smartNumber(component.numpadHeaderWidth, 100,
          minimum: 50, maximum: 100);
      header = FractionallySizedBox(
        widthFactor: percent / 100,
        alignment: Alignment.centerLeft,
        child: header,
      );
    }

    final fillBody = smartFill(component.backgroundColor);
    final Color? bodyBorder = smartColor(component.borderColor);
    return Semantics(
      container: true,
      label: 'Numeric keypad',
      child: Container(
        decoration: SmartDecoration(
          color: fillBody.color,
          gradient: fillBody.gradient,
          border: bodyBorder == null ? null : Border.all(color: bodyBorder),
          borderRadius: BorderRadius.circular(
              smartNumber(component.radius, 12, maximum: 128)),
          boxShadow: _shadow(component.shadow),
        ),
        child: SmartScrollArea(
          builder: (BuildContext context, ScrollController controller) =>
              SingleChildScrollView(
          controller: controller,
          // The room round the keys scrolls with them.
          padding: EdgeInsets.all(padding),
          child: SmartLayerOrigin(child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              header,
              SizedBox(height: gap),
              for (int row = 0; row < 4; row++) ...<Widget>[
                if (row > 0) SizedBox(height: gap),
                gridRow(keyCells.sublist(row * 3, row * 3 + 3)),
              ],
              SizedBox(height: gap),
              gridRow(<Widget>[
                for (int index = 0; index < 3; index++)
                  if (customs[index].visible)
                    keyButton(
                      key: 'customButton${index + 1}',
                      label: WebText(customs[index].label,
                          maxLines: 1, overflow: TextOverflow.ellipsis),
                      semanticsLabel: customs[index].label,
                      fill: smartColor(customs[index].fill) ?? keyFill,
                      border: smartColor(customs[index].border) ?? keyBorder,
                      textColor:
                          smartColor(customs[index].textColor) ?? keyText,
                      fontSize: smartNumber(customs[index].textSize, 16,
                          minimum: 10, maximum: 96),
                      fontWeight: customs[index].bold
                          ? FontWeight.w700
                          : FontWeight.w400,
                      height: smartNumber(customs[index].height, 52,
                          minimum: 28, maximum: 200),
                      width: customs[index].width,
                      shapeId: customs[index].shape,
                      radius:
                          smartNumber(customs[index].radius, 9, maximum: 128),
                      shadow: customs[index].shadow,
                      alignment: switch (customs[index].alignment) {
                        'left' => Alignment.centerLeft,
                        'right' => Alignment.centerRight,
                        _ => Alignment.center,
                      },
                      onTap: () {
                        _bound.onTap?.call(_value);
                        customs[index].callback?.call(_value);
                      },
                    ),
              ]),
            ],
          )),
        ),
        ),
      ),
    );
  }
}
