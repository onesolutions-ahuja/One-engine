// Hand-written rendering for Space Map (`smart_spacemap`), matching the
// web runtime (smart_spacemap/SmartComponent.jsx + css). This is a floor
// plan of record tiles, not a geographic map, so no maps library is
// needed: tiles are positioned from each row's x/y/width/height/rotation
// fields (defaults 0/0/96/72/0) inside a panning viewport, optionally
// zoomed to fit, over a grid (gridSize step) or background image. A tile
// is a centred label + sub-label + badge, 1px border, shadow
// 0 2px 6px #0002, radius 10 (50% for Round/Oval, height = width for
// Square/Round, 6px side borders for Bench, library glyph for Icon),
// selected outline 2px #007aff, pulse fading to .55 when pulseWhen
// resolves true. Rows arrive as binding.rows; per-tile formula results
// (colour/border/badge/pulse) arrive host-resolved as row keys
// colour/color/border/badge/pulse (or the formula property names), and a
// plain literal formula value paints as itself. Tap fires onClick +
// binding.onTap {record, recordId}; a 550ms hold fires onLongPress.
// Edit mode (mapMode "Edit") adds the Add item / Delete item header,
// drag to move, corner handle to resize, top handle to rotate, all
// snapped to gridSize; a finished drag fires onChange +
// binding.onChange with the updated record and binding.onTap
// {action: update|add|delete, ...} for the host to persist (the web
// writes through writeMapRecord). Only tiles intersecting the viewport
// are built. The generator never overwrites this file.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_spacemap.props.g.dart';

/// Space Map (`smart_spacemap`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_spacemap.props.g.dart; see README.md for the full API.
class SmartSpacemap extends SmartSpacemapProps {
  const SmartSpacemap({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.badgeFormula,
    super.borderColor,
    super.borderFormula,
    super.collectionFormula,
    super.colourFormula,
    super.gridSize,
    super.height,
    super.heightField,
    super.iconId,
    super.imageSource,
    super.labelColor,
    super.labelField,
    super.mapBackground,
    super.mapBackgroundAsset,
    super.mapMode,
    super.mapShape,
    super.objectApiName,
    super.pageIcon,
    super.pulseWhen,
    super.radius,
    super.rotationField,
    super.shadow,
    super.shapeField,
    super.subLabelField,
    super.textSize,
    super.width,
    super.widthField,
    super.xField,
    super.yField,
    super.zoomToFit,
    super.onClick,
    super.onLongPress,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartSpacemapView(map: this, bound: bound)),
    );
  }
}

class _Tile {
  const _Tile({
    required this.row,
    required this.id,
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    required this.rotation,
    required this.shape,
    required this.label,
    required this.subLabel,
    required this.badge,
    required this.pulse,
    this.colour,
    this.border,
  });
  final Map<String, Object?> row;
  final Object? id;
  final double x, y, width, height, rotation;
  final String shape;
  final String label;
  final String subLabel;
  final String badge;
  final bool pulse;
  final String? colour;
  final String? border;

  _Tile copyWith(
          {double? x,
          double? y,
          double? width,
          double? height,
          double? rotation}) =>
      _Tile(
        row: row,
        id: id,
        x: x ?? this.x,
        y: y ?? this.y,
        width: width ?? this.width,
        height: height ?? this.height,
        rotation: rotation ?? this.rotation,
        shape: shape,
        label: label,
        subLabel: subLabel,
        badge: badge,
        pulse: pulse,
        colour: colour,
        border: border,
      );

  double get drawnHeight =>
      shape == 'Square' || shape == 'Round' ? width : height;
}

class _SmartSpacemapView extends StatefulWidget {
  const _SmartSpacemapView({required this.map, required this.bound});
  final SmartSpacemap map;
  final SmartBinding bound;
  @override
  State<_SmartSpacemapView> createState() => _SmartSpacemapViewState();
}

class _SmartSpacemapViewState extends State<_SmartSpacemapView>
    with SingleTickerProviderStateMixin {
  final TransformationController _transform = TransformationController();
  final TextEditingController _addingName = TextEditingController();
  final FocusNode _addingFocus = FocusNode();
  late final AnimationController _pulse;
  Object? _selectedLocal;
  _Tile? _draft;
  String? _adding;
  bool _confirmDelete = false;
  String _error = '';

  // Gesture state, mirroring the web pointer handling.
  _Tile? _gestureStart;
  Offset? _gestureOrigin;
  String _gestureMode = 'move';
  bool _gestureMoved = false;
  bool _gestureHeld = false;
  Timer? _holdTimer;

  @override
  void initState() {
    super.initState();
    _pulse =
        AnimationController(vsync: this, duration: const Duration(seconds: 1))
          ..repeat(reverse: true);
    _transform.addListener(_onTransform);
  }

  void _onTransform() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _holdTimer?.cancel();
    _pulse.dispose();
    _transform.dispose();
    _addingName.dispose();
    _addingFocus.dispose();
    super.dispose();
  }

  static String _fieldName(String value) => value.split('.').last;

  double _geometry(Map<String, Object?> row, String property, double fallback) {
    final String field = _fieldName(switch (property) {
      'x' => widget.map.xField,
      'y' => widget.map.yField,
      'width' => widget.map.widthField,
      'height' => widget.map.heightField,
      _ => widget.map.rotationField,
    });
    final Object? raw = row[field];
    final double? value =
        raw is num ? raw.toDouble() : double.tryParse(raw?.toString() ?? '');
    return value != null && value.isFinite ? value : fallback;
  }

  String? _look(Map<String, Object?> row, List<String> keys, String formula) {
    for (final String key in keys) {
      final Object? value = smartRowProperty(row, key);
      if (value != null && value.toString().isNotEmpty) return value.toString();
    }
    final String literal = formula.trim();
    if (literal.isNotEmpty &&
        !literal.startsWith('=') &&
        !literal.startsWith('@')) {
      return literal;
    }
    return null;
  }

  List<_Tile> get _tiles {
    final SmartSpacemap map = widget.map;
    return [
      for (final Map<String, Object?>? row in widget.bound.rows ?? const [])
        if (row != null)
          () {
            final String shapeField = _fieldName(map.shapeField);
            final String labelField = _fieldName(map.labelField);
            final String subField = _fieldName(map.subLabelField);
            final String badge =
                _look(row, const ['badge', 'badgeFormula'], map.badgeFormula) ??
                    '';
            final String pulse =
                _look(row, const ['pulse', 'pulseWhen'], map.pulseWhen) ?? '';
            return _Tile(
              row: row,
              id: row['Id'] ?? row['id'],
              x: _geometry(row, 'x', 0),
              y: _geometry(row, 'y', 0),
              width: _geometry(row, 'width', 96),
              height: _geometry(row, 'height', 72),
              rotation: _geometry(row, 'rotation', 0),
              shape: (row[shapeField] ?? map.mapShape).toString(),
              label: (row[labelField.isEmpty ? 'Name' : labelField] ?? '')
                  .toString(),
              subLabel: (row[subField] ?? '').toString(),
              badge: badge,
              pulse: pulse.toLowerCase() == 'true',
              colour: _look(row, const ['colour', 'color', 'colourFormula'],
                  map.colourFormula),
              border: _look(
                  row, const ['border', 'borderFormula'], map.borderFormula),
            );
          }(),
    ];
  }

  bool get _edit => widget.map.mapMode == 'Edit';
  bool get _disabled => widget.bound.disabled == true;
  double get _step => math.max(1, smartNumber(widget.map.gridSize, 1));
  double _snap(double value) => (value / _step).round() * _step;

  Object? get _selected => widget.bound.value ?? _selectedLocal;

  void _fire(String event, _Tile tile) {
    if (_disabled) return;
    final Map<String, Object?> payload = {
      'record': tile.row,
      'recordId': tile.id,
    };
    if (event == 'click') {
      widget.bound.onTap?.call(payload);
      widget.map.onClick?.call(payload);
    } else if (event == 'longPress') {
      widget.bound.onTap?.call({...payload, 'event': 'longPress'});
      widget.map.onLongPress?.call(payload);
    }
  }

  void _write(String action, Map<String, Object?> payload) {
    widget.bound.onTap?.call({'action': action, ...payload});
  }

  ImageProvider? _provider(String src) =>
      smartImageProvider(src, SmartAssetsScope.maybeOf(context));

  Widget _headerButton(String label, VoidCallback? onTap) {
    return Semantics(
      button: true,
      enabled: onTap != null,
      label: label,
      onTap: onTap,
      child: MouseRegion(
        cursor:
            onTap == null ? SystemMouseCursors.basic : SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          // A plain browser button: 1px line, 27 high, no room between two.
          child: Container(
            padding: const EdgeInsets.all(1),
            decoration: SmartDecoration(
              color: onTap == null
                  ? const Color(0x00000000)
                  : const Color(0xFFEFEFEF),
              border: Border.all(
                  color: onTap == null
                      ? const Color(0x75989898)
                      : const Color(0xFF767676)),
              borderRadius: BorderRadius.circular(3),
            ),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              color: onTap == null
                  ? const Color(0x70D8D8D8)
                  : const Color(0xFFEFEFEF),
              child: WebText(
                label,
                style: smartTextStyle(
                    fontSize: 14, color: const Color(0xFF1D1D1F), height: 1.5),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _editHeader() {
    // The form to add an item has a line of its own.
    final List<Widget> form = [];
    final List<Widget> children = [];
    if (_adding == null) {
      children.add(_headerButton('Add item', () {
        setState(() {
          _adding = '';
          _addingName.clear();
        });
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _addingFocus.requestFocus();
        });
      }));
    } else {
      form.addAll([
        SizedBox(
          width: 218,
          height: 27,
          child: Semantics(
            textField: true,
            label: 'Item name',
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              decoration: SmartDecoration(
                color: const Color(0xFFFFFFFF),
                border: Border.all(color: const Color(0xFF767676)),
                borderRadius: BorderRadius.circular(2),
                boxShadow: const <BoxShadow>[
                  BoxShadow(color: Color(0x73007AFF), spreadRadius: 3),
                ],
              ),
              child: ValueListenableBuilder<TextEditingValue>(
                valueListenable: _addingName,
                builder: (context, value, child) => Stack(
                  alignment: Alignment.centerLeft,
                  children: [
                    if (value.text.isEmpty)
                      WebText('Item name',
                          style: smartTextStyle(
                              fontSize: 14,
                              color: const Color(0xFF757575),
                              height: 1.5)),
                    child!,
                  ],
                ),
                child: EditableText(
                  controller: _addingName,
                  focusNode: _addingFocus,
                  style: smartInputStyle(
                      context,
                      smartTextStyle(
                          fontSize: 14, color: const Color(0xFF1D1D1F))),
                  cursorColor: const Color(0xFF1D1D1F),
                  backgroundCursorColor: const Color(0xFF8E8E93),
                  onSubmitted: (_) => _submitAdd(),
                ),
              ),
            ),
          ),
        ),
        _headerButton('Add', _submitAdd),
        _headerButton('Cancel', () => setState(() => _adding = null)),
      ]);
    }
    if (_confirmDelete && _selected != null) {
      children.addAll([
        _headerButton('Delete it', () {
          final Object? id = _selected;
          setState(() {
            _confirmDelete = false;
            _selectedLocal = null;
          });
          _write('delete', {'recordId': id});
        }),
        _headerButton('Keep it', () => setState(() => _confirmDelete = false)),
      ]);
    } else {
      children.add(_headerButton(
          'Delete item',
          _selected == null
              ? null
              : () => setState(() => _confirmDelete = true)));
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (form.isNotEmpty) Wrap(children: form),
        Wrap(children: children),
      ],
    );
  }

  void _submitAdd() {
    final String name = _addingName.text.trim();
    setState(() => _adding = null);
    if (name.isEmpty) return;
    final String field = _fieldName(widget.map.labelField);
    _write('add', {
      'values': {field.isEmpty ? 'Name' : field: name},
    });
  }

  @override
  Widget build(BuildContext context) {
    final SmartSpacemap map = widget.map;
    final List<_Tile> tiles = _tiles;
    final double contentWidth = tiles.fold<double>(
        1, (double m, _Tile t) => math.max(m, t.x + t.width));
    final double contentHeight = tiles.fold<double>(
        1, (double m, _Tile t) => math.max(m, t.y + t.height));
    final double fontSize = smartNumber(map.textSize, 16);
    final bool reducedMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final String error =
        _error.isNotEmpty ? _error : (widget.bound.error ?? '');

    Widget tileWidget(_Tile tile, double scale) {
      final bool selected =
          _selected != null && _selected.toString() == tile.id?.toString();
      final Color background = smartColor(tile.colour) ??
          smartColor(map.backgroundColor) ??
          const Color(0xFFFFFFFF);
      final Color borderColor = smartColor(tile.border) ??
          smartColor(map.borderColor) ??
          const Color(0xFFDDDDDD);
      final double radius = tile.shape == 'Round' || tile.shape == 'Oval'
          ? math.min(tile.width, tile.drawnHeight) / 2
          : smartNumber(map.radius, 10);
      Widget content = Column(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (tile.shape == 'Icon' && smartIcons.containsKey(map.iconId))
            SizedBox(
              width: fontSize * 1.5,
              height: fontSize * 1.5,
              child: SmartIconGlyph(
                iconId: map.iconId,
                color: smartColor(map.labelColor) ?? const Color(0xFF1D1D1F),
                customColor: true,
              ),
            ),
          WebText(
            tile.label,
            textAlign: TextAlign.center,
            style: smartTextStyle(
              fontSize: fontSize,
              color: smartColor(map.labelColor) ?? const Color(0xFF1D1D1F),
              fontWeight: FontWeight.w700,
              height: 1.5,
            ),
          ),
          if (tile.subLabel.isNotEmpty)
            WebText(
              tile.subLabel,
              textAlign: TextAlign.center,
              style: smartTextStyle(
                fontSize: fontSize * 0.8125,
                color: smartColor(map.labelColor) ?? const Color(0xFF1D1D1F),
                height: 1.5,
              ),
            ),
          if (tile.badge.isNotEmpty)
            WebText(
              tile.badge,
              textAlign: TextAlign.center,
              style: smartTextStyle(
                fontSize: fontSize,
                color: smartColor(map.labelColor) ?? const Color(0xFF1D1D1F),
                height: 1.5,
              ),
            ),
        ],
      );
      content = Container(
        width: tile.width,
        height: tile.drawnHeight,
        alignment: Alignment.center,
        decoration: SmartDecoration(
          color: background,
          border: Border(
            left: BorderSide(
                color: borderColor, width: tile.shape == 'Bench' ? 6 : 1),
            right: BorderSide(
                color: borderColor, width: tile.shape == 'Bench' ? 6 : 1),
            top: BorderSide(color: borderColor),
            bottom: BorderSide(color: borderColor),
          ),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: map.shadow == 'none'
              ? null
              : const [
                  BoxShadow(
                      color: Color(0x22000000),
                      offset: Offset(0, 2),
                      blurRadius: 6)
                ],
        ),
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            // Text taller than the tile sticks out above and below.
            Positioned.fill(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: OverflowBox(
                    minHeight: 0,
                    maxHeight: double.infinity,
                    child: content),
              ),
            ),
            if (selected)
              // An outline: outside the tile's own line.
              Positioned(
                left: tile.shape == 'Bench' ? -8 : -3,
                right: tile.shape == 'Bench' ? -8 : -3,
                top: -3,
                bottom: -3,
                child: IgnorePointer(
                  child: DecoratedBox(
                    decoration: SmartDecoration(
                      border:
                          Border.all(color: const Color(0xFF007AFF), width: 2),
                      borderRadius: BorderRadius.circular(radius + 2),
                    ),
                  ),
                ),
              ),
            if (_edit) ...[
              Positioned(
                right: 0,
                bottom: 0,
                child: MouseRegion(
                  cursor: SystemMouseCursors.resizeUpLeftDownRight,
                  child: Listener(
                    behavior: HitTestBehavior.opaque,
                    onPointerDown: (PointerDownEvent e) =>
                        _startGesture(e.position, tile, 'resize'),
                    onPointerMove: (PointerMoveEvent e) =>
                        _moveGesture(e.position, scale),
                    onPointerUp: (_) => _endGesture(tile),
                    onPointerCancel: (_) => _cancelGesture(),
                    child: WebText('↘',
                        style: smartTextStyle(
                            fontSize: fontSize,
                            color: smartColor(map.labelColor) ??
                                const Color(0xFF1D1D1F))),
                  ),
                ),
              ),
              Positioned(
                right: 0,
                top: 0,
                child: MouseRegion(
                  cursor: SystemMouseCursors.grab,
                  child: Listener(
                    behavior: HitTestBehavior.opaque,
                    onPointerDown: (PointerDownEvent e) =>
                        _startGesture(e.position, tile, 'rotate'),
                    onPointerMove: (PointerMoveEvent e) =>
                        _moveGesture(e.position, scale),
                    onPointerUp: (_) => _endGesture(tile),
                    onPointerCancel: (_) => _cancelGesture(),
                    child: WebText('↻',
                        style: smartTextStyle(
                            fontSize: fontSize,
                            color: smartColor(map.labelColor) ??
                                const Color(0xFF1D1D1F))),
                  ),
                ),
              ),
            ],
          ],
        ),
      );
      if (tile.pulse && !reducedMotion) {
        content = AnimatedBuilder(
          animation: _pulse,
          builder: (BuildContext context, Widget? child) => Opacity(
            opacity: 1 - 0.45 * Curves.easeInOut.transform(_pulse.value),
            child: child,
          ),
          child: content,
        );
      }
      content = Transform.rotate(
        angle: tile.rotation * math.pi / 180,
        child: content,
      );
      return Semantics(
        button: true,
        selected: selected,
        enabled: !_disabled,
        label: tile.subLabel.isEmpty
            ? tile.label
            : '${tile.label} ${tile.subLabel}',
        onTap: _disabled
            ? null
            : () {
                setState(() => _selectedLocal = tile.id);
                if (!_edit) _fire('click', tile);
              },
        child: Focus(
          onKeyEvent: (FocusNode node, KeyEvent event) {
            if (event is KeyDownEvent &&
                (event.logicalKey == LogicalKeyboardKey.enter ||
                    event.logicalKey == LogicalKeyboardKey.space)) {
              setState(() => _selectedLocal = tile.id);
              if (!_edit) _fire('click', tile);
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          // Raw pointer events, like the web: the viewport pan must not
          // steal a tile tap/drag through the gesture arena.
          child: Listener(
            behavior: HitTestBehavior.opaque,
            onPointerDown: (PointerDownEvent e) {
              if (_disabled) return;
              _startGesture(e.position, tile, 'move');
              if (!_edit) {
                _holdTimer = Timer(const Duration(milliseconds: 550), () {
                  if (_gestureStart != null && !_gestureMoved) {
                    _gestureHeld = true;
                    _fire('longPress', tile);
                  }
                });
              }
            },
            onPointerMove: (PointerMoveEvent e) =>
                _moveGesture(e.position, scale),
            onPointerUp: (_) => _endGesture(tile),
            onPointerCancel: (_) => _cancelGesture(),
            child: content,
          ),
        ),
      );
    }

    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: (map.label?.isNotEmpty ?? false) ? map.label! : 'Space map',
      enabled: !_disabled,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_edit) _editHeader(),
          if (error.isNotEmpty)
            Semantics(
              liveRegion: true,
              child: WebText(error,
                  style: smartTextStyle(
                      fontSize: 14, color: const Color(0xFFB42318))),
            ),
          Expanded(
            child: LayoutBuilder(
              builder: (BuildContext context, BoxConstraints constraints) {
                final double scale = map.zoomToFit &&
                        constraints.maxWidth > 0 &&
                        constraints.maxHeight > 0
                    ? math.min(constraints.maxWidth / contentWidth,
                        constraints.maxHeight / contentHeight)
                    : 1;
                final Matrix4 matrix = _transform.value;
                final double panX = matrix.storage[12];
                final double panY = matrix.storage[13];
                final Rect visible = Rect.fromLTWH(
                  -panX / scale - 64,
                  -panY / scale - 64,
                  constraints.maxWidth / scale + 128,
                  constraints.maxHeight / scale + 128,
                );
                final ImageProvider? backgroundImage =
                    map.mapBackground == 'Image'
                        ? _provider(map.mapBackgroundAsset)
                        : null;
                return Stack(
                  children: [
                    if (map.mapBackground == 'Grid')
                      Positioned.fill(
                        child: CustomPaint(
                          painter: _GridPainter(step: _step * scale),
                        ),
                      ),
                    if (backgroundImage != null)
                      Positioned.fill(
                        child: Image(
                          image: backgroundImage,
                          fit: BoxFit.contain,
                          alignment: Alignment.topLeft,
                          errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                        ),
                      ),
                    InteractiveViewer(
                      transformationController: _transform,
                      constrained: false,
                      scaleEnabled: false,
                      panEnabled: !_edit,
                      boundaryMargin: const EdgeInsets.all(double.infinity),
                      child: SizedBox(
                        width: contentWidth * scale,
                        height: contentHeight * scale,
                        child: Stack(
                          clipBehavior: Clip.none,
                          children: [
                            for (final _Tile tile in tiles)
                              if (visible.overlaps(Rect.fromLTWH(tile.x, tile.y,
                                  tile.width, tile.drawnHeight)))
                                Positioned(
                                  left: (_draft?.id == tile.id
                                          ? _draft!.x
                                          : tile.x) *
                                      scale,
                                  top: (_draft?.id == tile.id
                                          ? _draft!.y
                                          : tile.y) *
                                      scale,
                                  child: Transform.scale(
                                    scale: scale,
                                    alignment: Alignment.topLeft,
                                    child: tileWidget(
                                        _draft?.id == tile.id ? _draft! : tile,
                                        scale),
                                  ),
                                ),
                          ],
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  void _cancelGesture() {
    _holdTimer?.cancel();
    _gestureStart = null;
    _gestureOrigin = null;
    if (mounted) setState(() => _draft = null);
  }

  void _startGesture(Offset origin, _Tile tile, String mode) {
    if (_disabled || _gestureStart != null) return;
    _gestureStart = tile;
    _gestureOrigin = origin;
    _gestureMode = mode;
    _gestureMoved = false;
    _gestureHeld = false;
    setState(() => _selectedLocal = tile.id);
  }

  void _moveGesture(Offset position, double scale) {
    final _Tile? start = _gestureStart;
    final Offset? origin = _gestureOrigin;
    if (start == null || origin == null) return;
    final double dx = (position.dx - origin.dx) / scale;
    final double dy = (position.dy - origin.dy) / scale;
    if (dx.abs() + dy.abs() < 3 && !_gestureMoved) return;
    _holdTimer?.cancel();
    _gestureMoved = true;
    if (!_edit) return;
    final _Tile next = switch (_gestureMode) {
      'resize' => start.copyWith(
          width: math.max(_step, _snap(start.width + dx)),
          height: math.max(_step, _snap(start.height + dy)),
        ),
      'rotate' =>
        start.copyWith(rotation: (start.rotation + dx).roundToDouble()),
      _ => start.copyWith(
          x: math.max(0, _snap(start.x + dx)),
          y: math.max(0, _snap(start.y + dy)),
        ),
    };
    setState(() => _draft = next);
  }

  void _endGesture(_Tile tile) {
    _holdTimer?.cancel();
    final _Tile? start = _gestureStart;
    if (start == null) return;
    final _Tile? draft = _draft;
    final bool moved = _gestureMoved;
    final bool held = _gestureHeld;
    _gestureStart = null;
    _gestureOrigin = null;
    setState(() => _draft = null);
    if (!_edit) {
      if (!held && !moved) _fire('click', tile);
      return;
    }
    if (draft == null) return;
    final SmartSpacemap map = widget.map;
    final Map<String, Object?> values = {};
    void put(String field, double before, double after) {
      final String name = _fieldName(field);
      if (name.isNotEmpty && before != after) values[name] = after;
    }

    put(map.xField, start.x, draft.x);
    put(map.yField, start.y, draft.y);
    put(map.widthField, start.width, draft.width);
    put(map.heightField, start.height, draft.height);
    put(map.rotationField, start.rotation, draft.rotation);
    if (values.isEmpty) return;
    final Map<String, Object?> updated = {...tile.row, ...values};
    _write('update', {'recordId': tile.id, 'values': values});
    widget.bound.onChange?.call(updated);
    widget.map.onChange?.call(updated);
  }
}

class _GridPainter extends CustomPainter {
  const _GridPainter({required this.step});
  final double step;
  @override
  void paint(Canvas canvas, Size size) {
    // Lines 1px wide, each at the start of its square; squares no wider than
    // their line are all line.
    final Paint paint = Paint()..color = const Color(0xFFDDDDDD);
    canvas.clipRect(Offset.zero & size);
    if (step <= 1) {
      canvas.drawRect(Offset.zero & size, paint);
      return;
    }
    for (double x = 0; x < size.width; x += step) {
      canvas.drawRect(Rect.fromLTWH(x, 0, 1, size.height), paint);
    }
    for (double y = 0; y < size.height; y += step) {
      canvas.drawRect(Rect.fromLTWH(0, y, size.width, 1), paint);
    }
  }

  @override
  bool shouldRepaint(_GridPainter oldDelegate) => oldDelegate.step != step;
}
