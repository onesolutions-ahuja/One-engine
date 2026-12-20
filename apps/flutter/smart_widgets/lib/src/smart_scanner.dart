// Hand-written rendering for Smart Scanner (`smart_scanner`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_scanner + smart/shared). The generator never overwrites this
// file; generated properties live in smart_scanner.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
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
    // TODO(smart_widgets): render smart_scanner like the web runtime.
    return const SizedBox.shrink();
  }
}
