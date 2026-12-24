// Hand-written rendering for Smart Search (`smart_search`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_search/SmartSearch.jsx + SmartComponent.css). The generator
// never overwrites this file; generated properties live in
// smart_search.props.g.dart.
//
// Web truth copied here:
// - A plain search box, no dropdown: magnifier icon left (1em, .75em
//   margin, 55% opacity), input, and a round grey ✕ clear button
//   while there is text. Background #e9e9ee, transparent border,
//   radius 12 fallback, focus ring 3px accent at 35% round the box,
//   placeholder (label, or "Search") in #8e8e93.
// - On Change fires with the trimmed text once it has at least
//   searchMinChars letters (default 3), and once with "" when it
//   drops below, 250ms after the last key, de-duplicated.
// - On Enter fires at once with the trimmed text (barcode scanners);
//   a scanned code (no spaces, contains a digit, 4+ chars) is then
//   cleared for the next scan, typed words stay and publish.
// - Escape clears; the ✕ clears and publishes "" at once.
// - The binding value/displayText seeds the box and an external
//   change replaces it (controlled), while the echo of its own
//   published term never fights typing. Binding onChange receives
//   the published term, onTap the Enter value; the saved onChange /
//   onEnter callbacks fire with the same values.

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_search.props.g.dart';

/// Smart Search (`smart_search`), matching the web runtime in look
/// and behaviour. Constructor properties and defaults are generated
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
    super.fontFamily,
    super.opacity,
    super.padding,
    super.placeholder,
    super.textColor,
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
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartSearchSurface(this, bound)),
    );
  }
}

class _SmartSearchSurface extends StatefulWidget {
  const _SmartSearchSurface(this.component, this.bound);

  final SmartSearch component;
  final SmartBinding bound;

  @override
  State<_SmartSearchSurface> createState() => _SmartSearchSurfaceState();
}

class _SmartSearchSurfaceState extends State<_SmartSearchSurface> {
  late final TextEditingController _controller =
      TextEditingController(text: _externalText(widget.bound) ?? '');
  final FocusNode _focusNode = FocusNode();
  Timer? _timer;
  String _lastFired = '';
  String? _lastExternal;
  bool _focused = false;

  SmartSearch get _component => widget.component;
  SmartBinding get _bound => widget.bound;
  bool get _disabled => _bound.disabled == true || _bound.readonly == true;

  int get _minimum {
    final double value = smartNumber(_component.searchMinChars, 3);
    final int minimum = value.floor();
    return minimum > 0 ? minimum : 3;
  }

  String get _placeholder {
    // Web: placeholder ?? label ?? 'Search'. An unset label is saved
    // as the component type ('smart_search'); never show that.
    final String? placeholder = _component.placeholder;
    if (placeholder != null &&
        placeholder.isNotEmpty &&
        placeholder != 'smart_search') {
      return placeholder;
    }
    final String? label = _component.label;
    return label == null || label.isEmpty || label == 'smart_search'
        ? 'Search'
        : label;
  }

  static String? _externalText(SmartBinding bound) =>
      bound.displayText ?? bound.value?.toString();

  @override
  void initState() {
    super.initState();
    _lastExternal = _externalText(widget.bound);
    _focusNode.addListener(_focusChanged);
  }

  void _focusChanged() {
    if (mounted) setState(() => _focused = _focusNode.hasFocus);
  }

  @override
  void didUpdateWidget(_SmartSearchSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Controlled follow: a host value that is not the echo of our own
    // published term replaces the box (e.g. cleared from an action).
    final String? external = _externalText(widget.bound);
    if (external != _lastExternal) {
      _lastExternal = external;
      if (external != null &&
          external != _lastFired &&
          _controller.text != external) {
        _controller.value = TextEditingValue(
          text: external,
          selection: TextSelection.collapsed(offset: external.length),
        );
        _lastFired = external.trim().length >= _minimum ? external.trim() : '';
      }
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _focusNode.removeListener(_focusChanged);
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _publish(String value) {
    final String term = value.trim().length >= _minimum ? value.trim() : '';
    if (term == _lastFired) return;
    _lastFired = term;
    _bound.onChange?.call(term);
    _component.onChange?.call(term);
  }

  void _typed(String value) {
    setState(() {});
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 250), () => _publish(value));
  }

  void _clear() {
    _timer?.cancel();
    _controller.clear();
    setState(() {});
    _publish('');
  }

  void _enter() {
    _timer?.cancel();
    final String value = _controller.text.trim();
    if (value.isEmpty) return;
    _bound.onTap?.call(value);
    _component.onEnter?.call(value);
    // A scanned code is cleared for the next scan; typed words stay.
    if (RegExp(r'^(?=\S*\d)\S{4,}$').hasMatch(value)) {
      _clear();
    } else {
      _publish(_controller.text);
    }
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (_disabled) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.enter ||
        event.logicalKey == LogicalKeyboardKey.numpadEnter) {
      _enter();
      return KeyEventResult.handled;
    }
    if (event.logicalKey == LogicalKeyboardKey.escape &&
        _controller.text.isNotEmpty) {
      _clear();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final SmartSearch component = _component;
    final double fontSize = smartNumber(component.textSize, 16);
    // Page appearance textColor colours the inner input.
    final Color foreground = smartColor(component.textColor) ??
        const Color(0xFF1D1D1F);
    final Color iconColor =
        smartColor(component.labelColor) ?? const Color(0xFF1D1D1F);
    final fill = smartFill(component.backgroundColor);
    final BorderRadius radius =
        smartShapeRadius(component.shapeId, smartNumber(component.radius, 12));
    final bool hasError = _bound.error != null && _bound.error!.isNotEmpty;
    final Color borderColor = hasError
        ? const Color(0xFFDC2626)
        : smartColor(component.borderColor) ?? const Color(0xFFD1D5DB);

    Widget box = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFE9E9EE),
        gradient: fill.gradient,
        border: Border.all(color: borderColor),
        borderRadius: radius,
        boxShadow: smartShadow(component.shadow),
      ),
      child: Row(
        children: <Widget>[
          SizedBox(width: fontSize * 0.75),
          Opacity(
            opacity: 0.55,
            child: SizedBox(
              width: fontSize,
              height: fontSize,
              child: SmartIconGlyph(iconId: 'search', color: iconColor),
            ),
          ),
          Expanded(
            // On a page the text box itself has a fill: the saved one, else
            // white beside the icon.
            child: Container(
              decoration: SmartDecoration(
                color: component.backgroundColor == '#e9e9ee'
                    ? const Color(0xFFFFFFFF)
                    : smartPageFill(component.backgroundColor) ??
                        const Color(0xFFFFFFFF),
                borderRadius: BorderRadius.circular(
                    smartAppearanceNumber(component.radius, 0, 128) ?? 0),
                boxShadow: smartPageShadow(component.shadow),
              ),
              // Page appearance padding replaces the fixed 0 .6em.
              padding: smartAppearanceNumber(component.padding, 0, 128) ==
                      null
                  ? EdgeInsets.symmetric(horizontal: fontSize * 0.6)
                  : EdgeInsets.all(
                      smartAppearanceNumber(component.padding, 0, 128)!),
              child: Opacity(
                opacity: smartAppearanceOpacity(component.opacity) ?? 1,
                child: Stack(
                fit: StackFit.expand,
                children: <Widget>[
                  if (_controller.text.isEmpty)
                    Align(
                      alignment: switch (component.labelAlignment) {
                        'center' => Alignment.center,
                        'right' => Alignment.centerRight,
                        _ => Alignment.centerLeft,
                      },
                      child: WebText(
                        _placeholder,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        textAlign: smartTextAlign(component.labelAlignment),
                        style: smartTextStyle(
                            height: 1.5,
                            fontSize: fontSize,
                            color: smartPageHint,
                            fontFamily:
                                smartFontFamily(component.fontFamily)),
                      ),
                    ),
                  Align(
                    alignment: Alignment.center,
                    child: smartInputLine(
                      context,
                      smartTextStyle(
                          fontSize: fontSize, color: foreground, height: 1.5),
                      Semantics(
                        textField: true,
                        enabled: !_disabled,
                        label: _placeholder,
                        child: EditableText(
                          controller: _controller,
                          focusNode: _focusNode,
                          readOnly: _disabled,
                          style: smartInputStyle(context, smartTextStyle(
                              height: 1.5,
                              fontSize: fontSize,
                              color: foreground,
                              fontFamily:
                                  smartFontFamily(component.fontFamily))),
                          cursorColor: const Color(0xFF007AFF),
                          backgroundCursorColor: const Color(0x00000000),
                          textAlign: smartTextAlign(component.labelAlignment),
                          maxLines: 1,
                          keyboardType: TextInputType.text,
                          textInputAction: TextInputAction.search,
                          onChanged: _disabled ? null : _typed,
                          onSubmitted: (_) {
                            if (!_disabled) _enter();
                          },
                        ),
                      ),
                align: smartTextAlign(component.labelAlignment),
              ),
                  ),
                ],
                ),
              ),
            ),
          ),
          if (_bound.working == true)
            Padding(
              padding: EdgeInsets.only(right: fontSize * 0.6),
              child: SizedBox(
                width: fontSize,
                height: fontSize,
                child: SmartIconGlyph(iconId: 'spinner', color: foreground),
              ),
            ),
          if (_controller.text.isNotEmpty && !_disabled)
            Padding(
              padding: EdgeInsets.only(right: fontSize * 0.6),
              child: Semantics(
                button: true,
                label: 'Clear search',
                child: MouseRegion(
                  cursor: SystemMouseCursors.click,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: _clear,
                    child: Container(
                      width: fontSize * 1.4,
                      height: fontSize * 1.4,
                      decoration: const SmartDecoration(
                        color: Color(0xFFC7C7CC),
                        shape: BoxShape.circle,
                      ),
                      child: Center(
                        child: WebText(
                          '✕',
                          style: TextStyle(
                            color: const Color(0xFFFFFFFF),
                            fontSize: fontSize * 0.8,
                            height: 1,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
    box = SmartShapeMask(shapeId: component.shapeId, child: box);
    if (_focused && !_disabled) {
      // Web :focus-within ring: 3px accent at 35%, round the box.
      // Overlay, not a wrapper, so the EditableText element (and
      // any keyboard typing into it) survives the focus change.
      box = Stack(
        children: <Widget>[
          box,
          Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: SmartDecoration(
                  border: Border.all(color: const Color(0x59007AFF), width: 3),
                  borderRadius: radius,
                ),
              ),
            ),
          ),
        ],
      );
    }
    return Focus(
      canRequestFocus: false,
      onKeyEvent: _onKey,
      child: MouseRegion(
        cursor:
            _disabled ? SystemMouseCursors.forbidden : SystemMouseCursors.text,
        child: box,
      ),
    );
  }
}
