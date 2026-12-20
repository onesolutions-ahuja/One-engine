// Hand-written rendering for Smart Icon (`smart_icon`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_icon + smart/shared). The generator never overwrites this
// file; generated properties live in smart_icon.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_icon.props.g.dart';

/// Smart Icon (`smart_icon`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_icon.props.g.dart; see README.md for the full API.
class SmartIcon extends SmartIconProps {
  const SmartIcon({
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
    super.iconFillColor,
    super.iconId,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.visualStyle,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    // TODO(smart_widgets): render smart_icon like the web runtime.
    return const SizedBox.shrink();
  }
}
