// Hand-written rendering for Smart Search (`smart_search`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_search + smart/shared). The generator never overwrites this
// file; generated properties live in smart_search.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_search.props.g.dart';

/// Smart Search (`smart_search`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_search.props.g.dart; see README.md for the full API.
class SmartSearch extends SmartSearchProps {
  const SmartSearch({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.headerBold,
    super.height,
    super.labelAlignment,
    super.labelColor,
    super.pageIcon,
    super.radius,
    super.searchMinChars,
    super.selectedRowColor,
    super.shadow,
    super.shapeId,
    super.textSize,
    super.visualStyle,
    super.width,
    super.onChange,
    super.onEnter,
  });

  @override
  Widget build(BuildContext context) {
    // TODO(smart_widgets): render smart_search like the web runtime.
    return const SizedBox.shrink();
  }
}
