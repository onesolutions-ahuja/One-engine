// Hand-written rendering for Smart Toggle (`smart_toggle`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_toggle + smart/shared). The generator never overwrites this
// file; generated properties live in smart_toggle.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_toggle.props.g.dart';

/// Smart Toggle (`smart_toggle`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_toggle.props.g.dart; see README.md for the full API.
class SmartToggle extends SmartToggleProps {
  const SmartToggle({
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
    super.boundField,
    super.contextApiName,
    super.defaultCheck,
    super.defaultValue,
    super.height,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.shapeId,
    super.textSource,
    super.visualStyle,
    super.width,
    super.onClick,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) {
        // Web shown value: bound value ?? defaultCheck ?? defaultValue.
        final bool checked = smartBindingBool(bound.value) ??
            (_asBoolean(defaultCheck) ||
                (defaultCheck == false && _asBoolean(defaultValue)));
        return smartBindingWrap(
          bound,
          _SmartToggleSwitch(
            initialChecked: checked,
            // Controlled when a binding is passed: tap calls onChange
            // and the thumb flips only when the host rebuilds with the
            // new value. Uncontrolled fallback when binding is null.
            controlled: binding != null,
            disabled: bound.disabled == true || bound.readonly == true,
            backgroundColor: backgroundColor,
            borderColor: borderColor,
            radius: radius,
            shadow: shadow,
            shapeId: shapeId,
            onChanged: (bool next) {
              bound.onChange?.call(next);
              onChange?.call(next);
              // Web fires click after change only when a click action
              // exists; a set onClick callback is that signal here.
              onClick?.call(next);
            },
          ),
        );
      },
    );
  }

  static bool _asBoolean(Object? value) =>
      value == true || value == 'true' || value == 'True';
}

/// The iOS switch itself: track keeps the 51x31 shape centred in its box,
/// thumb is a white circle, 200ms transitions (web smart.css).
class _SmartToggleSwitch extends StatefulWidget {
  const _SmartToggleSwitch({
    required this.initialChecked,
    required this.controlled,
    required this.disabled,
    required this.backgroundColor,
    required this.borderColor,
    required this.radius,
    required this.shadow,
    required this.shapeId,
    required this.onChanged,
  });

  final bool initialChecked;
  final bool controlled;
  final bool disabled;
  final String backgroundColor;
  final String borderColor;
  final SmartNumber radius;
  final String shadow;
  final String shapeId;
  final ValueChanged<bool> onChanged;

  @override
  State<_SmartToggleSwitch> createState() => _SmartToggleSwitchState();
}

class _SmartToggleSwitchState extends State<_SmartToggleSwitch> {
  late bool _checked = widget.initialChecked;

  @override
  void didUpdateWidget(_SmartToggleSwitch oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialChecked != widget.initialChecked) {
      _checked = widget.initialChecked;
    }
  }

  @override
  Widget build(BuildContext context) {
    final Color? border = smartColor(widget.borderColor);
    final BorderRadius trackRadius =
        widget.shapeId == 'shape:oval' || widget.shapeId == 'shape:circle'
            ? BorderRadius.circular(999)
            : smartShapeRadius(
                widget.shapeId,
                widget.shapeId == 'shape:rectangle'
                    ? 0
                    : smartNumber(widget.radius, 999));
    return Semantics(
      toggled: _checked,
      child: MouseRegion(
        cursor: widget.disabled
            ? SystemMouseCursors.forbidden
            : SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.disabled
              ? null
              : () {
                  if (widget.controlled) {
                    widget.onChanged(!_checked);
                  } else {
                    setState(() => _checked = !_checked);
                    widget.onChanged(_checked);
                  }
                },
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              final double boxWidth =
                  constraints.hasBoundedWidth ? constraints.maxWidth : 51;
              final double boxHeight =
                  constraints.hasBoundedHeight ? constraints.maxHeight : 31;
              final double trackWidth = boxWidth < boxHeight * 51 / 31
                  ? boxWidth
                  : boxHeight * 51 / 31;
              final double trackHeight = boxHeight < boxWidth * 31 / 51
                  ? boxHeight
                  : boxWidth * 31 / 51;
              return Center(
                child: SmartShapeMask(
                  shapeId: widget.shapeId,
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 180),
                    width: trackWidth,
                    height: trackHeight,
                    padding: const EdgeInsets.all(2),
                    decoration: SmartDecoration(
                      // Web: checked backgroundColor || #34c759, else #e5e5ea.
                      color: _checked
                          ? smartColor(widget.backgroundColor) ??
                              const Color(0xFF34C759)
                          : const Color(0xFFE5E5EA),
                      border: border == null ? null : Border.all(color: border),
                      borderRadius: trackRadius,
                      boxShadow: smartShadow(widget.shadow),
                    ),
                    // Web thumb flips instantly (justify-content); only the
                    // track background transitions.
                    child: Align(
                      alignment: _checked
                          ? Alignment.centerRight
                          : Alignment.centerLeft,
                      child: AspectRatio(
                        aspectRatio: 1,
                        child: DecoratedBox(
                          decoration: const SmartDecoration(
                            color: Color(0xFFFFFFFF),
                            shape: BoxShape.circle,
                            boxShadow: [
                              BoxShadow(
                                  color: Color(0x2E000000),
                                  offset: Offset(0, 2),
                                  blurRadius: 4),
                              BoxShadow(
                                  color: Color(0x0A000000), spreadRadius: 0.5),
                            ],
                          ),
                        ),
                      ),
                    ),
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
