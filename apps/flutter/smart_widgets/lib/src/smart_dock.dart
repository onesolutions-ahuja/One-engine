// Hand-written rendering for Smart Dock (`smart_dock`), matching the web
// runtime (smart_dock/SmartDock.jsx + dockItems.mjs + SmartComponent.css):
// an iOS frosted-glass bar (rgb(250 250 252 / .72), saturate+blur, radius
// 22, padding 8, gap 6) of up to 12 items from the saved numbered
// properties (dockItem1..12 icon/label/badge/visible, count default 4).
// Each item is a column: 28px tinted glyph (or a grey initial tile when
// the icon is unset/unknown), optional 11px label, optional 4px active
// dot, and a red badge (0 hidden, over 3 chars "99+"). Active item text/
// glyph is accent #007aff, inactive #3c3c43; magnify scales a hovered
// item 1.14 and neighbours 1.06, press scales .92. Vertical docks stack.
// Colour properties filled with the generic #1d1d1f default are the web's
// unset values (glass background, transparent tiles, accent/inactive
// text), so that exact value is treated as unset here, as the web
// renderer drops defaults; any other saved colour paints as saved.
// binding.value (or a plain dockActiveItem) is the active item index;
// binding.rows[i] may carry host-resolved label/badge/visible/icon for
// item i+1 (formula results). A tap fires binding.onTap, the item's own
// onDockItemN and onClick, each with {item, label}, like the web.
// The generator never overwrites this file.

import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_dock.props.g.dart';

/// Smart Dock (`smart_dock`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_dock.props.g.dart; see README.md for the full API.
class SmartDock extends SmartDockProps {
  const SmartDock({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.dockActiveItem,
    super.dockIconSize,
    super.dockItem10Badge,
    super.dockItem10Icon,
    super.dockItem10Label,
    super.dockItem10Visible,
    super.dockItem11Badge,
    super.dockItem11Icon,
    super.dockItem11Label,
    super.dockItem11Visible,
    super.dockItem12Badge,
    super.dockItem12Icon,
    super.dockItem12Label,
    super.dockItem12Visible,
    super.dockItem1Badge,
    super.dockItem1Icon,
    super.dockItem1Label,
    super.dockItem1Visible,
    super.dockItem2Badge,
    super.dockItem2Icon,
    super.dockItem2Label,
    super.dockItem2Visible,
    super.dockItem3Badge,
    super.dockItem3Icon,
    super.dockItem3Label,
    super.dockItem3Visible,
    super.dockItem4Badge,
    super.dockItem4Icon,
    super.dockItem4Label,
    super.dockItem4Visible,
    super.dockItem5Badge,
    super.dockItem5Icon,
    super.dockItem5Label,
    super.dockItem5Visible,
    super.dockItem6Badge,
    super.dockItem6Icon,
    super.dockItem6Label,
    super.dockItem6Visible,
    super.dockItem7Badge,
    super.dockItem7Icon,
    super.dockItem7Label,
    super.dockItem7Visible,
    super.dockItem8Badge,
    super.dockItem8Icon,
    super.dockItem8Label,
    super.dockItem8Visible,
    super.dockItem9Badge,
    super.dockItem9Icon,
    super.dockItem9Label,
    super.dockItem9Visible,
    super.dockItemCount,
    super.dockMagnify,
    super.dockShowIndicator,
    super.dockShowLabels,
    super.gap,
    super.height,
    super.labelColor,
    super.navigationDirection,
    super.numpadFocusedFill,
    super.numpadFocusedTextColor,
    super.numpadKeyBold,
    super.numpadKeyBorderColor,
    super.numpadKeyFill,
    super.numpadKeyHeight,
    super.numpadKeyRadius,
    super.numpadKeyTextColor,
    super.numpadKeyTextSize,
    super.numpadPadding,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.visualStyle,
    super.width,
    super.onClick,
    super.onDockItem1,
    super.onDockItem2,
    super.onDockItem3,
    super.onDockItem4,
    super.onDockItem5,
    super.onDockItem6,
    super.onDockItem7,
    super.onDockItem8,
    super.onDockItem9,
    super.onDockItem10,
    super.onDockItem11,
    super.onDockItem12,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartDockView(dock: this, bound: bound)),
    );
  }
}

class _DockItem {
  const _DockItem(
      {required this.index,
      required this.icon,
      required this.label,
      required this.badge});
  final int index;
  final String icon;
  final String label;
  final String badge;
}

class _SmartDockView extends StatefulWidget {
  const _SmartDockView({required this.dock, required this.bound});
  final SmartDock dock;
  final SmartBinding bound;
  @override
  State<_SmartDockView> createState() => _SmartDockViewState();
}

class _SmartDockViewState extends State<_SmartDockView> {
  int? _localActive;
  int? _pressed;
  int? _hovered;
  int? _focused;

  List<String> get _icons => [
        widget.dock.dockItem1Icon,
        widget.dock.dockItem2Icon,
        widget.dock.dockItem3Icon,
        widget.dock.dockItem4Icon,
        widget.dock.dockItem5Icon,
        widget.dock.dockItem6Icon,
        widget.dock.dockItem7Icon,
        widget.dock.dockItem8Icon,
        widget.dock.dockItem9Icon,
        widget.dock.dockItem10Icon,
        widget.dock.dockItem11Icon,
        widget.dock.dockItem12Icon,
      ];
  List<String> get _labels => [
        widget.dock.dockItem1Label,
        widget.dock.dockItem2Label,
        widget.dock.dockItem3Label,
        widget.dock.dockItem4Label,
        widget.dock.dockItem5Label,
        widget.dock.dockItem6Label,
        widget.dock.dockItem7Label,
        widget.dock.dockItem8Label,
        widget.dock.dockItem9Label,
        widget.dock.dockItem10Label,
        widget.dock.dockItem11Label,
        widget.dock.dockItem12Label,
      ];
  List<String> get _badges => [
        widget.dock.dockItem1Badge,
        widget.dock.dockItem2Badge,
        widget.dock.dockItem3Badge,
        widget.dock.dockItem4Badge,
        widget.dock.dockItem5Badge,
        widget.dock.dockItem6Badge,
        widget.dock.dockItem7Badge,
        widget.dock.dockItem8Badge,
        widget.dock.dockItem9Badge,
        widget.dock.dockItem10Badge,
        widget.dock.dockItem11Badge,
        widget.dock.dockItem12Badge,
      ];
  List<Object> get _visibles => [
        widget.dock.dockItem1Visible,
        widget.dock.dockItem2Visible,
        widget.dock.dockItem3Visible,
        widget.dock.dockItem4Visible,
        widget.dock.dockItem5Visible,
        widget.dock.dockItem6Visible,
        widget.dock.dockItem7Visible,
        widget.dock.dockItem8Visible,
        widget.dock.dockItem9Visible,
        widget.dock.dockItem10Visible,
        widget.dock.dockItem11Visible,
        widget.dock.dockItem12Visible,
      ];
  List<SmartEventCallback?> get _callbacks => [
        widget.dock.onDockItem1,
        widget.dock.onDockItem2,
        widget.dock.onDockItem3,
        widget.dock.onDockItem4,
        widget.dock.onDockItem5,
        widget.dock.onDockItem6,
        widget.dock.onDockItem7,
        widget.dock.onDockItem8,
        widget.dock.onDockItem9,
        widget.dock.onDockItem10,
        widget.dock.onDockItem11,
        widget.dock.onDockItem12,
      ];

  static String _resolved(String saved, Object? rowValue) {
    if (rowValue != null) return rowValue.toString().trim();
    final String text = saved.trim();
    // A formula the host has not resolved draws blank, never its source.
    return text.startsWith('=') ? '' : text;
  }

  List<_DockItem> get _items {
    final SmartDock dock = widget.dock;
    final double? countValue = dock.dockItemCount is num
        ? (dock.dockItemCount as num).toDouble()
        : double.tryParse(dock.dockItemCount.toString().trim());
    final int count = countValue != null && countValue >= 1
        ? math.min(12, countValue.truncate())
        : 4;
    final List<_DockItem> items = [];
    for (int index = 1; index <= count; index++) {
      final Map<String, Object?>? row =
          widget.bound.rows != null && index - 1 < widget.bound.rows!.length
              ? widget.bound.rows![index - 1]
              : null;
      final Object? visibleSource = row?['visible'] ?? _visibles[index - 1];
      if (visibleSource != null && visibleSource.toString().trim().isNotEmpty) {
        final String shown = visibleSource.toString().trim().toLowerCase();
        if (shown == 'false' || shown == '0' || shown == 'no') continue;
      }
      final String badge = _resolved(_badges[index - 1], row?['badge']);
      items.add(_DockItem(
        index: index,
        icon: _resolved(
            _icons[index - 1] == 'none' ? '' : _icons[index - 1], row?['icon']),
        label: _resolved(_labels[index - 1], row?['label']),
        badge: badge == '0'
            ? ''
            : badge.length > 3
                ? '99+'
                : badge,
      ));
    }
    return items;
  }

  int? _activeIndex(List<_DockItem> items) {
    int? parse(Object? value) {
      final double? number = value is num
          ? value.toDouble()
          : value is String
              ? double.tryParse(value.trim())
              : null;
      if (number == null) return null;
      final int index = number.truncate();
      return index >= 1 && index <= 12 ? index : null;
    }

    final String saved = widget.dock.dockActiveItem.trim();
    final int? configured = parse(widget.bound.value) ??
        (saved.startsWith('=') ? null : parse(saved));
    if (configured != null) return configured;
    if (widget.bound.value is String) {
      for (final _DockItem item in items) {
        if (item.label == widget.bound.value) return item.index;
      }
    }
    return _localActive ?? (items.isEmpty ? null : items.first.index);
  }

  static Color? _savedColor(String value) =>
      value.trim().toLowerCase() == '#1d1d1f' ? null : smartColor(value);

  @override
  Widget build(BuildContext context) {
    final SmartDock dock = widget.dock;
    final bool vertical = dock.navigationDirection == 'vertical';
    final bool disabled = widget.bound.disabled == true;
    final List<_DockItem> items = _items;
    final int? active = _activeIndex(items);
    final double iconSize =
        smartNumber(dock.dockIconSize, 28, minimum: 14, maximum: 96);
    final double tile = smartNumber(dock.numpadKeyHeight, iconSize + 16,
        minimum: iconSize, maximum: 200);
    final double gap = smartNumber(dock.gap, 6, maximum: 48);
    final double padding = smartNumber(dock.numpadPadding, 8, maximum: 48);
    final double radius = smartNumber(dock.radius, 22, maximum: 64);
    final double fontSize =
        smartNumber(dock.numpadKeyTextSize, 11, minimum: 8, maximum: 32);
    final Color accent =
        _savedColor(dock.numpadFocusedTextColor) ?? const Color(0xFF007AFF);
    final Color inactiveText = _savedColor(dock.numpadKeyTextColor) ??
        smartColor(dock.labelColor) ??
        const Color(0xFF3C3C43);
    final Color? background = _savedColor(dock.backgroundColor);
    final fill = background == null
        ? (color: null, gradient: null)
        : smartFill(dock.backgroundColor);
    final bool glass = background == null && fill.gradient == null;
    final bool reducedMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;

    Widget itemWidget(_DockItem item, int position) {
      final bool isActive = item.index == active;
      final Color color = isActive ? accent : inactiveText;
      final bool knownIcon = smartIcons.containsKey(item.icon);
      Widget iconBox = SizedBox(
        width: iconSize,
        height: iconSize,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            Positioned.fill(
              child: knownIcon
                  ? SmartIconGlyph(
                      iconId: item.icon, color: color, customColor: true)
                  : Container(
                      alignment: Alignment.center,
                      decoration: SmartDecoration(
                        color: const Color(0x29767680),
                        borderRadius: BorderRadius.circular(iconSize * 0.3),
                      ),
                      child: WebText(
                        (item.label.isEmpty ? '${item.index}' : item.label)
                            .substring(0, 1)
                            .toUpperCase(),
                        style: smartTextStyle(
                          fontSize: fontSize * 0.9,
                          color: color,
                          fontWeight: FontWeight.w700,
                          height: 1,
                        ),
                      ),
                    ),
            ),
            if (item.badge.isNotEmpty)
              Positioned(
                top: -5,
                right: -9,
                child: Semantics(
                  label: '${item.badge} new',
                  child: IntrinsicWidth(
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 17),
                      height: 17,
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      decoration: SmartDecoration(
                        color: const Color(0xFFFF3B30),
                        borderRadius: BorderRadius.circular(999),
                        // The white ring lies outside the badge.
                        boxShadow: const <BoxShadow>[
                          BoxShadow(color: Color(0xFFFFFFFF), spreadRadius: 2)
                        ],
                      ),
                      alignment: Alignment.center,
                      child: WebText(
                        item.badge,
                        style: smartTextStyle(
                          fontSize: 11,
                          color: const Color(0xFFFFFFFF),
                          fontWeight: FontWeight.w600,
                          height: 1,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      );
      Widget content = Column(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: vertical ? MainAxisSize.min : MainAxisSize.max,
        children: [
          iconBox,
          if (dock.dockShowLabels && item.label.isNotEmpty) ...[
            const SizedBox(height: 3),
            // The line is lower than its letters, and cut there.
            ClipRect(
              child: WebText(
              item.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: smartTextStyle(
                fontSize: fontSize,
                color: color,
                fontWeight: dock.numpadKeyBold || isActive
                    ? FontWeight.w600
                    : FontWeight.w500,
                height: 1.1,
              ),
            ),
            ),
          ],
          if (dock.dockShowIndicator) ...[
            const SizedBox(height: 3),
            Container(
              width: 4,
              height: 4,
              decoration: SmartDecoration(
                color: isActive ? accent : const Color(0x00000000),
                shape: BoxShape.circle,
              ),
            ),
          ],
        ],
      );
      content = Container(
        constraints: BoxConstraints(minWidth: tile),
        padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
        decoration: SmartDecoration(
          color: isActive
              ? _savedColor(dock.numpadFocusedFill)
              : _savedColor(dock.numpadKeyFill),
          border: smartColor(dock.numpadKeyBorderColor) == null
              ? null
              : Border.all(color: smartColor(dock.numpadKeyBorderColor)!),
          borderRadius: BorderRadius.circular(
              smartNumber(dock.numpadKeyRadius, 14, maximum: 64)),
        ),
        child: content,
      );
      if (_focused == item.index && !disabled) {
        content = DecoratedBox(
          position: DecorationPosition.foreground,
          decoration: SmartDecoration(
            border: Border.all(color: const Color(0x73007AFF), width: 3),
            borderRadius: BorderRadius.circular(
                smartNumber(dock.numpadKeyRadius, 14, maximum: 64)),
          ),
          child: content,
        );
      }
      final double scale = reducedMotion || disabled
          ? 1
          : _pressed == item.index
              ? 0.92
              : dock.dockMagnify && _hovered == item.index
                  ? 1.14
                  : dock.dockMagnify &&
                          _hovered != null &&
                          (position -
                                      items.indexWhere(
                                          (e) => e.index == _hovered))
                                  .abs() ==
                              1
                      ? 1.06
                      : 1;
      content = AnimatedScale(
        scale: scale,
        alignment: vertical ? Alignment.centerLeft : Alignment.bottomCenter,
        duration: const Duration(milliseconds: 200),
        curve: const Cubic(0.2, 0.8, 0.2, 1),
        child: content,
      );
      void tap() {
        if (disabled) return;
        setState(() => _localActive = item.index);
        final Map<String, Object?> value = {
          'item': item.index,
          'label': item.label,
        };
        widget.bound.onTap?.call(value);
        _callbacks[item.index - 1]?.call(value);
        dock.onClick?.call(value);
      }

      return Semantics(
        button: true,
        selected: isActive,
        enabled: !disabled,
        label: item.label.isEmpty ? 'Item ${item.index}' : item.label,
        onTap: disabled ? null : tap,
        child: Focus(
          onFocusChange: (bool focused) =>
              setState(() => _focused = focused ? item.index : null),
          onKeyEvent: (FocusNode node, KeyEvent event) {
            if (event is KeyDownEvent &&
                (event.logicalKey == LogicalKeyboardKey.enter ||
                    event.logicalKey == LogicalKeyboardKey.space)) {
              tap();
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          child: MouseRegion(
            cursor: disabled
                ? SystemMouseCursors.forbidden
                : SystemMouseCursors.click,
            onEnter: (_) => setState(() => _hovered = item.index),
            onExit: (_) => setState(() => _hovered = null),
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: disabled ? null : tap,
              onTapDown: (_) => setState(() => _pressed = item.index),
              onTapUp: (_) => setState(() => _pressed = null),
              onTapCancel: () => setState(() => _pressed = null),
              child: content,
            ),
          ),
        ),
      );
    }

    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: (dock.label?.trim().isNotEmpty ?? false)
          ? dock.label!.trim()
          : 'Dock',
      child: LayoutBuilder(
        builder: (BuildContext context, BoxConstraints box) {
          // The items stand inside the border.
          final BoxConstraints constraints =
              smartColor(dock.borderColor) == null
                  ? box
                  : box.deflate(const EdgeInsets.all(1));
          final double itemWidth = vertical || items.isEmpty
              ? double.infinity
              : math.min(
                  96,
                  math.max(
                    tile,
                    (constraints.maxWidth -
                            padding * 2 -
                            gap * (items.length - 1)) /
                        items.length,
                  ),
                );
          final double spare = vertical || items.isEmpty
              ? 0
              : math.max(
                  0,
                  (constraints.maxWidth -
                          padding * 2 -
                          gap * (items.length - 1) -
                          itemWidth * items.length) /
                      items.length);
          Widget list = ListView.builder(
            scrollDirection: vertical ? Axis.vertical : Axis.horizontal,
            // Room left over is shared round the items (space-around).
            padding: vertical
                ? EdgeInsets.all(padding)
                : EdgeInsets.symmetric(
                    vertical: padding, horizontal: padding + spare / 2),
            itemCount: items.length,
            itemBuilder: (BuildContext context, int position) => Padding(
              padding: EdgeInsets.only(
                right: !vertical && position < items.length - 1 ? gap + spare : 0,
                bottom: vertical && position < items.length - 1 ? gap : 0,
              ),
              child: SizedBox(
                width: vertical ? double.infinity : itemWidth,
                child: itemWidget(items[position], position),
              ),
            ),
          );
          final List<BoxShadow>? shadow = switch (dock.shadow) {
            'large' => const [
                BoxShadow(
                    color: Color(0x33000000),
                    offset: Offset(0, 8),
                    blurRadius: 20)
              ],
            'medium' => const [
                BoxShadow(
                    color: Color(0x33000000),
                    offset: Offset(0, 3),
                    blurRadius: 9)
              ],
            _ => glass
                ? const [
                    BoxShadow(
                        color: Color(0x1F000000),
                        offset: Offset(0, 8),
                        blurRadius: 30)
                  ]
                : null,
          };
          Widget bar = SmartOuterShadow(
            shadows: shadow,
            radius: BorderRadius.circular(radius),
            child: Container(
            decoration: SmartDecoration(
              color: glass ? const Color(0xB8FAFAFC) : fill.color,
              gradient: fill.gradient,
              border: smartColor(dock.borderColor) == null
                  ? null
                  : Border.all(color: smartColor(dock.borderColor)!),
              borderRadius: BorderRadius.circular(radius),
            ),
            child: glass && !reducedMotion
                ? ClipRRect(
                    // Inside the border, not over its corners.
                    borderRadius: BorderRadius.circular(
                        smartColor(dock.borderColor) == null
                            ? radius
                            : math.max(0, radius - 1)),
                    // The blur only takes what lies behind the dock itself,
                    // so nothing beside it shines in.
                    // The outer step copies that area, the inner one blurs it.
                    child: BackdropFilter(
                      filter: const ui.ColorFilter.matrix(<double>[
                          1.54,
                          -0.54,
                          0,
                          0,
                          0,
                          -0.18,
                          1.36,
                          -0.18,
                          0,
                          0,
                          0,
                          -0.54,
                          1.54,
                          0,
                          0,
                          0,
                          0,
                          0,
                          1,
                          0,
                        ]),
                      child: BackdropFilter(
                        filter: ui.ImageFilter.blur(sigmaX: 20, sigmaY: 20),
                        child: list,
                      ),
                    ),
                  )
                : ClipRRect(
                    borderRadius: BorderRadius.circular(radius), child: list),
          ));
          return bar;
        },
      ),
    );
  }
}
