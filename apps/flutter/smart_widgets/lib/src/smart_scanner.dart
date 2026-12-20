// Hand-written rendering for Smart Scanner (`smart_scanner`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_scanner + smart/shared). The generator never overwrites this
// file; generated properties live in smart_scanner.props.g.dart.

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_scanner.props.g.dart';

/// Smart Scanner (`smart_scanner`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_scanner.props.g.dart; see README.md for the full API.
class SmartScanner extends SmartScannerProps {
  const SmartScanner({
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
    super.labelColor,
    super.pageIcon,
    super.radius,
    super.scannerAutoStart,
    super.scannerContinuous,
    super.shadow,
    super.width,
    super.onScan,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartScannerSurface(scanner: this, bound: bound)),
    );
  }
}

/// GAP (flagged, not faked): Flutter SDK has no camera barcode reader and
/// smart_widgets takes no third-party dependency, so the camera half of
/// the web scanner cannot run here. The widget renders the web runtime's
/// exact no-camera fallback ("This browser has no camera access. A USB
/// or Bluetooth scanner still works.") and the hardware-scanner half for
/// real: fast keys ending in Enter (scannerCore.mjs keyWedge: <50ms per
/// key, min length 3, repeatGuard 1500ms) fire onScan. Proposed dep to
/// close the gap: `mobile_scanner` (camera + ML Kit / Vision barcode
/// reading, formats qr_code/ean_13/ean_8/upc_a/upc_e/code_128/code_39/
/// code_93/itf/codabar/data_matrix as scannerCore FORMATS), wired behind
/// scannerAutoStart/scannerContinuous with the web frame/bar overlay.
class _SmartScannerSurface extends StatefulWidget {
  const _SmartScannerSurface({required this.scanner, required this.bound});

  final SmartScanner scanner;
  final SmartBinding bound;

  @override
  State<_SmartScannerSurface> createState() => _SmartScannerSurfaceState();
}

class _SmartScannerSurfaceState extends State<_SmartScannerSurface> {
  String _last = '';
  String _buffer = '';
  int _lastKeyAt = 0;
  String _guardCode = '';
  int _guardAt = 0;
  final FocusNode _focusNode = FocusNode(debugLabel: 'SmartScanner');

  @override
  void dispose() {
    _focusNode.dispose();
    super.dispose();
  }

  bool get _disabled => widget.bound.disabled == true;

  void _fire(String code) {
    final int now = DateTime.now().millisecondsSinceEpoch;
    // scannerCore repeatGuard(1500): same code again inside the gap is
    // the same scan.
    if (code == _guardCode && now - _guardAt < 1500) {
      _guardAt = now;
      return;
    }
    _guardCode = code;
    _guardAt = now;
    setState(() => _last = code);
    widget.bound.onChange?.call(code);
    widget.scanner.onScan?.call(code);
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (_disabled || event is! KeyDownEvent) return KeyEventResult.ignored;
    if (HardwareKeyboard.instance.isControlPressed ||
        HardwareKeyboard.instance.isMetaPressed ||
        HardwareKeyboard.instance.isAltPressed) {
      return KeyEventResult.ignored;
    }
    final int now = DateTime.now().millisecondsSinceEpoch;
    if (now - _lastKeyAt > 50) _buffer = '';
    _lastKeyAt = now;
    if (event.logicalKey == LogicalKeyboardKey.enter ||
        event.logicalKey == LogicalKeyboardKey.numpadEnter) {
      final String code = _buffer;
      _buffer = '';
      if (code.length >= 3) {
        _fire(code);
        return KeyEventResult.handled;
      }
      return KeyEventResult.ignored;
    }
    final String? character = event.character;
    if (character != null && character.length == 1) _buffer += character;
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final SmartScanner scanner = widget.scanner;
    final String last =
        _last.isNotEmpty ? _last : (smartBindingText(widget.bound) ?? '');
    final String? error = widget.bound.error;
    final Color background =
        smartColor(scanner.backgroundColor) ?? const Color(0xFFF2F2F7);
    final Color labelColor =
        smartColor(scanner.labelColor) ?? const Color(0xFF3A3A3C);
    final double radius = smartNumber(scanner.radius, 0, maximum: 600);
    Widget idle = ColoredBox(
      color: background,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              'This browser has no camera access. '
              'A USB or Bluetooth scanner still works.',
              textAlign: TextAlign.center,
              style: smartTextStyle(fontSize: 14, color: labelColor),
            ),
            if (error != null && error.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(error,
                  textAlign: TextAlign.center,
                  style: smartTextStyle(
                      fontSize: 14, color: const Color(0xFFC4161C))),
            ],
            if (last.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text('Last: $last',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: smartTextStyle(fontSize: 14, color: labelColor)),
            ],
          ],
        ),
      ),
    );
    if (_disabled) idle = Opacity(opacity: 0.5, child: idle);
    return Semantics(
      container: true,
      label: (scanner.label != null && scanner.label!.isNotEmpty)
          ? scanner.label
          : 'Scan with camera',
      child: Focus(
        focusNode: _focusNode,
        autofocus: true,
        onKeyEvent: _onKey,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _disabled ? null : _focusNode.requestFocus,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: const Color(0xFF111111),
              border: Border.all(
                  color: smartColor(scanner.borderColor) ??
                      const Color(0x00000000)),
              borderRadius: BorderRadius.circular(radius),
              boxShadow: smartShadow(scanner.shadow),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(radius),
              child: idle,
            ),
          ),
        ),
      ),
    );
  }
}
