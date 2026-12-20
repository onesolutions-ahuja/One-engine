// Hand-written rendering for Smart Video (`smart_video`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_video + smart/shared). The generator never overwrites this
// file; generated properties live in smart_video.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_video.props.g.dart';

/// Smart Video (`smart_video`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_video.props.g.dart; see README.md for the full API.
class SmartVideo extends SmartVideoProps {
  const SmartVideo({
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
    super.height,
    super.imageFill,
    super.imageSource,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.videoAutoplay,
    super.videoControls,
    super.videoLoop,
    super.videoMuted,
    super.width,
    super.onEnded,
  });

  @override
  Widget build(BuildContext context) {
    // TODO(smart_widgets): render smart_video like the web runtime.
    return const SizedBox.shrink();
  }
}
