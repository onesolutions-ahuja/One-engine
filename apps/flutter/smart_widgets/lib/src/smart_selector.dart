// Hand-written rendering for Smart Selector (`smart_selector`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_selector + smart/shared SmartRuntime.jsx SmartSelector /
// SmartMultiSelector). The generator never overwrites this file;
// generated properties live in smart_selector.props.g.dart.
//
// Web truth copied here:
// - Single: a native <select> look (padding 0 12px, border, radius 12
//   fallback, shadow, focus outline in defaultValueColor, disabled
//   opacity .62). Nothing is pre-selected: the placeholder (label, or
//   "Select") shows in placeholder grey until a value is given
//   (binding value, else defaultValue matched by value or label) or
//   the user picks. No options = disabled with "No options". At most
//   200 options; a longer list says so in a disabled first row.
// - Multi (selectorMultiSelect): a button "Caption (n)" with a ▾,
//   opening a panel (white, radius 10, shadow, padding 6) with a
//   Search… box, Select all / Clear tools, a checkbox list (max
//   260px, lazy) and "No matches". Outside tap and Escape close it.
//   Its value is the ticked values joined by ";".
// - Change payloads are the web ones: single {index, value, label,
//   record}, multi {value, label}. The binding onChange receives the
//   plain value (selected key / ";"-joined keys) the host persists.
// - Controlled when the binding supplies onChange (shown value
//   comes from the binding, a pick only fires onChange until the
//   host rebuilds); with an options-only binding (or none) the
//   selection is local, like the web useState. Options come from
//   binding.options (host-resolved, each SmartOption carrying its
//   record and per-item disabled from web itemDisabledWhen: shown
//   greyed, never selectable, left out of multi Select all).

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_binding.dart';
import 'smart_types.dart';

part 'smart_selector.props.g.dart';

/// Smart Selector (`smart_selector`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_selector.props.g.dart; see README.md for the full API.
class SmartSelector extends SmartSelectorProps {
  const SmartSelector({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.borderWidth,
    super.opacity,
    super.padding,
    super.placeholder,
    super.textColor,
    super.allowImageUpload,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.boundField,
    super.contextApiName,
    super.defaultValue,
    super.defaultValueColor,
    super.headerBold,
    super.height,
    super.itemDisabledWhen,
    super.keypad,
    super.labelAlignment,
    super.labelColor,
    super.mandatory,
    super.maskInput,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.options,
    super.pageIcon,
    super.radius,
    super.selectorMultiSelect,
    super.selectorOptionsFormula,
    super.selectorPicklistField,
    super.shadow,
    super.shapeId,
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
          smartBindingWrap(bound, _SmartSelectorSurface(this, bound)),
    );
  }
}

class _SmartSelectorSurface extends StatefulWidget {
  const _SmartSelectorSurface(this.component, this.bound);

  final SmartSelector component;
  final SmartBinding bound;

  @override
  State<_SmartSelectorSurface> createState() => _SmartSelectorSurfaceState();
}

class _SmartSelectorSurfaceState extends State<_SmartSelectorSurface> {
  final LayerLink _link = LayerLink();
  final FocusNode _controlFocus = FocusNode();
  OverlayEntry? _panelEntry;
  bool _open = false;
  bool _focused = false;
  int _highlighted = -1;

  // Uncontrolled local state (web useState): active index for single,
  // ticked values for multi. Ignored while a binding is passed.
  int _active = -1;
  Set<String>? _picked;
  String _fingerprint = '';

  SmartSelector get _component => widget.component;
  SmartBinding get _bound => widget.bound;
  bool get _controlled => _bound.onChange != null;
  bool get _multi => _component.selectorMultiSelect;

  // The rows from the server, else the choices typed on the component.
  List<SmartOption> get _allOptions => _bound.options ?? _fixedOptions;

  /// Web: a plain choice is its own value and caption; a typed row gives them.
  List<SmartOption> get _fixedOptions {
    final Object choices = _component.options;
    if (choices is! List) return const <SmartOption>[];
    Object? first(Map<Object?, Object?> row, List<String> names) {
      for (final String name in names) {
        if (row[name] != null) return row[name];
      }
      return null;
    }

    return <SmartOption>[
      for (int index = 0; index < choices.length; index++)
        if (choices[index] case final Map<Object?, Object?> row)
          SmartOption(
            value: first(row, const <String>['value', 'Id', 'id']) ?? index,
            label:
                '${first(row, const <String>['label', 'Name', 'name', 'title', 'id']) ?? ''}',
            record: row.cast<String, Object?>(),
          )
        else
          SmartOption(
            value: choices[index],
            label: '${choices[index] ?? ''}',
            record: <String, Object?>{'Name': choices[index]},
          ),
    ];
  }

  List<SmartOption> get _options =>
      _allOptions.length > 200 ? _allOptions.sublist(0, 200) : _allOptions;
  int get _cut => _allOptions.length > 200 ? _allOptions.length : 0;

  bool get _disabled =>
      _bound.disabled == true ||
      _bound.readonly == true ||
      _bound.working == true ||
      _options.isEmpty;

  String get _caption {
    // Web: placeholder ?? label ?? 'Select'.
    final String? placeholder = _component.placeholder;
    if (placeholder != null) return placeholder;
    final String? label = _component.label;
    return label == null || label.isEmpty ? 'Select' : label;
  }

  /// Web given value: the page value when non-empty, else defaultValue.
  Object? get _given {
    final Object? value = _bound.value;
    if (value != null && value != '') return value;
    return _component.defaultValue.trim().isEmpty
        ? null
        : _component.defaultValue;
  }

  int get _preset {
    final Object? given = _given;
    if (given == null) return -1;
    return _options.indexWhere((SmartOption option) =>
        '${option.value}' == '$given' || option.label == '$given');
  }

  int get _selected {
    if (!_controlled && _active >= 0 && _active < _options.length) {
      return _active;
    }
    return _preset;
  }

  Set<String> get _pickedValues {
    if (!_controlled && _picked != null) return _picked!;
    final Object? given = _given;
    final String text = given is List ? given.join(';') : '${given ?? ''}';
    return text
        .split(';')
        .map((String value) => value.trim())
        .where((String value) => value.isNotEmpty)
        .toSet();
  }

  @override
  void didUpdateWidget(_SmartSelectorSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    // Web: a new option list clears the local single selection and
    // drops ticked values that no longer exist.
    final String fingerprint = _options
        .map((SmartOption option) => '${option.label}=${option.value}')
        .join('|');
    if (fingerprint != _fingerprint) {
      _fingerprint = fingerprint;
      _active = -1;
      _picked?.removeWhere((String value) =>
          !_options.any((SmartOption option) => '${option.value}' == value));
    }
    if (_disabled && _open) _closePanel(refocus: false);
    if (_open) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _panelEntry?.markNeedsBuild();
      });
    }
  }

  @override
  void dispose() {
    _panelEntry?.remove();
    _panelEntry = null;
    _controlFocus.dispose();
    super.dispose();
  }

  void _publishSingle(int index) {
    final SmartOption option = _options[index];
    if (option.disabled) return;
    if (!_controlled) setState(() => _active = index);
    _bound.onPick?.call(<String, Object?>{
      'index': index,
      'value': option.value,
      'label': option.label,
      'record': option.record,
    });
    _bound.onChange?.call(option.value);
    _component.onChange?.call(<String, Object?>{
      'index': index,
      'value': option.value,
      'label': option.label,
      'record': option.record ?? _bound.record,
    });
  }

  void _publishMulti(Set<String> next) {
    if (!_controlled) setState(() => _picked = next);
    final List<SmartOption> chosen = _options
        .where((SmartOption option) => next.contains('${option.value}'))
        .toList();
    final String value =
        chosen.map((SmartOption option) => '${option.value}').join(';');
    _bound.onPick?.call(<String, Object?>{
      'value': value,
      'label': chosen.map((SmartOption option) => option.label).join(', '),
    });
    _bound.onChange?.call(value);
    _component.onChange?.call(<String, Object?>{
      'value': value,
      'label': chosen.map((SmartOption option) => option.label).join(', '),
    });
    _panelEntry?.markNeedsBuild();
  }

  void _togglePanel() {
    if (_disabled) return;
    if (_open) {
      _closePanel();
    } else {
      _openPanel();
    }
  }

  void _openPanel() {
    if (_open || _disabled) return;
    _highlighted = _selected >= 0 ? _selected : 0;
    final OverlayState overlay = Overlay.of(context);
    _panelEntry = OverlayEntry(builder: _buildPanelOverlay);
    overlay.insert(_panelEntry!);
    setState(() => _open = true);
  }

  void _closePanel({bool refocus = true}) {
    if (!_open) return;
    _panelEntry?.remove();
    _panelEntry = null;
    if (mounted) setState(() => _open = false);
    if (refocus) _controlFocus.requestFocus();
  }

  KeyEventResult _onControlKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    if (_disabled) return KeyEventResult.ignored;
    final LogicalKeyboardKey key = event.logicalKey;
    if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.space ||
        key == LogicalKeyboardKey.arrowDown ||
        key == LogicalKeyboardKey.arrowUp) {
      _togglePanel();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  Widget _buildPanelOverlay(BuildContext context) {
    final RenderBox? box = this.context.findRenderObject() as RenderBox?;
    final double controlWidth = box?.size.width ?? 260;
    final double controlHeight = box?.size.height ?? 48;
    return Stack(
      children: <Widget>[
        // Outside tap closes (web pointerdown-away for multi; the
        // native single menu does the same).
        Positioned.fill(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => _closePanel(refocus: false),
            child: const ColoredBox(color: Color(0x00000000)),
          ),
        ),
        CompositedTransformFollower(
          link: _link,
          showWhenUnlinked: false,
          targetAnchor: Alignment.bottomLeft,
          followerAnchor: Alignment.topLeft,
          offset: const Offset(0, 4),
          child: _multi
              ? _SmartMultiPanel(
                  options: _options,
                  picked: _pickedValues,
                  caption: _caption,
                  controlWidth: controlWidth,
                  onPublish: _publishMulti,
                  onClose: _closePanel,
                )
              : _SmartSinglePanel(
                  options: _options,
                  cut: _cut,
                  selected: _selected,
                  highlighted: _highlighted,
                  width: controlWidth,
                  maxHeight: 260,
                  fontSize: smartNumber(_component.textSize, 16),
                  textAlign: smartTextAlign(_component.labelAlignment),
                  onHighlight: (int index) {
                    _highlighted = index;
                    _panelEntry?.markNeedsBuild();
                  },
                  onPick: (int index) {
                    _publishSingle(index);
                    _closePanel();
                  },
                  onClose: _closePanel,
                ),
        ),
        // Keep the control itself tappable above the barrier so a
        // second tap toggles the panel shut, like the web button.
        CompositedTransformFollower(
          link: _link,
          showWhenUnlinked: false,
          targetAnchor: Alignment.topLeft,
          followerAnchor: Alignment.topLeft,
          child: SizedBox(
            width: controlWidth,
            height: controlHeight,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _togglePanel,
            ),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final SmartSelector component = _component;
    final double fontSize = smartNumber(component.textSize, 16);
    // Page appearance textColor colours the single <select> only;
    // the multi-select button is not matched by the web selector.
    // A page gives it its own near-black, not the label colour.
    final Color foreground = !_multi
        ? smartColor(component.textColor) ?? const Color(0xFF1D1D1F)
        : smartColor(component.labelColor) ?? const Color(0xFF263B56);
    final bool empty = !_multi && _selected < 0;
    final String shown;
    if (_multi) {
      final int count = _pickedValues.length;
      shown = count > 0 ? '$_caption ($count)' : _caption;
    } else if (_options.isEmpty) {
      shown = 'No options';
    } else if (_selected >= 0) {
      shown = _bound.displayText ?? _options[_selected].label;
    } else {
      shown = _bound.displayText ?? _caption;
    }
    final fill = smartFill(component.backgroundColor);
    final BorderRadius radius =
        smartShapeRadius(component.shapeId, smartNumber(component.radius, 12));
    final Color borderColor = _bound.error != null && _bound.error!.isNotEmpty
        ? const Color(0xFFDC2626)
        : _focused && !_disabled
            ? smartColor(component.defaultValueColor) ?? const Color(0xFF007AFF)
            : smartColor(component.borderColor) ?? const Color(0xFFB8C7D7);

    Widget control = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color: borderColor,
            width: _focused
                ? 2
                : !_multi
                    ? smartAppearanceNumber(component.borderWidth, 0, 24) ?? 1
                    : 1),
        borderRadius: radius,
        boxShadow: _multi
            ? smartShadow(component.shadow)
            : smartPageShadow(component.shadow),
      ),
      child: Padding(
        padding: !_multi &&
                smartAppearanceNumber(component.padding, 0, 128) != null
            ? EdgeInsets.all(
                smartAppearanceNumber(component.padding, 0, 128)!)
            // The browser's own drop-down keeps 4px before its text and
            // draws its arrow 4px from the right edge, inside the padding.
            : _multi
                ? const EdgeInsets.symmetric(horizontal: 12)
                : const EdgeInsets.only(left: 16, right: 3),
        child: Row(
          children: <Widget>[
            Expanded(
              child: WebText(
                shown,
                textAlign: smartTextAlign(component.labelAlignment),
                softWrap: component.wrapText,
                maxLines: component.wrapText ? null : 1,
                overflow: component.wrapText
                    ? TextOverflow.clip
                    : TextOverflow.ellipsis,
                style: smartTextStyle(
                  height: 1.5,
                  fontSize: fontSize,
                  color: foreground,
                ),
              ),
            ),
            SizedBox(width: _multi ? 8 : 15),
            if (_bound.working == true)
              const SizedBox(
                width: 18,
                height: 18,
                child:
                    SmartIconGlyph(iconId: 'spinner', color: Color(0xFF64748B)),
              )
            else
              _multi
                  // The ▾ sign, drawn: a font without it shows a dot.
                  ? CustomPaint(
                      size: Size(fontSize * 0.5, fontSize * 0.4),
                      painter: _DownSignPainter(foreground),
                    )
                  : CustomPaint(
                      size: const Size(10, 6),
                      painter: _DropArrowPainter(foreground),
                    ),
          ],
        ),
      ),
    );
    control = SmartShapeMask(shapeId: component.shapeId, child: control);
    if (!_multi && smartAppearanceOpacity(component.opacity) != null) {
      control = Opacity(
          opacity: smartAppearanceOpacity(component.opacity)!,
          child: control);
    }
    if (_disabled) control = Opacity(opacity: 0.62, child: control);

    return CompositedTransformTarget(
      link: _link,
      child: Semantics(
        button: true,
        enabled: !_disabled,
        expanded: _open,
        label: _multi
            ? shown
            : empty
                ? _caption
                : '$_caption, $shown',
        child: Focus(
          focusNode: _controlFocus,
          canRequestFocus: !_disabled,
          onFocusChange: (bool focused) {
            if (mounted) setState(() => _focused = focused);
          },
          onKeyEvent: _onControlKey,
          child: MouseRegion(
            cursor: _disabled
                ? SystemMouseCursors.forbidden
                : SystemMouseCursors.click,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _disabled
                  ? null
                  : () {
                      _controlFocus.requestFocus();
                      _togglePanel();
                    },
              child: control,
            ),
          ),
        ),
      ),
    );
  }
}

/// Single-select dropdown panel: the multi panel's sheet look (the web
/// single menu is the OS native one), lazy list, keyboard navigable.
class _SmartSinglePanel extends StatefulWidget {
  const _SmartSinglePanel({
    required this.options,
    required this.cut,
    required this.selected,
    required this.highlighted,
    required this.width,
    required this.maxHeight,
    required this.fontSize,
    required this.textAlign,
    required this.onHighlight,
    required this.onPick,
    required this.onClose,
  });

  final List<SmartOption> options;
  final int cut;
  final int selected;
  final int highlighted;
  final double width;
  final double maxHeight;
  final double fontSize;
  final TextAlign textAlign;
  final ValueChanged<int> onHighlight;
  final ValueChanged<int> onPick;
  final VoidCallback onClose;

  @override
  State<_SmartSinglePanel> createState() => _SmartSinglePanelState();
}

class _SmartSinglePanelState extends State<_SmartSinglePanel> {
  final FocusNode _focusNode = FocusNode();
  final ScrollController _scrollController = ScrollController();
  late int _highlighted = widget.highlighted;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _focusNode.requestFocus();
    });
  }

  @override
  void dispose() {
    _focusNode.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _move(int delta) {
    if (widget.options.isEmpty) return;
    setState(() {
      int next = (_highlighted + delta).clamp(0, widget.options.length - 1);
      // A disabled option is never highlighted (native <option disabled>).
      while (widget.options[next].disabled &&
          next + (delta < 0 ? -1 : 1) >= 0 &&
          next + (delta < 0 ? -1 : 1) < widget.options.length) {
        next += delta < 0 ? -1 : 1;
      }
      _highlighted = next;
    });
    widget.onHighlight(_highlighted);
    // Keep the highlighted row in view in the lazy list.
    const double rowHeight = 37;
    final double target = _highlighted * rowHeight;
    if (_scrollController.hasClients) {
      final ScrollPosition position = _scrollController.position;
      if (target < position.pixels) {
        _scrollController.jumpTo(target);
      } else if (target + rowHeight >
          position.pixels + position.viewportDimension) {
        _scrollController
            .jumpTo(target + rowHeight - position.viewportDimension);
      }
    }
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
      return KeyEventResult.ignored;
    }
    final LogicalKeyboardKey key = event.logicalKey;
    if (key == LogicalKeyboardKey.arrowDown) {
      _move(1);
    } else if (key == LogicalKeyboardKey.arrowUp) {
      _move(-1);
    } else if (key == LogicalKeyboardKey.home) {
      _move(-widget.options.length);
    } else if (key == LogicalKeyboardKey.end) {
      _move(widget.options.length);
    } else if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.space) {
      if (_highlighted >= 0 &&
          _highlighted < widget.options.length &&
          !widget.options[_highlighted].disabled) {
        widget.onPick(_highlighted);
      }
    } else if (key == LogicalKeyboardKey.escape) {
      widget.onClose();
    } else {
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) {
    return Focus(
      focusNode: _focusNode,
      onKeyEvent: _onKey,
      child: Semantics(
        container: true,
        label: 'Options',
        child: Container(
          width: widget.width < 160 ? 160 : widget.width,
          constraints: BoxConstraints(maxHeight: widget.maxHeight + 12),
          decoration: SmartDecoration(
            color: const Color(0xFFFFFFFF),
            border: Border.all(color: const Color(0x33000000)),
            borderRadius: BorderRadius.circular(10),
            boxShadow: const <BoxShadow>[
              BoxShadow(
                  color: Color(0x29000000),
                  offset: Offset(0, 10),
                  blurRadius: 30),
            ],
          ),
          padding: const EdgeInsets.all(6),
          child: ListView.builder(
            controller: _scrollController,
            shrinkWrap: true,
            padding: EdgeInsets.zero,
            itemCount: widget.options.length + (widget.cut > 0 ? 1 : 0),
            itemBuilder: (BuildContext context, int index) {
              if (widget.cut > 0 && index == 0) {
                return Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
                  child: WebText(
                    'Only the first 200 of ${widget.cut} are listed: '
                    'narrow the list',
                    style: smartTextStyle(
                        fontSize: 13, color: const Color(0xFF8E8E93)),
                  ),
                );
              }
              final int optionIndex = widget.cut > 0 ? index - 1 : index;
              final SmartOption option = widget.options[optionIndex];
              final bool isSelected = optionIndex == widget.selected;
              final bool isHighlighted = optionIndex == _highlighted;
              return Semantics(
                button: true,
                selected: isSelected,
                enabled: !option.disabled,
                label: option.label,
                child: MouseRegion(
                  cursor: option.disabled
                      ? SystemMouseCursors.forbidden
                      : SystemMouseCursors.click,
                  onEnter: option.disabled
                      ? null
                      : (_) {
                          setState(() => _highlighted = optionIndex);
                          widget.onHighlight(optionIndex);
                        },
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: option.disabled
                        ? null
                        : () => widget.onPick(optionIndex),
                    child: Container(
                      height: 37,
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      decoration: SmartDecoration(
                        color: isHighlighted
                            ? const Color(0xFFF2F6FC)
                            : const Color(0x00000000),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Row(
                        children: <Widget>[
                          Expanded(
                            child: WebText(
                              option.label,
                              textAlign: widget.textAlign,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: smartTextStyle(
                                fontSize: widget.fontSize,
                                color: option.disabled
                                    ? const Color(0xFF8E8E93)
                                    : const Color(0xFF1D1D1F),
                                fontWeight: isSelected
                                    ? FontWeight.w600
                                    : FontWeight.w400,
                              ),
                            ),
                          ),
                          if (isSelected)
                            WebText(
                              '✓',
                              style: smartTextStyle(
                                fontSize: widget.fontSize,
                                color: const Color(0xFF007AFF),
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                        ],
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

/// Multi-select panel, copied from .smart-multi-selector-panel CSS:
/// search box, Select all / Clear, checkbox list, "No matches".
class _SmartMultiPanel extends StatefulWidget {
  const _SmartMultiPanel({
    required this.options,
    required this.picked,
    required this.caption,
    required this.controlWidth,
    required this.onPublish,
    required this.onClose,
  });

  final List<SmartOption> options;
  final Set<String> picked;
  final String caption;
  final double controlWidth;
  final ValueChanged<Set<String>> onPublish;
  final VoidCallback onClose;

  @override
  State<_SmartMultiPanel> createState() => _SmartMultiPanelState();
}

class _SmartMultiPanelState extends State<_SmartMultiPanel> {
  final TextEditingController _searchController = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  String _query = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _searchFocus.requestFocus();
    });
  }

  @override
  void dispose() {
    _searchController.dispose();
    _searchFocus.dispose();
    super.dispose();
  }

  List<SmartOption> get _visible {
    final String term = _query.trim().toLowerCase();
    if (term.isEmpty) return widget.options;
    return widget.options
        .where(
            (SmartOption option) => option.label.toLowerCase().contains(term))
        .toList();
  }

  void _toggle(String value) {
    final Set<String> next = Set<String>.of(widget.picked);
    if (next.contains(value)) {
      next.remove(value);
    } else {
      next.add(value);
    }
    widget.onPublish(next);
  }

  @override
  Widget build(BuildContext context) {
    final List<SmartOption> visible = _visible;
    final double width = widget.controlWidth < 220 ? 220 : widget.controlWidth;
    return Focus(
      canRequestFocus: false,
      onKeyEvent: (FocusNode node, KeyEvent event) {
        if (event is KeyDownEvent &&
            event.logicalKey == LogicalKeyboardKey.escape) {
          widget.onClose();
          return KeyEventResult.handled;
        }
        return KeyEventResult.ignored;
      },
      child: Semantics(
        container: true,
        label: widget.caption,
        child: Container(
          width: width > 320 ? 320 : width,
          decoration: SmartDecoration(
            color: const Color(0xFFFFFFFF),
            border: Border.all(color: const Color(0x333C3C43)),
            borderRadius: BorderRadius.circular(10),
            boxShadow: const <BoxShadow>[
              BoxShadow(
                  color: Color(0x29000000),
                  offset: Offset(0, 10),
                  blurRadius: 30),
            ],
          ),
          padding: const EdgeInsets.all(6),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              Container(
                height: 30,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: SmartDecoration(
                  border: Border.all(color: const Color(0xFFD1D9E4)),
                  borderRadius: BorderRadius.circular(7),
                ),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Stack(
                    children: <Widget>[
                      if (_query.isEmpty)
                        Align(
                          alignment: Alignment.centerLeft,
                          child: WebText(
                            'Search…',
                            style: smartTextStyle(
                                fontSize: 14, color: const Color(0xFF64748B)),
                          ),
                        ),
                      EditableText(
                        controller: _searchController,
                        focusNode: _searchFocus,
                        style: smartInputStyle(context, smartTextStyle(
                            fontSize: 14, color: const Color(0xFF1D1D1F))),
                        cursorColor: const Color(0xFF007AFF),
                        backgroundCursorColor: const Color(0x00000000),
                        maxLines: 1,
                        onChanged: (String value) =>
                            setState(() => _query = value),
                        onSubmitted: (_) {},
                      ),
                    ],
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: <Widget>[
                    _toolButton(
                      'Select all',
                      () => widget.onPublish(widget.options
                          .where((SmartOption option) => !option.disabled)
                          .map((SmartOption option) => '${option.value}')
                          .toSet()),
                    ),
                    _toolButton('Clear', () => widget.onPublish(<String>{})),
                  ],
                ),
              ),
              if (visible.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(6),
                  child: WebText(
                    'No matches',
                    style: smartTextStyle(
                        fontSize: 14, color: const Color(0xFF8E8E93)),
                  ),
                )
              else
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 260),
                  child: ListView.builder(
                    shrinkWrap: true,
                    padding: EdgeInsets.zero,
                    itemCount: visible.length,
                    itemBuilder: (BuildContext context, int index) {
                      final SmartOption option = visible[index];
                      final String value = '${option.value}';
                      final bool checked = widget.picked.contains(value);
                      return Semantics(
                        button: true,
                        checked: checked,
                        enabled: !option.disabled,
                        label: option.label,
                        child: MouseRegion(
                          cursor: option.disabled
                              ? SystemMouseCursors.forbidden
                              : SystemMouseCursors.click,
                          child: GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap:
                                option.disabled ? null : () => _toggle(value),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 6, vertical: 5),
                              decoration: SmartDecoration(
                                borderRadius: BorderRadius.circular(6),
                              ),
                              child: Row(
                                children: <Widget>[
                                  Container(
                                    width: 18,
                                    height: 18,
                                    decoration: SmartDecoration(
                                      color: checked
                                          ? const Color(0xFF007AFF)
                                          : const Color(0xFFFFFFFF),
                                      border: Border.all(
                                        color: checked
                                            ? const Color(0xFF007AFF)
                                            : const Color(0xFFC7C7CC),
                                      ),
                                      borderRadius: BorderRadius.circular(4),
                                    ),
                                    child: checked
                                        ? const Center(
                                            child: WebText(
                                              '✓',
                                              style: TextStyle(
                                                color: Color(0xFFFFFFFF),
                                                fontSize: 13,
                                                height: 1,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          )
                                        : null,
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: WebText(
                                      option.label,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: smartTextStyle(
                                        fontSize: 14,
                                        color: option.disabled
                                            ? const Color(0xFF8E8E93)
                                            : const Color(0xFF1D1D1F),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _toolButton(String label, VoidCallback onTap) {
    return Semantics(
      button: true,
      label: label,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
            child: WebText(
              label,
              style:
                  smartTextStyle(fontSize: 13, color: const Color(0xFF007AFF)),
            ),
          ),
        ),
      ),
    );
  }
}

/// The arrow a browser draws in a drop-down: 10 by 6, two 2px strokes.
class _DownSignPainter extends CustomPainter {
  const _DownSignPainter(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
        Path()
          ..lineTo(size.width, 0)
          ..lineTo(size.width / 2, size.height)
          ..close(),
        Paint()..color = color,
      );

  @override
  bool shouldRepaint(_DownSignPainter oldDelegate) =>
      oldDelegate.color != color;
}

class _DropArrowPainter extends CustomPainter {
  const _DropArrowPainter(this.color);

  final Color color;

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
        Path()
          ..moveTo(1, 1)
          ..lineTo(5, 5)
          ..lineTo(9, 1),
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );

  @override
  bool shouldRepaint(_DropArrowPainter old) => old.color != color;
}
