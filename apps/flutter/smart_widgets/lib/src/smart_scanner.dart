// Hand-written rendering for Smart Scanner (`smart_scanner`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_scanner + smart/shared). The generator never overwrites this
// file; generated properties live in smart_scanner.props.g.dart.

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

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

/// Camera view seam for tests: when set, it replaces the real
/// mobile_scanner camera view and receives the same callbacks
/// (a scanned code, a camera problem message). Production code
/// never sets this; tests fake the scanner platform with it because
/// there is no camera on the Linux test box.
@visibleForTesting
Widget Function(
  BuildContext context,
  void Function(String code) onCode,
  void Function(String problem) onProblem,
)? smartScannerCameraViewOverride;

/// Whether this platform has a camera reader at all (web
/// cameraSupported): mobile_scanner covers Android, iOS, macOS and
/// web; Linux/Windows get the exact web no-camera fallback.
bool get smartScannerCameraSupported =>
    smartScannerCameraViewOverride != null ||
    kIsWeb ||
    defaultTargetPlatform == TargetPlatform.android ||
    defaultTargetPlatform == TargetPlatform.iOS ||
    defaultTargetPlatform == TargetPlatform.macOS;

/// The web scannerCore FORMATS, in mobile_scanner terms.
const List<BarcodeFormat> smartScannerFormats = <BarcodeFormat>[
  BarcodeFormat.qrCode,
  BarcodeFormat.ean13,
  BarcodeFormat.ean8,
  BarcodeFormat.upcA,
  BarcodeFormat.upcE,
  BarcodeFormat.code128,
  BarcodeFormat.code39,
  BarcodeFormat.code93,
  BarcodeFormat.itf2of5,
  BarcodeFormat.codabar,
  BarcodeFormat.dataMatrix,
];

/// Camera reading via mobile_scanner, copying the web scanner:
/// back camera, the FORMATS above, scannerContinuous (renderer-true
/// default: keeps camera on, else stops after one code),
/// scannerAutoStart starts at once, repeatGuard 1500ms, a beep/buzz
/// is the platform haptic (no audio asset), frame + bar overlay
/// (.smart-scanner-frame/-bar), Stop button, hidden page frees the
/// camera. The hardware wedge (fast keys ending in Enter,
/// scannerCore keyWedge <50ms/key, min length 3) always works, and
/// with no camera the exact web fallback renders.
class _SmartScannerSurface extends StatefulWidget {
  const _SmartScannerSurface({required this.scanner, required this.bound});

  final SmartScanner scanner;
  final SmartBinding bound;

  @override
  State<_SmartScannerSurface> createState() => _SmartScannerSurfaceState();
}

class _SmartScannerSurfaceState extends State<_SmartScannerSurface>
    with WidgetsBindingObserver {
  String _last = '';
  bool _hit = false;
  bool _on = false;
  String _problem = '';
  String _buffer = '';
  int _lastKeyAt = 0;
  String _guardCode = '';
  int _guardAt = 0;
  Timer? _hitTimer;
  MobileScannerController? _cameraController;
  final FocusNode _focusNode = FocusNode(debugLabel: 'SmartScanner');

  bool get _disabled => widget.bound.disabled == true;
  bool get _continuous => widget.scanner.scannerContinuous;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (widget.scanner.scannerAutoStart &&
        smartScannerCameraSupported &&
        !_disabled) {
      _on = true;
    }
  }

  @override
  void didUpdateWidget(_SmartScannerSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.scanner.scannerAutoStart &&
        widget.scanner.scannerAutoStart &&
        smartScannerCameraSupported &&
        !_disabled) {
      _on = true;
    }
    if (_disabled && _on) _stopCamera();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // A hidden page (tab switched, screen off) frees the camera.
    if (state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused) {
      if (_on) _stopCamera();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _hitTimer?.cancel();
    _cameraController?.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _stopCamera() {
    _cameraController?.stop();
    if (mounted) setState(() => _on = false);
  }

  /// One read, from camera or wedge. Returns false when the repeat
  /// guard swallowed it (same code again inside 1.5s).
  bool _fire(String code) {
    final int now = DateTime.now().millisecondsSinceEpoch;
    if (code == _guardCode && now - _guardAt < 1500) {
      _guardAt = now;
      return false;
    }
    _guardCode = code;
    _guardAt = now;
    setState(() {
      _last = code;
      _hit = true;
    });
    _hitTimer?.cancel();
    _hitTimer = Timer(const Duration(milliseconds: 250), () {
      if (mounted) setState(() => _hit = false);
    });
    // Web beep + vibrate(40); here the platform haptic buzz.
    HapticFeedback.vibrate();
    widget.bound.onChange?.call(code);
    widget.scanner.onScan?.call(code);
    return true;
  }

  void _onCameraCode(String code) {
    if (code.isEmpty) return;
    if (_fire(code) && !_continuous) _stopCamera();
  }

  void _onCameraProblem(String problem) {
    if (!mounted) return;
    setState(() {
      _on = false;
      _problem = problem;
    });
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

  Widget _cameraView() {
    final Widget Function(
            BuildContext, void Function(String), void Function(String))?
        override = smartScannerCameraViewOverride;
    if (override != null) {
      return override(context, _onCameraCode, _onCameraProblem);
    }
    _cameraController ??= MobileScannerController(
      autoStart: true,
      facing: CameraFacing.back,
      formats: smartScannerFormats,
      // About 8 reads a second, as the web tick(120ms).
      detectionSpeed: DetectionSpeed.normal,
      detectionTimeoutMs: 120,
      cameraResolution: const Size(1280, 720),
    );
    return MobileScanner(
      controller: _cameraController,
      fit: BoxFit.cover,
      onDetect: (BarcodeCapture capture) {
        for (final Barcode barcode in capture.barcodes) {
          final String? code = barcode.rawValue;
          if (code != null && code.isNotEmpty) {
            _onCameraCode(code);
            break;
          }
        }
      },
      errorBuilder:
          (BuildContext context, MobileScannerException error) {
        // Web: NotAllowedError gets the allow-camera wording, every
        // other failure "The camera could not start."
        final String problem =
            error.errorCode == MobileScannerErrorCode.permissionDenied
                ? 'Allow the camera for this site, then try again.'
                : 'The camera could not start.';
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (_on) _onCameraProblem(problem);
        });
        return const ColoredBox(color: Color(0xFF000000));
      },
      placeholderBuilder: (BuildContext context) =>
          const ColoredBox(color: Color(0xFF000000)),
    );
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
    final String startText =
        (scanner.label != null && scanner.label!.isNotEmpty)
            ? scanner.label!
            : 'Scan with camera';

    Widget idleButton(
        String text, VoidCallback? onTap, Color fill, Color foreground) {
      return Semantics(
        button: true,
        enabled: onTap != null,
        label: text,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            decoration: BoxDecoration(
              color: fill,
              borderRadius: BorderRadius.circular(10),
            ),
            child: SmartText(text,
                style: smartTextStyle(
                    fontSize: 14,
                    color: foreground,
                    fontWeight: FontWeight.w700)),
          ),
        ),
      );
    }

    Widget body;
    if (_on) {
      // Web .smart-scanner on state: video, frame, bottom bar.
      body = Stack(
        fit: StackFit.expand,
        children: [
          Positioned.fill(child: _cameraView()),
          Positioned.fill(
            child: IgnorePointer(
              child: LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) {
                  return Padding(
                    padding: EdgeInsets.symmetric(
                      horizontal: constraints.maxWidth * 0.14,
                      vertical: constraints.maxHeight * 0.18,
                    ),
                    child: DecoratedBox(
                      decoration: SmartDecoration(
                        border: Border.all(
                          color: _hit
                              ? const Color(0xFF34C759)
                              : const Color(0xCCFFFFFF),
                          width: 2,
                        ),
                        borderRadius: BorderRadius.circular(12),
                        boxShadow: const [
                          BoxShadow(
                              color: Color(0x55000000), spreadRadius: 999),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: const BoxDecoration(color: Color(0xAA000000)),
              child: Row(
                children: [
                  Expanded(
                    child: SmartText(
                      last.isNotEmpty
                          ? 'Last: $last'
                          : 'Point at a barcode or QR',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: smartTextStyle(
                          fontSize: 14, color: const Color(0xFFFFFFFF)),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Semantics(
                    button: true,
                    label: 'Stop',
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: _stopCamera,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 8),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFFFF),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: SmartText('Stop',
                            style: smartTextStyle(
                                fontSize: 14,
                                color: const Color(0xFF111111),
                                fontWeight: FontWeight.w600)),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      );
    } else {
      final bool camera = smartScannerCameraSupported;
      Widget idle = ColoredBox(
        color: background,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (camera)
                idleButton(
                  startText,
                  _disabled
                      ? null
                      : () => setState(() {
                            _problem = '';
                            _on = true;
                          }),
                  const Color(0xFF007AFF),
                  const Color(0xFFFFFFFF),
                )
              else
                SmartText(
                  'This browser has no camera access. '
                  'A USB or Bluetooth scanner still works.',
                  textAlign: TextAlign.center,
                  style: smartTextStyle(fontSize: 14, color: labelColor),
                ),
              if (_problem.isNotEmpty) ...[
                const SizedBox(height: 10),
                SmartText(_problem,
                    textAlign: TextAlign.center,
                    style: smartTextStyle(fontSize: 14, color: labelColor)),
              ],
              if (error != null && error.isNotEmpty) ...[
                const SizedBox(height: 10),
                SmartText(error,
                    textAlign: TextAlign.center,
                    style: smartTextStyle(
                        fontSize: 14, color: const Color(0xFFC4161C))),
              ],
              if (last.isNotEmpty) ...[
                const SizedBox(height: 10),
                SmartText('Last: $last',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: smartTextStyle(fontSize: 14, color: labelColor)),
              ],
            ],
          ),
        ),
      );
      if (_disabled) idle = Opacity(opacity: 0.5, child: idle);
      body = idle;
    }
    return Semantics(
      container: true,
      label: startText,
      child: Focus(
        focusNode: _focusNode,
        autofocus: true,
        onKeyEvent: _onKey,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _disabled ? null : _focusNode.requestFocus,
          child: DecoratedBox(
            decoration: SmartDecoration(
              color: const Color(0xFF111111),
              border: Border.all(
                  color: smartColor(scanner.borderColor) ??
                      const Color(0x00000000)),
              borderRadius: BorderRadius.circular(radius),
              boxShadow: smartShadow(scanner.shadow),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(radius),
              child: body,
            ),
          ),
        ),
      ),
    );
  }
}
