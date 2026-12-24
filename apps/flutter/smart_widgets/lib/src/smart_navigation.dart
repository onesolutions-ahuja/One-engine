// Hand-written rendering for Smart Navigation Bar (`smart_navigation`),
// matching the web runtime (SmartRuntime.jsx smart_navigation branch +
// smart.css/smart-ios.css): a nowrap scrolling row (or column) of items,
// gap 6, each a 34px-min pill (padding 8x12, hairline border, radius 10,
// 16px text) with an optional 22px image before the label. Items arrive
// host-resolved: binding.options, else binding.rows (label/imageSrc per
// row), else one item from binding.record/displayText when textSource is
// set; with no items the bar is empty, exactly like the web. The web draws
// no selected state here (selectedTabColor is a Tabs-only default), so a
// bound value only marks semantics selected. A tap fires binding.onTap and
// the saved change callback with the item (web fire('click', item); the
// declared event is `change`). The generator never overwrites this file.


import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_types.dart';

part 'smart_navigation.props.g.dart';

/// Smart Navigation Bar (`smart_navigation`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_navigation.props.g.dart; see README.md for the full API.
class SmartNavigation extends SmartNavigationProps {
  const SmartNavigation({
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
    super.contextApiName,
    super.headerBold,
    super.height,
    super.imageBackgroundColor,
    super.imageBorderColor,
    super.imageFill,
    super.imageHeight,
    super.imageSource,
    super.imageWidth,
    super.labelAlignment,
    super.labelColor,
    super.navigationDirection,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.selectedTabColor,
    super.selectedTextColor,
    super.shadow,
    super.shapeId,
    super.tabWidth,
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
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartNavigationView(nav: this, bound: bound)),
    );
  }
}

class _NavItem {
  const _NavItem(
      {required this.label,
      required this.payload,
      this.imageSrc = '',
      this.keyValue});
  final String label;
  final Object? payload;
  final String imageSrc;
  final Object? keyValue;
}

class _SmartNavigationView extends StatefulWidget {
  const _SmartNavigationView({required this.nav, required this.bound});
  final SmartNavigation nav;
  final SmartBinding bound;
  @override
  State<_SmartNavigationView> createState() => _SmartNavigationViewState();
}

class _SmartNavigationViewState extends State<_SmartNavigationView> {
  int? _pressed;
  int? _focused;

  String _fieldLabel(Map<String, Object?> row) {
    final Object? own = row['label'];
    if (own is String && own.isNotEmpty) return own;
    final String? resolved = smartRowPropertyText(row, 'textSource');
    if (resolved != null) return resolved;
    final String source = widget.nav.textSource.trim();
    final RegExpMatch? field =
        RegExp(r'^=?\s*@?(?:[A-Za-z][A-Za-z0-9_]*\.)*([A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(source);
    if (field != null && row.containsKey(field.group(1))) {
      return row[field.group(1)]?.toString() ?? '';
    }
    for (final String key in const ['Name', 'name', 'title', 'id', 'Id']) {
      final Object? value = row[key];
      if (value != null && value.toString().isNotEmpty) return value.toString();
    }
    return '';
  }

  List<_NavItem> get _items {
    final SmartBinding bound = widget.bound;
    if ((bound.rows == null || bound.rows!.isEmpty) &&
        bound.options != null &&
        bound.options!.isNotEmpty) {
      return [
        for (final SmartOption option in bound.options!)
          _NavItem(
            label: option.label,
            payload: <String, Object?>{
              'value': option.value,
              'label': option.label
            },
            keyValue: option.value,
          ),
      ];
    }
    if (bound.rows != null && bound.rows!.isNotEmpty) {
      return [
        for (final Map<String, Object?>? row in bound.rows!)
          if (row != null)
            _NavItem(
              label: _fieldLabel(row),
              payload: row,
              imageSrc: (row['imageSrc'] ?? row['imageUrl'] ?? '').toString(),
              keyValue: row['Id'] ?? row['id'] ?? row['value'],
            ),
      ];
    }
    if (widget.nav.textSource.isNotEmpty || bound.record != null) {
      final Map<String, Object?> record = bound.record ?? const {};
      final String source = widget.nav.textSource.trim();
      final String label = bound.displayText ??
          (record.isNotEmpty
              ? _fieldLabel(record)
              : source.startsWith('=') || source.startsWith('@')
                  ? ''
                  : source);
      final String image = widget.nav.imageSource.trim();
      return [
        _NavItem(
          label: label,
          payload: bound.record ?? <String, Object?>{'label': label},
          imageSrc: image.startsWith('=') || image.startsWith('@') ? '' : image,
          keyValue: record['Id'] ?? record['id'],
        ),
      ];
    }
    return const [];
  }

  ImageProvider? _provider(String src) =>
      smartImageProvider(src, SmartAssetsScope.maybeOf(context));

  @override
  Widget build(BuildContext context) {
    final SmartNavigation nav = widget.nav;
    final bool vertical = nav.navigationDirection == 'vertical';
    final bool disabled = widget.bound.disabled == true;
    final List<_NavItem> items = _items;
    final fill = smartFill(nav.backgroundColor);
    final Color textColor =
        smartColor(nav.labelColor) ?? const Color(0xFF000000);
    final double fontSize = smartNumber(nav.textSize, 16);
    final double radius = smartNumber(nav.radius, 10);
    final bool reducedMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;

    Widget itemWidget(int index) {
      final _NavItem item = items[index];
      final bool selected = widget.bound.value != null &&
          (widget.bound.value.toString() == item.keyValue?.toString() ||
              widget.bound.value.toString() == item.label);
      final ImageProvider? image =
          item.imageSrc.isEmpty ? null : _provider(item.imageSrc);
      final Widget labelText = WebText(
        item.label,
        breakWords: true,
        maxLines: nav.wrapText ? null : 1,
        softWrap: nav.wrapText,
        overflow: nav.wrapText ? TextOverflow.clip : TextOverflow.ellipsis,
        style: smartTextStyle(
          fontSize: fontSize,
          color: textColor,
          fontWeight: switch (nav.headerBold) {
            true => FontWeight.w700,
            false => FontWeight.w400,
            null => FontWeight.w500,
          },
          height: nav.wrapText ? 1.15 : 1.5,
        ),
      );
      Widget content = Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (image != null) ...[
            Container(
              width: smartNumber(nav.imageWidth, 22, minimum: 8, maximum: 200),
              height:
                  smartNumber(nav.imageHeight, 22, minimum: 8, maximum: 200),
              decoration: SmartDecoration(
                color: smartColor(nav.imageBackgroundColor),
                border: smartColor(nav.imageBorderColor) == null
                    ? null
                    : Border.all(color: smartColor(nav.imageBorderColor)!),
              ),
              child: Image(
                image: image,
                fit: switch (nav.imageFill) {
                  'fit' => BoxFit.contain,
                  'stretch' => BoxFit.fill,
                  _ => BoxFit.cover,
                },
                errorBuilder: (_, __, ___) => const SizedBox.shrink(),
              ),
            ),
            const SizedBox(width: 6),
          ],
          if (nav.wrapText) Flexible(child: labelText) else labelText,
        ],
      );
      content = Container(
        // One line is always 32 high; wrapped text may grow.
        height: nav.wrapText ? null : 32,
        constraints: BoxConstraints(
          minHeight: 32,
          maxWidth:
              nav.wrapText ? smartNumber(nav.tabWidth, 140) : double.infinity,
        ),
        width: nav.wrapText ? smartNumber(nav.tabWidth, 140) : null,
        padding: EdgeInsets.symmetric(
            horizontal: 12, vertical: nav.wrapText ? 8 : 0),
        decoration: SmartDecoration(
          color: fill.color ?? const Color(0xD1FFFFFF),
          gradient: fill.gradient,
          border: Border.all(
              color: smartColor(nav.borderColor) ?? const Color(0x243C3C43)),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: smartPageShadow(nav.shadow),
        ),
        child: content,
      );
      if (_focused == index && !disabled) {
        content = DecoratedBox(
          decoration: SmartDecoration(
            border: Border.all(color: const Color(0x73007AFF), width: 3),
            borderRadius: BorderRadius.circular(radius + 2),
          ),
          child: content,
        );
      }
      content = AnimatedScale(
        scale: _pressed == index && !disabled && !reducedMotion ? 0.96 : 1,
        duration: const Duration(milliseconds: 180),
        curve: const Cubic(0.2, 0.8, 0.2, 1),
        child: content,
      );
      void tap() {
        if (disabled) return;
        widget.bound.onTap?.call(item.payload);
        nav.onChange?.call(item.payload);
      }

      return Align(
        alignment: vertical ? Alignment.centerLeft : Alignment.topLeft,
        child: Semantics(
          button: true,
          selected: selected,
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
        ),
      );
    }

    if (items.isEmpty) return const SizedBox.expand();
    if (!vertical) {
      return SmartSideScroll(
        thin: true,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            for (int index = 0; index < items.length; index++)
              Padding(
                padding:
                    EdgeInsets.only(right: index < items.length - 1 ? 6 : 0),
                child: itemWidget(index),
              ),
          ],
        ),
      );
    }
    return SmartScrollArea(
      thin: true,
      builder: (BuildContext context, ScrollController controller) =>
          ListView.builder(
        controller: controller,
        padding: EdgeInsets.zero,
        itemCount: items.length,
        itemBuilder: (BuildContext context, int index) => Padding(
          padding: EdgeInsets.only(bottom: index < items.length - 1 ? 6 : 0),
          child: itemWidget(index),
        ),
      ),
    );
  }
}
