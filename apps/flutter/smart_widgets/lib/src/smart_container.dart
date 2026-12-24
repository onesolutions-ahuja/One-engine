// Hand-written rendering for Smart Container (`smart_container`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_container + smart/shared). The generator never overwrites this
// file; generated properties live in smart_container.props.g.dart.

import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_page_layout.dart' show SmartContainerCanvas;
import 'smart_paper.dart';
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
    super.backgroundColorGradient,
    super.borderWidth,
    super.gap,
    super.layerPopup,
    super.opacity,
    super.padding,
    super.textColor,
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
    // Web: backgroundColor ?? imageBackgroundColor ?? transparent, with
    // the backgroundColorGradient companion replacing the flat fill; a
    // borderColor of 'none' is the unset default and draws no border.
    final fill = smartFillWithCompanion(
        backgroundColor ?? imageBackgroundColor, backgroundColorGradient);
    final Color? border = smartColor(borderColor);
    final double cornerRadius = smartNumber(radius, 12);
    // Page appearance (layout target .smart-container): padding, gap,
    // borderWidth, opacity and inherited textColor, each only when
    // saved as a number in range / a colour.
    // What is placed at its own x/y stays there: a box's own spacing only
    // moves what flows inside it.
    final double? appearancePadding =
        children.any((Widget child) => child is SmartContainerCanvas)
            ? null
            : smartAppearanceNumber(padding, 0, 128);
    final double? appearanceGap = smartAppearanceNumber(gap, 0, 160);
    final double? appearanceBorderWidth =
        smartAppearanceNumber(borderWidth, 0, 24);
    final double edge = border == null && appearanceBorderWidth == null
        ? 0
        : appearanceBorderWidth ?? 1;
    final List<Widget> spacedChildren = appearanceGap == null
        ? children
        : [
            for (int index = 0; index < children.length; index++) ...[
              if (index > 0) SizedBox(height: appearanceGap),
              children[index],
            ],
          ];
    // Children keep their own bindings; this container rebuilding does
    // not rebuild them (identical child widget instances).
    Widget surface = SmartShapeMask(
      shapeId: shapeId,
      child: Container(
        decoration: SmartDecoration(
          color: fill.color,
          gradient: fill.gradient,
          border: edge == 0
              ? null
              : Border.all(
                  color: border ?? const Color(0xFF1D1D1F),
                  width: appearanceBorderWidth ?? 1),
          borderRadius: smartShapeRadius(shapeId, cornerRadius),
          boxShadow: smartPageShadow(shadow),
        ),
        // Web .smart-container: column, stretch, packed to the top,
        // scrolls with hidden scrollbars; gap/padding only from the
        // page appearance tokens above.
        // What sticks out of the box is cut off at the inside of its border.
        child: ClipRRect(
          borderRadius: smartShapeRadius(
              shapeId, math.max(0, cornerRadius - edge)),
          child: LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            return SingleChildScrollView(
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  // On paper a box is as high as what is in it.
                  minHeight: constraints.hasBoundedHeight &&
                          !SmartPaperScope.isPaper(context)
                      ? constraints.maxHeight
                      : 0,
                  minWidth:
                      constraints.hasBoundedWidth ? constraints.maxWidth : 0,
                ),
                child: Padding(
                  padding: appearancePadding == null
                      ? EdgeInsets.zero
                      : EdgeInsets.all(appearancePadding),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: spacedChildren,
                  ),
                ),
              ),
            );
          },
          ),
        ),
      ),
    );
    final Color? inheritedTextColor = smartColor(textColor);
    if (inheritedTextColor != null) {
      surface = DefaultTextStyle.merge(
          style: TextStyle(color: inheritedTextColor), child: surface);
    }
    final double? appearanceOpacity = smartAppearanceOpacity(opacity);
    if (appearanceOpacity != null) {
      surface = Opacity(opacity: appearanceOpacity, child: surface);
    }
    if (layerPopup) {
      // Web layerPopup: a dim (rgba(15,23,42,.45)) and blurred (6px) page
      // behind the popup. It reaches past the popup on every side and is cut
      // off at the edge of the page. A popup inside another popup shares the
      // outer one's.
      final bool inPopup = context
              .findAncestorWidgetOfExactType<_SmartPopupMark>() !=
          null;
      surface = Stack(
        clipBehavior: Clip.none,
        children: [
          if (!inPopup)
            Positioned(
              left: -_popupReach,
              top: -_popupReach,
              right: -_popupReach,
              bottom: -_popupReach,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () {},
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 6, sigmaY: 6),
                  child: const ColoredBox(
                    color: Color(0x730F172A),
                    child: SizedBox.expand(),
                  ),
                ),
              ),
            ),
          _SmartPopupMark(child: surface),
        ],
      );
    }
    return smartBindingWrap(bound, surface);
  }
}

/// How far the dimmed page reaches past a popup: more than any screen.
const double _popupReach = 6000;

/// Marks what is inside a popup.
class _SmartPopupMark extends StatelessWidget {
  const _SmartPopupMark({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => child;
}
