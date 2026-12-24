// Hand-written rendering for Smart MultiPage (`smart_multipage`),
// matching the web runtime (smart_multipage/SmartComponent.jsx + css,
// multiPageModel.js): column, white, tab bar (Segmented default, Pills,
// Tabs), only the open page rendered filling the page area. The
// generator never overwrites this file; generated properties live in
// smart_multipage.props.g.dart. multiPageVisible/multiPageActive arrive
// host-resolved (plain page keys); a formula string starting with '='
// is unresolved and shows every page / the first, like web loading.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_multipage_page.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_multipage.props.g.dart';

/// Smart MultiPage (`smart_multipage`), matching the web runtime.
class SmartMultipage extends SmartMultipageProps {
  const SmartMultipage({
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
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      // The published MultiPage has no Show when: it always draws.
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartMultipageView(multipage: this, bound: bound),
          canHide: false),
    );
  }
}

class _SmartMultipageView extends StatefulWidget {
  const _SmartMultipageView({required this.multipage, required this.bound});

  final SmartMultipage multipage;
  final SmartBinding bound;

  @override
  State<_SmartMultipageView> createState() => _SmartMultipageViewState();
}

class _SmartMultipageViewState extends State<_SmartMultipageView> {
  String? _picked;
  // The asked-for tab that a new Active tab value took over from.
  Object? _overruled;

  @override
  void didUpdateWidget(_SmartMultipageView oldWidget) {
    super.didUpdateWidget(oldWidget);
    // A new Active tab value takes over from a tapped tab (web).
    final String before = oldWidget.multipage.multiPageActive;
    if (before != widget.multipage.multiPageActive) {
      _picked = null;
      // The first answer for this page is not a new value.
      if (before.isNotEmpty && !before.startsWith('=')) {
        _overruled = widget.bound.value;
      }
    }
    if (_overruled != null && widget.bound.value != _overruled) {
      _overruled = null;
    }
  }

  List<SmartMultipagePage> get _allPages {
    final SmartMultipage multipage = widget.multipage;
    if (multipage.pages.isNotEmpty) return multipage.pages;
    return [
      for (int index = 0; index < multipage.children.length; index++)
        SmartMultipagePage(pageKey: '$index', child: multipage.children[index]),
    ];
  }

  List<SmartMultipagePage> get _shownPages {
    final String visible = widget.multipage.multiPageVisible.trim();
    if (visible.isEmpty || visible.startsWith('=')) return _allPages;
    final List<String> keys =
        visible.split(RegExp(r'[,;\n]')).map((String key) => key.trim()).toList();
    return [
      for (final String key in keys)
        ..._allPages.where((SmartMultipagePage page) =>
            page.pageKey.toLowerCase() == key.toLowerCase()),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final SmartMultipage multipage = widget.multipage;
    final List<SmartMultipagePage> shown = _shownPages;
    SmartMultipagePage? open;
    // Bound value (active page key) wins over a tapped tab: controlled,
    // until the Active tab setting itself gives another page.
    final String? boundActive =
        _overruled == null ? widget.bound.value?.toString() : null;
    for (final String? wanted in [
      boundActive,
      if (boundActive == null) _picked,
      multipage.multiPageActive.trim().startsWith('=')
          ? null
          : multipage.multiPageActive.trim(),
    ]) {
      if (wanted == null || wanted.isEmpty) continue;
      for (final SmartMultipagePage page in shown) {
        if (page.pageKey.toLowerCase() == wanted.toLowerCase()) open = page;
      }
      if (open != null) break;
    }
    open ??= shown.isEmpty ? null : shown.first;

    final String style = const ['Tabs', 'Pills', 'Segmented']
            .contains(multipage.multiPageTabStyle)
        ? multipage.multiPageTabStyle
        : 'Segmented';
    final String align = _pick(multipage.multiPageTabAlign,
        const ['Center', 'Left', 'Right', 'Stretch'], 'center');
    final String size = _pick(multipage.multiPageTabSize,
        const ['Small', 'Medium', 'Large'], 'medium');
    final String shape = _pick(multipage.multiPageTabShape,
        const ['Rounded', 'Pill', 'Square'], 'rounded');
    final double fontSize =
        switch (size) { 'small' => 12, 'large' => 15, _ => 13 };
    final EdgeInsets tabPadding = switch (size) {
      'small' => const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      'large' => const EdgeInsets.symmetric(horizontal: 22, vertical: 9),
      _ => const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
    };
    final double trackRadius = shape == 'pill'
        ? 999
        : shape == 'square'
            ? 4
            : 9;
    final double tabRadius = shape == 'pill'
        ? 999
        : shape == 'square'
            ? 3
            : 7;

    Widget tab(SmartMultipagePage page) {
      final bool active = page.pageKey == open?.pageKey;
      final Color textColor = style == 'Pills' && active
          ? const Color(0xFFFFFFFF)
          : style == 'Tabs' && active
              ? const Color(0xFF0A84FF)
              : active
                  ? const Color(0xFF1C1C1E)
                  : const Color(0xFF3A3A3C);
      final Color iconColor = smartColor(active
              ? multipage.multiPageSelectedIconColor
              : multipage.multiPageIconColor) ??
          textColor;
      Widget content = Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (page.icon.isNotEmpty) ...[
            SizedBox(
              width: fontSize * 1.25,
              height: fontSize * 1.25,
              child: SmartIconGlyph(iconId: page.icon, color: iconColor),
            ),
            const SizedBox(width: 6),
          ],
          Flexible(
            child: WebText(
              page.label ?? page.pageKey,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: smartTextStyle(
                fontSize: fontSize,
                color: textColor,
                fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                height: 1.5,
              ),
            ),
          ),
        ],
      );
      content = Container(
        constraints: const BoxConstraints(minWidth: 72),
        padding: tabPadding,
        decoration: SmartDecoration(
          color: style == 'Segmented' && active
              ? const Color(0xFFFFFFFF)
              : style == 'Pills' && active
                  ? const Color(0xFF0A84FF)
                  : null,
          borderRadius: BorderRadius.circular(tabRadius),
          border: style == 'Tabs'
              ? Border(
                  bottom: BorderSide(
                      color: active
                          ? const Color(0xFF0A84FF)
                          : const Color(0x00000000),
                      width: 2))
              : null,
          boxShadow: style == 'Segmented' && active
              ? const [
                  BoxShadow(
                      color: Color(0x1F000000),
                      offset: Offset(0, 1),
                      blurRadius: 3)
                ]
              : null,
        ),
        child: content,
      );
      if (align == 'stretch') content = Expanded(child: content);
      return Semantics(
        button: true,
        selected: active,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: widget.bound.disabled == true
                ? null
                : () {
                    if (widget.bound.value == null || _overruled != null) {
                      setState(() => _picked = page.pageKey);
                    }
                    widget.bound.onChange?.call(page.pageKey);
                    multipage.onChange?.call(page.pageKey);
                  },
            child: content,
          ),
        ),
      );
    }

    final Widget tabBar = Padding(
      padding: style == 'Tabs'
          ? const EdgeInsets.symmetric(horizontal: 6)
          : const EdgeInsets.fromLTRB(10, 8, 10, 6),
      child: Align(
        alignment: switch (align) {
          'left' => Alignment.centerLeft,
          'right' => Alignment.centerRight,
          _ => Alignment.center,
        },
        child: Container(
          padding:
              style == 'Segmented' ? const EdgeInsets.all(3) : EdgeInsets.zero,
          decoration: SmartDecoration(
            color: style == 'Segmented' ? const Color(0x1F767680) : null,
            borderRadius: BorderRadius.circular(trackRadius),
            border: style == 'Tabs'
                ? const Border(bottom: BorderSide(color: Color(0xFFDBE3EC)))
                : null,
          ),
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              mainAxisSize:
                  align == 'stretch' ? MainAxisSize.max : MainAxisSize.min,
              children: [
                for (int index = 0; index < shown.length; index++) ...[
                  if (index > 0)
                    SizedBox(
                        width: style == 'Pills'
                            ? 6
                            : style == 'Tabs'
                                ? 4
                                : 2),
                  tab(shown[index]),
                ],
              ],
            ),
          ),
        ),
      ),
    );

    final double edge = smartColor(multipage.borderColor) == null ? 0 : 1;
    return DecoratedBox(
      decoration: SmartDecoration(
        color: smartColor(multipage.backgroundColor) ?? const Color(0xFFFFFFFF),
        border: smartColor(multipage.borderColor) == null
            ? null
            : Border.all(color: smartColor(multipage.borderColor)!),
        borderRadius: BorderRadius.circular(smartNumber(multipage.radius, 12)),
        boxShadow: smartShadow(multipage.shadow),
      ),
      child: Padding(
        // The line takes its room: the pages start inside it.
        padding: EdgeInsets.all(edge),
        child: ClipRRect(
        borderRadius: BorderRadius.circular(
            math.max(0, smartNumber(multipage.radius, 12) - edge)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (multipage.multiPageTabBar) tabBar,
            Expanded(
              child: open == null
                  ? Center(
                      child: WebText(
                        multipage.multiPageEmptyText,
                        style: smartTextStyle(
                            fontSize: 13, color: const Color(0xFF64748B)),
                      ),
                    )
                  : open.child,
            ),
          ],
        ),
        ),
      ),
    );
  }

  String _pick(String value, List<String> choices, String fallback) {
    for (final String choice in choices) {
      if (choice.toLowerCase() == value.trim().toLowerCase()) {
        return choice.toLowerCase();
      }
    }
    return fallback;
  }
}
