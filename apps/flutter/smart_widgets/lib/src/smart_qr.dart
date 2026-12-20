// Hand-written rendering for Smart QR (`smart_qr`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_qr + smart/shared). The generator never overwrites this
// file; generated properties live in smart_qr.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_qr.props.g.dart';

/// Smart QR (`smart_qr`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_qr.props.g.dart; see README.md for the full API.
class SmartQr extends SmartQrProps {
  const SmartQr({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.collectionFormula,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelColor,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.textSource,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    // TODO(smart_widgets): render smart_qr like the web runtime.
    return const SizedBox.shrink();
  }
}
