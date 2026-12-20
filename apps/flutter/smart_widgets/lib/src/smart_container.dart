// Hand-written rendering for Smart Container (`smart_container`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_container + smart/shared). The generator never overwrites this
// file; generated properties live in smart_container.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_container.props.g.dart';

/// Smart Container (`smart_container`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_container.props.g.dart; see README.md for the full API.
class SmartContainer extends SmartContainerProps {
  const SmartContainer({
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
    super.imageBackgroundColor,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.shapeId,
    super.visualStyle,
    super.width,
    super.children,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) =>
            _buildBound(context, bound),
      );

  Widget _buildBound(BuildContext context, SmartBinding bound) {
    if (visible == false) return const SizedBox.shrink();
    // Web: backgroundColor ?? imageBackgroundColor ?? transparent; a
    // borderColor of 'none' is the unset default and draws no border.
    final fill = smartFill(backgroundColor ?? imageBackgroundColor);
    final Color? border = smartColor(borderColor);
    final double cornerRadius = smartNumber(radius, 12);
    // Children keep their own bindings; this container rebuilding does
    // not rebuild them (identical child widget instances).
    return smartBindingWrap(
      bound,
      SmartShapeMask(
        shapeId: shapeId,
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: fill.color,
            gradient: fill.gradient,
            border: border == null ? null : Border.all(color: border),
            borderRadius: smartShapeRadius(shapeId, cornerRadius),
            boxShadow: smartShadow(shadow),
          ),
          // Web .smart-container: column, stretch, packed to the top, scrolls
          // with hidden scrollbars, no gap and no padding.
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              return SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    minHeight: constraints.hasBoundedHeight
                        ? constraints.maxHeight
                        : 0,
                    minWidth:
                        constraints.hasBoundedWidth ? constraints.maxWidth : 0,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: children,
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
