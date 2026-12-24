// Hand-written rendering for Smart Lookup Record (`smart_lookup`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_lookup + smart/shared SmartRuntime.jsx SmartLookup and the
// .smart-lookup-menu / smart-ios.css menu). The generator never
// overwrites this file; generated properties live in
// smart_lookup.props.g.dart.
//
// Web truth copied here:
// - A search input (padding 8px 12px, radius 12 fallback, shadow,
//   placeholder = label or "Search records…" in #64748b, focus ring
//   3px accent at 35%). A given selection shows that record's name.
// - Typing fires Change with the text at once; the host search is
//   debounced 300ms (here: binding onChange with the term, so the
//   host can supply binding.options / working / error). Matches are
//   the host options whose label contains the term, at most 20,
//   shown in a floating menu (iOS sheet: radius 12, padding 4,
//   rows 9px 12px radius 8, hover/highlight selectedRowColor).
// - Feedback under the box while open with a term: "Searching…"
//   (binding working), the binding error in red (role alert), "No
//   matches found", or "Search Box requires an Object search source"
//   when the host supplied no options at all.
// - Picking a row fills the box with its label, closes the menu and
//   fires Select {record, value} with the picked option's record
//   (SmartOption.record); binding onChange receives the selected
//   value. A disabled option is shown greyed and cannot be picked.
// - Escape and losing focus close the menu; arrow keys move the
//   highlight, Enter picks it. Controlled: an external binding
//   value/displayText change that is not our own echo replaces the
//   box text (never overwriting typing with a stale search echo).

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_lookup.props.g.dart';

/// Smart Lookup Record (`smart_lookup`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_lookup.props.g.dart; see README.md for the full API.
class SmartLookup extends SmartLookupProps {
  const SmartLookup({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.placeholder,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.boundField,
    super.collectionFormula,
    super.contextApiName,
    super.headerBold,
    super.height,
    super.labelAlignment,
    super.labelColor,
    super.lookupValueFormula,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.selectedRowColor,
    super.shadow,
    super.shapeId,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
    super.onChange,
    super.onSelect,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartLookupSurface(this, bound)),
    );
  }
}

class _SmartLookupSurface extends StatefulWidget {
  const _SmartLookupSurface(this.component, this.bound);

  final SmartLookup component;
  final SmartBinding bound;

  @override
  State<_SmartLookupSurface> createState() => _SmartLookupSurfaceState();
}

class _SmartLookupSurfaceState extends State<_SmartLookupSurface> {
  final LayerLink _link = LayerLink();
  final FocusNode _focusNode = FocusNode();
  late final TextEditingController _controller =
      TextEditingController(text: _resolvedExternal(widget.bound));
  OverlayEntry? _menuEntry;
  Timer? _searchTimer;
  bool _opened = false;
  bool _focused = false;
  int _highlighted = -1;
  String _lastExternal = '';
  Object? _lastPublished;

  SmartLookup get _component => widget.component;
  SmartBinding get _bound => widget.bound;
  bool get _disabled => _bound.disabled == true || _bound.readonly == true;

  String get _placeholder {
    // Web: placeholder ?? label ?? 'Search records…'.
    final String? placeholder = _component.placeholder;
    if (placeholder != null) return placeholder;
    final String? label = _component.label;
    return label == null || label.isEmpty ? 'Search records…' : label;
  }

  /// The text a binding value shows: displayText, else the matching
  /// option's label, else the value itself.
  String _resolvedExternal(SmartBinding bound) {
    if (bound.displayText != null) return bound.displayText!;
    final Object? value = bound.value;
    if (value == null || value == '') return '';
    for (final SmartOption option in bound.options ?? const <SmartOption>[]) {
      if ('${option.value}' == '$value' || option.label == '$value') {
        return option.label;
      }
    }
    return '$value';
  }

  List<SmartOption> get _matches {
    final String term = _controller.text.trim().toLowerCase();
    if (term.isEmpty) return const <SmartOption>[];
    return (_bound.options ?? const <SmartOption>[])
        .where(
            (SmartOption option) => option.label.toLowerCase().contains(term))
        .take(20)
        .toList();
  }

  String? get _feedback {
    if (!_opened || _controller.text.trim().isEmpty) return null;
    if (_bound.error != null && _bound.error!.isNotEmpty) {
      return _bound.error;
    }
    if (_bound.working == true) return 'Searching…';
    if (_matches.isNotEmpty) return null;
    if (_bound.options == null) {
      return 'Search Box requires an Object search source';
    }
    return 'No matches found';
  }

  bool get _menuVisible =>
      _opened &&
      _controller.text.trim().isNotEmpty &&
      (_matches.isNotEmpty || _feedback != null);

  @override
  void initState() {
    super.initState();
    _lastExternal = _resolvedExternal(widget.bound);
    _focusNode.addListener(_focusChanged);
  }

  void _focusChanged() {
    if (!mounted) return;
    setState(() => _focused = _focusNode.hasFocus);
    if (_focusNode.hasFocus) {
      if (!_disabled) _setOpened(true);
    } else {
      _setOpened(false);
    }
  }

  @override
  void didUpdateWidget(_SmartLookupSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    final String external = _resolvedExternal(widget.bound);
    if (external != _lastExternal) {
      final String previous = _lastExternal;
      _lastExternal = external;
      final bool echo =
          (_lastPublished != null && widget.bound.value == _lastPublished) ||
              external == _controller.text;
      // Follow a new given selection, but never overwrite typing:
      // only replace text that still shows the previous value (or
      // blank), or when the host cleared the value.
      if (!echo &&
          (_controller.text == previous ||
              _controller.text.isEmpty ||
              external.isEmpty)) {
        _controller.value = TextEditingValue(
          text: external,
          selection: TextSelection.collapsed(offset: external.length),
        );
        _highlighted = -1;
      }
    }
    if (_disabled) _setOpened(false);
    _syncMenu();
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _menuEntry?.remove();
    _menuEntry = null;
    _focusNode.removeListener(_focusChanged);
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _setOpened(bool opened) {
    if (_opened == opened) {
      _syncMenu();
      return;
    }
    _opened = opened;
    if (mounted) setState(() {});
    _syncMenu();
  }

  void _syncMenu() {
    if (_menuVisible && !_disabled) {
      if (_menuEntry == null) {
        _menuEntry = OverlayEntry(builder: _buildMenuOverlay);
        Overlay.of(context).insert(_menuEntry!);
      } else {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          _menuEntry?.markNeedsBuild();
        });
      }
    } else if (_menuEntry != null) {
      _menuEntry!.remove();
      _menuEntry = null;
    }
  }

  void _typed(String value) {
    _highlighted = -1;
    _opened = true;
    setState(() {});
    _component.onChange?.call(value);
    // Debounced host search request, like the web 300ms search.
    _searchTimer?.cancel();
    _searchTimer = Timer(const Duration(milliseconds: 300), () {
      _lastPublished = value;
      _bound.onChange?.call(value);
    });
    _syncMenu();
  }

  void _pick(SmartOption option) {
    if (option.disabled) return;
    _searchTimer?.cancel();
    _controller.value = TextEditingValue(
      text: option.label,
      selection: TextSelection.collapsed(offset: option.label.length),
    );
    _lastExternal = option.label;
    _lastPublished = option.value;
    _setOpened(false);
    setState(() {});
    _bound.onPick?.call(<String, Object?>{
      'record': option.record,
      'value': option.value,
      'label': option.label,
    });
    _bound.onChange?.call(option.value);
    _component.onSelect?.call(<String, Object?>{
      'record': option.record ?? _bound.record,
      'value': option.value,
      'label': option.label,
    });
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    final LogicalKeyboardKey key = event.logicalKey;
    final List<SmartOption> matches = _matches;
    if (key == LogicalKeyboardKey.arrowDown && matches.isNotEmpty) {
      setState(() {
        _opened = true;
        _highlighted = (_highlighted + 1).clamp(0, matches.length - 1);
      });
      _syncMenu();
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.arrowUp && matches.isNotEmpty) {
      setState(() {
        _highlighted = (_highlighted - 1).clamp(0, matches.length - 1);
      });
      _syncMenu();
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.enter &&
        _opened &&
        _highlighted >= 0 &&
        _highlighted < matches.length) {
      _pick(matches[_highlighted]);
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.escape && _opened) {
      _setOpened(false);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  Widget _buildMenuOverlay(BuildContext context) {
    final RenderBox? box = this.context.findRenderObject() as RenderBox?;
    final double width = box?.size.width ?? 260;
    final List<SmartOption> matches = _matches;
    final String? feedback = _feedback;
    final double fontSize = smartNumber(_component.textSize, 16);
    // Align loosens the overlay's tight full-screen constraints so
    // the menu keeps the control's width.
    return Align(
      alignment: Alignment.topLeft,
      child: CompositedTransformFollower(
        link: _link,
        showWhenUnlinked: false,
        targetAnchor: Alignment.bottomLeft,
        followerAnchor: Alignment.topLeft,
        child: SizedBox(
          width: width,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              if (matches.isNotEmpty)
                Semantics(
                  container: true,
                  label: _placeholder,
                  child: Container(
                    constraints: const BoxConstraints(maxHeight: 220),
                    decoration: SmartDecoration(
                      color: const Color(0xFFFFFFFF),
                      borderRadius: BorderRadius.circular(12),
                      boxShadow: const <BoxShadow>[
                        BoxShadow(
                            color: Color(0x29000000),
                            offset: Offset(0, 12),
                            blurRadius: 32),
                        BoxShadow(color: Color(0x1F3C3C43), spreadRadius: 0.5),
                      ],
                    ),
                    padding: const EdgeInsets.all(4),
                    child: ListView.builder(
                      shrinkWrap: true,
                      padding: EdgeInsets.zero,
                      itemCount: matches.length,
                      itemBuilder: (BuildContext context, int index) {
                        final SmartOption option = matches[index];
                        final bool highlighted = index == _highlighted;
                        final bool selected =
                            '${option.value}' == '${_bound.value}';
                        return Semantics(
                          button: true,
                          selected: selected,
                          enabled: !option.disabled,
                          label: option.label,
                          child: MouseRegion(
                            cursor: option.disabled
                                ? SystemMouseCursors.forbidden
                                : SystemMouseCursors.click,
                            onEnter: option.disabled
                                ? null
                                : (_) {
                                    _highlighted = index;
                                    _menuEntry?.markNeedsBuild();
                                  },
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap:
                                  option.disabled ? null : () => _pick(option),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 12, vertical: 9),
                                decoration: SmartDecoration(
                                  color: highlighted
                                      ? smartColor(
                                              _component.selectedRowColor) ??
                                          const Color(0xFFF2F2F7)
                                      : const Color(0x00000000),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: WebText(
                                  option.label,
                                  textAlign:
                                      smartTextAlign(_component.labelAlignment),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: smartTextStyle(
                                    fontSize: fontSize,
                                    color: option.disabled
                                        ? const Color(0xFF8E8E93)
                                        : const Color(0xFF213D5F),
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
              if (feedback != null)
                Semantics(
                  liveRegion: true,
                  label: feedback,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 4, left: 2, right: 2),
                    child: WebText(
                      feedback,
                      style: smartTextStyle(
                        fontSize: fontSize,
                        color: _bound.error != null && _bound.error!.isNotEmpty
                            ? const Color(0xFFDC2626)
                            : const Color(0xFF1D1D1F),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final SmartLookup component = _component;
    final double fontSize = smartNumber(component.textSize, 16);
    final Color foreground =
        smartColor(component.labelColor) ?? const Color(0xFF1D1D1F);
    final fill = smartFill(component.backgroundColor);
    final BorderRadius radius =
        smartShapeRadius(component.shapeId, smartNumber(component.radius, 12));
    final bool hasError = _bound.error != null && _bound.error!.isNotEmpty;
    final Color borderColor = hasError
        ? const Color(0xFFDC2626)
        : smartColor(component.borderColor) ?? const Color(0xFFB8C7D7);

    Widget box = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(color: borderColor),
        borderRadius: radius,
        boxShadow: smartPageShadow(component.shadow),
      ),
      child: Padding(
        // A browser's search box keeps room for its clear cross at the end.
        padding: EdgeInsets.fromLTRB(12, 8, 11 + fontSize, 8),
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
                      fontSize: fontSize,
                      height: 1.5,
                      fontWeight: component.headerBold
                          ? FontWeight.w700
                          : FontWeight.w400,
                      color: smartPageHint),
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
                  expanded: _menuVisible,
                  label: _placeholder,
                  child: EditableText(
                    controller: _controller,
                    focusNode: _focusNode,
                    readOnly: _disabled,
                    style: smartInputStyle(context, smartTextStyle(
                      height: 1.5,
                      fontSize: fontSize,
                      color: foreground,
                      fontWeight: component.headerBold
                          ? FontWeight.w700
                          : FontWeight.w400,
                    )),
                    cursorColor: const Color(0xFF007AFF),
                    backgroundCursorColor: const Color(0x00000000),
                    textAlign: smartTextAlign(component.labelAlignment),
                    maxLines: 1,
                    keyboardType: TextInputType.text,
                    textInputAction: TextInputAction.search,
                    onChanged: _disabled ? null : _typed,
                    onSubmitted: (_) {},
                  ),
                ),
                align: smartTextAlign(component.labelAlignment),
              ),
            ),
          ],
        ),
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
    return CompositedTransformTarget(
      link: _link,
      child: Focus(
        canRequestFocus: false,
        onKeyEvent: _onKey,
        child: MouseRegion(
          cursor: _disabled
              ? SystemMouseCursors.forbidden
              : SystemMouseCursors.text,
          child: box,
        ),
      ),
    );
  }
}
