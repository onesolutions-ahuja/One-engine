// Hand-written rendering for Smart Tabs (`smart_tabs`), matching the web
// runtime (SmartRuntime.jsx SmartTabs + smart.css/smart-ios.css): with no
// background set (the filled soft-fill default is dropped by the web
// renderer) a segmented track rgb(118 118 128 / .12), radius 10, padding
// and gap 2; tabs 44px tall, min-width 120, padding 8x12, radius 10, 16px,
// selected fill #007aff with readable text, unselected #fff. A set
// background paints the shell instead and tabs keep their own fills.
// Horizontal tabs scroll without a scrollbar, with faded chevron arrows
// at an edge that has more tabs; vertical tabs stack full-width with a
// 4px selected left border. Static tabs come from the saved `tabs` list /
// tabCount (default 3, first caption = label); data tabs arrive
// host-resolved as binding.options or binding.rows (label from textSource
// field, id from Id/id), capped only by a set tabCount (1..20); with
// tabCount unset every data tab shows and the bar scrolls, with
// "No matching records" when a data source resolves empty. Selection:
// binding.value wins (an unmatched value, e.g. "*", selects none), then a
// tapped tab, then defaultValue naming a caption (a formula default with
// no resolved displayText selects none while loading), then tabIndex
// (zero-based, -1 = none). A tap fires binding.onChange(identifier) and
// the saved change callback with {index, value, record} like the web.
// Per-item disabled arrives as row['disabled'] (itemDisabledWhen resolved
// by the host). The generator never overwrites this file.

import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_types.dart';

part 'smart_tabs.props.g.dart';

/// Smart Tabs (`smart_tabs`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_tabs.props.g.dart; see README.md for the full API.
class SmartTabs extends SmartTabsProps {
  const SmartTabs({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.borderWidth,
    super.fontFamily,
    super.opacity,
    super.padding,
    super.textColor,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.collectionFormula,
    super.contextApiName,
    super.defaultValue,
    super.headerBold,
    super.height,
    super.itemDisabledWhen,
    super.labelAlignment,
    super.labelColor,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.selectedTabColor,
    super.selectedTextColor,
    super.shadow,
    super.tabColor,
    super.tabCount,
    super.tabHeight,
    super.tabIndex,
    super.tabOrientation,
    super.tabWidth,
    super.tabs,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartTabsView(tabs: this, bound: bound)),
    );
  }
}

class _TabItem {
  const _TabItem(
      {required this.label, this.id, this.record, this.disabled = false});
  final String label;
  final Object? id;
  final Map<String, Object?>? record;
  final bool disabled;
}

double _luminance(Color color) {
  double channel(double value) => value <= 0.04045
      ? value / 12.92
      : math.pow((value + 0.055) / 1.055, 2.4).toDouble();
  return channel(color.r) * 0.2126 +
      channel(color.g) * 0.7152 +
      channel(color.b) * 0.0722;
}

double _contrast(Color a, Color b) {
  final double la = _luminance(a), lb = _luminance(b);
  return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05);
}

/// Web selectedTabText: explicit colour, else white or near-black by fill.
Color _selectedText(Color fill, String? explicit) =>
    smartColor(explicit) ??
    (_luminance(fill) > 0.45
        ? const Color(0xFF1D1D1F)
        : const Color(0xFFFFFFFF));

/// Web readableText: preferred colour when contrast >= 3, else readable.
Color _readableText(Color fill, String? preferred) {
  final Color? own = smartColor(preferred);
  if (own != null && _contrast(fill, own) >= 3) return own;
  return _contrast(fill, const Color(0xFFFFFFFF)) >=
          _contrast(fill, const Color(0xFF1D1D1F))
      ? const Color(0xFFFFFFFF)
      : const Color(0xFF1D1D1F);
}

class _SmartTabsView extends StatefulWidget {
  const _SmartTabsView({required this.tabs, required this.bound});
  final SmartTabs tabs;
  final SmartBinding bound;
  @override
  State<_SmartTabsView> createState() => _SmartTabsViewState();
}

class _SmartTabsViewState extends State<_SmartTabsView> {
  final ScrollController _scroller = ScrollController();
  String? _pickedKey;
  int? _pressed;
  int? _focused;
  bool _edgeLeft = false;
  bool _edgeRight = false;

  @override
  void initState() {
    super.initState();
    _scroller.addListener(_updateEdges);
  }

  @override
  void dispose() {
    _scroller.dispose();
    super.dispose();
  }

  void _updateEdges() {
    if (!_scroller.hasClients) return;
    final ScrollPosition position = _scroller.position;
    final bool left = position.pixels > 2;
    final bool right = position.pixels + position.viewportDimension <
        position.maxScrollExtent + position.viewportDimension - 2;
    if (left != _edgeLeft || right != _edgeRight) {
      setState(() {
        _edgeLeft = left;
        _edgeRight = right;
      });
    }
  }

  @override
  void didUpdateWidget(_SmartTabsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.tabs.tabIndex != widget.tabs.tabIndex ||
        oldWidget.tabs.defaultValue != widget.tabs.defaultValue) {
      _pickedKey = null;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _updateEdges());
  }

  int get _count {
    final Object saved = widget.tabs.tabs;
    final double fallback =
        saved is List ? math.max(1, saved.length).toDouble() : 3;
    return smartNumber(widget.tabs.tabCount, fallback, minimum: 1, maximum: 20)
        .floor();
  }

  // Data tabs are capped only when tabCount was actually set; unset
  // shows/scrolls all of them (the static default of 3 must not cut a
  // category list down to three).
  int? get _dataCap => smartNumberIsTyped(widget.tabs.tabCount) ? _count : null;

  String _rowLabel(Map<String, Object?> row) {
    final String? resolved = smartRowPropertyText(row, 'textSource');
    if (resolved != null) return resolved;
    final String source = widget.tabs.textSource.trim();
    final RegExpMatch? field =
        RegExp(r'^=?\s*@?(?:[A-Za-z][A-Za-z0-9_]*\.)*([A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(source);
    if (field != null && row.containsKey(field.group(1))) {
      return row[field.group(1)]?.toString() ?? '';
    }
    final Object? label = row['label'] ?? row['Name'] ?? row['name'];
    return label?.toString() ?? '';
  }

  bool get _isData =>
      widget.bound.options != null ||
      widget.bound.rows != null ||
      (widget.tabs.objectApiName.isNotEmpty &&
          widget.tabs.textSource.isNotEmpty) ||
      widget.tabs.collectionFormula.isNotEmpty;

  List<_TabItem> get _items {
    final SmartBinding bound = widget.bound;
    if (bound.options != null) {
      return [
        for (final SmartOption option
            in bound.options!.take(_dataCap ?? bound.options!.length))
          _TabItem(
            label: option.label,
            id: option.value,
            record: option.record,
            disabled: option.disabled,
          ),
      ];
    }
    if (bound.rows != null) {
      return [
        for (final Map<String, Object?>? row
            in bound.rows!.take(_dataCap ?? bound.rows!.length))
          if (row != null)
            _TabItem(
              label: _rowLabel(row),
              id: row['Id'] ?? row['id'] ?? row['value'],
              record: row,
              disabled: row['disabled'] == true ||
                  row['disabled'] == 'true' ||
                  smartHasRowProperty(row, 'itemDisabledWhen') &&
                      smartRowPropertyTruth(row, 'itemDisabledWhen'),
            ),
      ];
    }
    if (_isData) return const [];
    final Object saved = widget.tabs.tabs;
    return [
      for (int index = 0; index < _count; index++)
        () {
          final Object? entry =
              saved is List && index < saved.length ? saved[index] : null;
          if (entry is Map) {
            final Map<String, Object?> map = entry.cast<String, Object?>();
            return _TabItem(
              label: (map['label'] ?? '').toString(),
              id: map['id'] ?? map['value'] ?? 'static-tab-$index',
            );
          }
          final String label = entry?.toString() ??
              (index == 0 &&
                      (widget.tabs.label?.isNotEmpty ?? false) &&
                      !widget.tabs.label!.startsWith('@')
                  ? widget.tabs.label!
                  : 'Tab ${index + 1}');
          return _TabItem(label: label, id: 'static-tab-$index');
        }(),
    ];
  }

  int get _configuredIndex {
    final Object raw = widget.tabs.tabIndex;
    final double? value = raw is num
        ? raw.toDouble()
        : raw is String && raw.trim().isNotEmpty
            ? double.tryParse(raw.trim())
            : null;
    if (value == null || value != value.truncateToDouble()) return 0;
    return value >= 0 || value == -1 ? value.toInt() : 0;
  }

  int _selectedIndex(List<_TabItem> items) {
    if (items.isEmpty) return -1;
    final Object? boundValue = widget.bound.value;
    if (boundValue != null && boundValue.toString().isNotEmpty) {
      for (int index = 0; index < items.length; index++) {
        if (items[index].id?.toString() == boundValue.toString() ||
            items[index].label == boundValue.toString() ||
            (boundValue is num && boundValue.toInt() == index)) {
          return index;
        }
      }
      return -1;
    }
    if (_pickedKey != null) {
      for (int index = 0; index < items.length; index++) {
        if ('${items[index].id}|$index' == _pickedKey) return index;
      }
    }
    final String defaultValue = widget.tabs.defaultValue.trim();
    if (defaultValue.isNotEmpty) {
      final String caption = defaultValue.startsWith('=')
          ? (widget.bound.displayText ?? '').trim().toLowerCase()
          : defaultValue.toLowerCase();
      if (caption.isEmpty) return -1;
      for (int index = 0; index < items.length; index++) {
        if (items[index].label.trim().toLowerCase() == caption) return index;
      }
      return -1;
    }
    final int configured = _configuredIndex;
    return configured < 0 ? -1 : math.min(configured, items.length - 1);
  }

  @override
  Widget build(BuildContext context) {
    final SmartTabs tabs = widget.tabs;
    final bool vertical = tabs.tabOrientation == 'vertical';
    final bool wholeDisabled = widget.bound.disabled == true;
    final List<_TabItem> items = _items;
    final int selected = _selectedIndex(items);
    // The filled soft-fill default is dropped by the web renderer, which
    // is exactly the segmented look; any other set background paints the
    // shell and keeps designed tab fills.
    final bool segmented = tabs.backgroundColor.isEmpty ||
        tabs.backgroundColor == 'rgba(118, 118, 128, 0.12)';
    final shellFill = segmented
        ? (color: null, gradient: null)
        : smartFill(tabs.backgroundColor);
    final selectedFill = smartFill(tabs.selectedTabColor);
    final Color selectedColor = selectedFill.color ??
        (selectedFill.gradient is LinearGradient
            ? (selectedFill.gradient! as LinearGradient).colors.first
            : const Color(0xFF007AFF));
    final fill = smartFill(tabs.tabColor);
    final Color tabColor = fill.color ?? const Color(0xFFFFFFFF);
    // On a page the saved Background fills every tab, the selected one too.
    final Color? pageFill = smartPageFill(tabs.backgroundColor);
    final double radius = smartNumber(tabs.radius, 10);
    final double fontSize = smartNumber(tabs.textSize, 16);
    final double tabHeight = smartNumber(tabs.tabHeight, 44);
    final double tabWidth = smartNumber(tabs.tabWidth, 120);
    final bool reducedMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    WidgetsBinding.instance.addPostFrameCallback((_) => _updateEdges());

    Widget tabWidget(int index, double viewportHeight) {
      final _TabItem item = items[index];
      final bool isSelected = index == selected;
      final bool disabled = wholeDisabled || item.disabled;
      final Color background =
          pageFill ?? (isSelected ? selectedColor : tabColor);
      // Page appearance textColor (colour !important) overrides the
      // selected/unselected inline colours.
      final Color tabTextColor = smartColor(tabs.textColor) ??
          (isSelected
              ? _selectedText(selectedColor, tabs.selectedTextColor)
              : _readableText(tabColor, tabs.labelColor));
      final Color borderColor = smartColor(tabs.borderColor) ??
          (segmented ? const Color(0x00000000) : const Color(0xFFC9D7E5));
      Widget content = Container(
        constraints: BoxConstraints(
          minWidth: vertical ? 0 : tabWidth,
          maxWidth: !vertical && tabs.wrapText ? tabWidth : double.infinity,
          minHeight: vertical ? tabHeight : 0,
          maxHeight: vertical ? double.infinity : viewportHeight,
        ),
        width: vertical
            ? double.infinity
            : tabs.wrapText
                ? tabWidth
                : null,
        height: vertical ? null : math.min(tabHeight, viewportHeight),
        alignment: vertical
            ? null
            : switch (tabs.labelAlignment) {
                'left' => Alignment.centerLeft,
                'right' => Alignment.centerRight,
                _ => Alignment.center,
              },
        padding: smartAppearanceNumber(tabs.padding, 0, 128) == null
            ? const EdgeInsets.symmetric(horizontal: 12, vertical: 8)
            : EdgeInsets.all(smartAppearanceNumber(tabs.padding, 0, 128)!),
        decoration: SmartDecoration(
          color:
              isSelected && selectedFill.gradient != null ? null : background,
          gradient: isSelected ? selectedFill.gradient : fill.gradient,
          border: Border.all(
              color: borderColor,
              width: smartAppearanceNumber(tabs.borderWidth, 0, 24) ?? 1),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: smartPageShadow(tabs.shadow),
        ),
        child: Stack(
          children: [
            if (vertical)
              Positioned(
                left: 0,
                top: 0,
                bottom: 0,
                width: 4,
                child: ColoredBox(
                  color: isSelected ? selectedColor : const Color(0x00000000),
                ),
              ),
            Padding(
              // The edge is 4 wide where the other sides are 1.
              padding: EdgeInsets.only(left: vertical ? 3 : 0),
              child: Align(
              alignment: switch (tabs.labelAlignment) {
                'left' => Alignment.centerLeft,
                'right' => Alignment.centerRight,
                _ => Alignment.center,
              },
              widthFactor: vertical || tabs.wrapText ? null : 1,
              child: WebText(
                item.label,
                breakWords: true,
                textAlign: smartTextAlign(tabs.labelAlignment),
                maxLines: tabs.wrapText ? null : 1,
                softWrap: tabs.wrapText,
                overflow:
                    tabs.wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
                style: smartTextStyle(
                  fontSize: fontSize,
                  color: tabTextColor,
                  fontFamily: smartFontFamily(tabs.fontFamily),
                  fontWeight:
                      // Unset is the style sheet's medium weight.
                      switch (tabs.headerBold) {
                    true => FontWeight.w700,
                    false => FontWeight.w400,
                    null => FontWeight.w500,
                  },
                  height: tabs.wrapText ? 1.15 : 1.5,
                ),
              ),
            ),
            ),
          ],
        ),
      );
      if (_focused == index && !disabled) {
        content = DecoratedBox(
          position: DecorationPosition.foreground,
          decoration: SmartDecoration(
            border: Border.all(color: const Color(0x73007AFF), width: 3),
            borderRadius: BorderRadius.circular(radius),
          ),
          child: content,
        );
      }
      if (smartAppearanceOpacity(tabs.opacity) != null) {
        content = Opacity(
            opacity: smartAppearanceOpacity(tabs.opacity)!, child: content);
      }
      content = AnimatedScale(
        scale: _pressed == index && !disabled && !reducedMotion ? 0.96 : 1,
        duration: const Duration(milliseconds: 180),
        curve: const Cubic(0.2, 0.8, 0.2, 1),
        child: content,
      );
      void tap() {
        if (disabled) return;
        if (widget.bound.value == null) {
          setState(() => _pickedKey = '${item.id}|$index');
        }
        final Object? identifier = item.id ?? index;
        final Map<String, Object?> pick = <String, Object?>{
          'index': index,
          'value': item.record != null ? identifier.toString() : identifier,
          'record': item.record ??
              <String, Object?>{
                'Id': identifier.toString(),
                'Name': item.label
              },
        };
        widget.bound.onPick?.call(pick);
        widget.bound.onChange?.call(identifier);
        tabs.onChange?.call(pick);
      }

      return Semantics(
        button: true,
        selected: isSelected,
        enabled: !disabled,
        label: item.label,
        onTap: disabled ? null : tap,
        child: Focus(
          onFocusChange: (bool focused) =>
              setState(() => _focused = focused ? index : null),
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
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: disabled ? null : tap,
              onTapDown: (_) => setState(() => _pressed = index),
              onTapUp: (_) => setState(() => _pressed = null),
              onTapCancel: () => setState(() => _pressed = null),
              child: content,
            ),
          ),
        ),
      );
    }

    Widget arrow(bool left) {
      final String fade = !segmented &&
              tabs.backgroundColor != 'transparent' &&
              !tabs.backgroundColor.startsWith('linear-gradient')
          ? tabs.backgroundColor
          : '';
      final Color? fadeColor = smartColor(fade);
      return Positioned(
        left: left ? 0 : null,
        right: left ? null : 0,
        top: 0,
        bottom: 0,
        width: 44,
        child: Semantics(
          button: true,
          label: left ? 'More tabs left' : 'More tabs right',
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () {
              if (!_scroller.hasClients) return;
              final double amount =
                  math.max(120, _scroller.position.viewportDimension * 0.7);
              _scroller.animateTo(
                (_scroller.offset + (left ? -amount : amount))
                    .clamp(0, _scroller.position.maxScrollExtent),
                duration: const Duration(milliseconds: 300),
                curve: Curves.easeOut,
              );
            },
            child: Container(
              padding: EdgeInsets.only(left: left ? 6 : 0, right: left ? 0 : 6),
              alignment: left ? Alignment.centerLeft : Alignment.centerRight,
              decoration: fadeColor == null
                  ? null
                  : SmartDecoration(
                      gradient: LinearGradient(
                        begin:
                            left ? Alignment.centerLeft : Alignment.centerRight,
                        end:
                            left ? Alignment.centerRight : Alignment.centerLeft,
                        colors: [fadeColor, fadeColor.withValues(alpha: 0)],
                        stops: const [0.55, 1],
                      ),
                    ),
              child: Container(
                width: 28,
                height: 28,
                decoration: const SmartDecoration(
                  color: Color(0xFFFFFFFF),
                  shape: BoxShape.circle,
                  boxShadow: [
                    BoxShadow(
                        color: Color(0x2E000000),
                        offset: Offset(0, 1),
                        blurRadius: 3),
                    BoxShadow(color: Color(0x0F000000), spreadRadius: 0.5),
                  ],
                ),
                child: CustomPaint(painter: _ChevronPainter(left: left)),
              ),
            ),
          ),
        ),
      );
    }

    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: 'Tabs',
      child: LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double viewportHeight =
              constraints.hasBoundedHeight ? constraints.maxHeight : tabHeight;
          Widget body;
          if (items.isEmpty) {
            body = _isData
                ? Align(
                    alignment: Alignment.centerLeft,
                    child: Padding(
                      padding: EdgeInsets.all(segmented ? 2 : 0),
                      child: WebText(
                        'No matching records',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: smartTextStyle(
                            fontSize: 16, color: const Color(0xFF1D1D1F)),
                      ),
                    ),
                  )
                : const SizedBox.expand();
          } else {
            Widget list(ScrollController controller) =>
                ListView.builder(
              controller: controller,
              scrollDirection: vertical ? Axis.vertical : Axis.horizontal,
              padding: segmented ? const EdgeInsets.all(2) : EdgeInsets.zero,
              itemCount: items.length,
              itemBuilder: (BuildContext context, int index) => Padding(
                padding: EdgeInsets.only(
                  right: !vertical && index < items.length - 1 ? 2 : 0,
                  bottom: vertical && index < items.length - 1 ? 2 : 0,
                ),
                child: vertical
                    ? tabWidget(index, viewportHeight)
                    : Align(
                        alignment: Alignment.center,
                        child: tabWidget(index,
                            math.max(0, viewportHeight - (segmented ? 4 : 0))),
                      ),
              ),
            );
            body = vertical
                ? SmartScrollArea(
                    builder: (BuildContext context,
                            ScrollController controller) =>
                        list(controller),
                  )
                : list(_scroller);
          }
          final Widget shell = DecoratedBox(
            decoration: SmartDecoration(
              color: segmented ? const Color(0x1F767680) : shellFill.color,
              gradient: segmented ? null : shellFill.gradient,
              borderRadius: segmented ? BorderRadius.circular(10) : null,
            ),
            child: ClipRRect(
              borderRadius:
                  segmented ? BorderRadius.circular(10) : BorderRadius.zero,
              child: body,
            ),
          );
          if (vertical || items.isEmpty) return shell;
          return Stack(
            children: [
              Positioned.fill(child: shell),
              if (_edgeLeft) arrow(true),
              if (_edgeRight) arrow(false),
            ],
          );
        },
      ),
    );
  }
}

class _ChevronPainter extends CustomPainter {
  const _ChevronPainter({required this.left});
  static const double _unit = 14 / 24;
  final bool left;
  @override
  void paint(Canvas canvas, Size size) {
    final Paint paint = Paint()
      ..color = const Color(0xFF3C3C43)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6 * _unit
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    // The web arrow: M9 5l7 7-7 7 (M15 5l-7 7 7 7) in a 24 box shown at 14.
    final double cx = size.width / 2, cy = size.height / 2;
    final double side = left ? -1 : 1;
    final Path path = Path()
      ..moveTo(cx - side * 3 * _unit, cy - 7 * _unit)
      ..lineTo(cx + side * 4 * _unit, cy)
      ..lineTo(cx - side * 3 * _unit, cy + 7 * _unit);
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(_ChevronPainter oldDelegate) => oldDelegate.left != left;
}
