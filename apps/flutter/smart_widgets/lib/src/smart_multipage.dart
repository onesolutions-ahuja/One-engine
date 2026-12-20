// Hand-written rendering for Smart MultiPage (`smart_multipage`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_multipage + smart/shared). The generator never overwrites this
// file; generated properties live in smart_multipage.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_types.dart';
import 'smart_multipage_page.dart';

part 'smart_multipage.props.g.dart';

/// Smart MultiPage (`smart_multipage`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_multipage.props.g.dart; see README.md for the full API.
class SmartMultipage extends SmartMultipageProps {
  const SmartMultipage({
    super.key,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.height,
    super.multiPageActive,
    super.multiPageEmptyText,
    super.multiPageIconColor,
    super.multiPageSelectedIconColor,
    super.multiPageTabAlign,
    super.multiPageTabBar,
    super.multiPageTabShape,
    super.multiPageTabSize,
    super.multiPageTabStyle,
    super.multiPageVisible,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.width,
    super.children,
    super.pages,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) {
    // TODO(smart_widgets): render smart_multipage like the web runtime.
    return const SizedBox.shrink();
  }
}
