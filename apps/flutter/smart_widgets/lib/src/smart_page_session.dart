// What an open page holds and shows while people use it: the values its
// parts have (@ThisPage.CashBox.Value), message boxes and pop-up screens.
// Shared by the generated web app and the phone shell. No app or page is
// named here.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart'
    show
        GestureBinding,
        HitTestEntry,
        HitTestTarget,
        PointerDeviceKind,
        PointerDownEvent,
        PointerEvent;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart'
    show HardwareKeyboard, KeyEvent, LogicalKeyboardKey;
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_device_key.dart';
import 'smart_formula.dart';
import 'smart_page_data.dart';
import 'smart_render_helpers.dart';
import 'smart_taps.dart';

/// A part's name inside formulas: spaces and hyphens become _.
String? smartPartName(Object? name) {
  if (name is! String) return null;
  final String token = name.trim().replaceAll(RegExp(r'[ -]+'), '_');
  return RegExp(r'^[A-Za-z][A-Za-z0-9_]{0,79}$').hasMatch(token) ? token : null;
}

/// What formulas call one page of a MultiPage: its Page key, else its name.
String smartPageKey(Map<Object?, Object?> page, int position) {
  final Object? properties = page['properties'];
  final Object? own = properties is Map ? properties['pageKey'] : null;
  if (own is String && own.trim().isNotEmpty) return own.trim();
  final Object? label = page['label'];
  return label is String && label.isNotEmpty ? label : '$position';
}

/// The pages of a MultiPage by tab number, as SCREEN(page, MultiPage, n)
/// names them. A tab keeps its number when others are moved or deleted; ''
/// = no page has that number.
List<String> smartPageTabs(List<Object?> pages) {
  final Map<int, String> tabs = <int, String>{};
  for (int position = 0; position < pages.length; position++) {
    final Object? page = pages[position];
    if (page is! Map) continue;
    final Object? builder = page['builder'];
    final int? own =
        int.tryParse('${builder is Map ? builder['pageIndex'] : null}');
    final int number = own != null && own >= 0 && own < 1000 ? own : position;
    tabs.putIfAbsent(number, () => smartPageKey(page, position));
  }
  return <String>[
    for (int number = 0; number <= tabs.keys.fold<int>(-1, math.max); number++)
      tabs[number] ?? '',
  ];
}

/// What readers of @ThisPage.Name.Selected.* see after an event
/// (web componentStateFromEvent); null when the event picks nothing, such
/// as a plain button tap.
Map<String, Object?>? smartStateFromEvent(Object? value) {
  Object? plain(Object? item) =>
      item is String || item is bool || (item is num && item.isFinite)
          ? item
          : null;
  String text(Object? item) {
    final Object? shown = plain(item);
    if (shown is double && shown == shown.roundToDouble()) {
      return shown.toStringAsFixed(0);
    }
    return shown == null ? '' : '$shown';
  }

  if (plain(value) != null) {
    return <String, Object?>{
      'Id': text(value),
      'Name': text(value),
      'Value': value,
      'Text': text(value),
      'Field': '',
      'Criteria': '',
    };
  }
  if (value is! Map) return null;
  final Object? record = value['record'];
  final Map<Object?, Object?>? row = record is Map
      ? record
      : value.containsKey('Id') || value.containsKey('id')
          ? value
          : null;
  final Object? own = plain(value['value']);
  final String id = text(row?['Id'] ?? row?['id'] ?? own);
  if (id.isEmpty && own == null) return null;
  final String name =
      text(value['label'] ?? row?['Name'] ?? row?['name'] ?? own ?? id);
  return <String, Object?>{
    'Id': id,
    'Name': name,
    'Value': own ?? id,
    'Text': name,
    'Field': text(row?['Field'] ?? row?['__collectionCriteriaField']),
    'Criteria': text(row?['Criteria'] ?? row?['__collectionCriteria']),
  };
}

/// The values of one open page, by part name (any case).
class SmartPageValues {
  SmartPageValues({
    this.names = const <String, String>{},
    this.recordId = '',
    this.collections = const <String, List<String>>{},
    this.clears = const <String, List<String>>{},
  });

  /// Component id -> the COLLECTION names its pick is also known by.
  final Map<String, List<String>> collections;

  /// "part:name" or "value:key" -> what a change of it clears: picking
  /// another category forgets the item picked under the old one.
  final Map<String, List<String>> clears;

  /// Parts cleared since the last call of [takeCleared].
  final Set<String> _cleared = <String>{};

  void _clear(String root) {
    for (final String target in clears[root] ?? const <String>[]) {
      final String key = target.substring(target.indexOf(':') + 1);
      if (target.startsWith('part:')) {
        final Map<String, Object?>? part = _parts[key];
        if (part == null || !part.containsKey('Selected')) continue;
        part
          ..remove('Selected')
          ..remove('Value')
          ..remove('Text');
        _changed.add(_spelling[key] ?? key);
        _cleared.add(key);
      } else if (_saved.containsKey(key)) {
        _saved.remove(key);
        for (final Map<String, Object?> part in _parts.values) {
          part.remove(key);
        }
        _changed.add(key);
      }
    }
  }

  List<String> takeCleared() {
    final List<String> parts = _cleared.toList();
    _cleared.clear();
    return parts;
  }

  /// This device's key: @ThisPage.Device.Key, and the till the server
  /// finds with it. The app sets it once when it starts.
  static String deviceKey = '';

  /// The device this window follows (a customer display opened by its
  /// till): @ThisPage.Device.MirrorKey. Blank for every other window.
  static String mirrorKey = '';

  /// Component id -> its name on the page.
  final Map<String, String> names;

  /// The record the page was opened for: @ThisPage.Input.recordId.
  final String recordId;

  final Map<String, Map<String, Object?>> _parts =
      <String, Map<String, Object?>>{};
  final Map<String, String> _spelling = <String, String>{};
  final Map<String, Object?> _saved = <String, Object?>{};
  final Set<String> _changed = <String>{};

  Map<String, Object?> _part(String name) {
    final String key = name.toLowerCase();
    _spelling.putIfAbsent(key, () => name);
    return _parts.putIfAbsent(key, () => <String, Object?>{});
  }

  /// The component with this name, or null.
  String? idOf(String name) {
    for (final MapEntry<String, String> entry in names.entries) {
      if (entry.value.toLowerCase() == name.toLowerCase()) return entry.key;
    }
    return null;
  }

  Object? operator [](String name) => _parts[name.toLowerCase()]?['Value'];

  void _hold(String name, Map<String, Object?> state) {
    final Map<String, Object?> part = _part(name);
    part['Value'] = state['Value'];
    part['Text'] = state['Text'];
    part['Selected'] = state;
    _changed.add(name);
    _clear('part:${name.toLowerCase()}');
  }

  /// A tap or typing in component [id]. True when readers see something new.
  bool publish(String id, Object? value) {
    final String? name = names[id];
    final Map<String, Object?>? state = smartStateFromEvent(value);
    if (name == null || state == null) return false;
    final Object? before = _parts[name.toLowerCase()]?['Selected'];
    if (before is Map) {
      // The same pick reported again, with less detail.
      if (value is! Map &&
          (state['Id'] != '' && before['Id'] == state['Id'] ||
              before['Value'] == value)) {
        return false;
      }
      if (state.entries.every((MapEntry<String, Object?> entry) =>
          before[entry.key] == entry.value)) {
        return false;
      }
    }
    _hold(name, state);
    for (final String other in collections[id] ?? const <String>[]) {
      _hold(other, state);
    }
    return true;
  }

  /// @ThisPage.Name.Value := value, from an action.
  void set(String name, Object? value) {
    _hold(
        name,
        smartStateFromEvent(value) ??
            <String, Object?>{
              'Id': '',
              'Name': '',
              'Value': value,
              'Text': '',
              'Field': '',
              'Criteria': '',
            });
    _changed.remove(name);
  }

  void setProperty(String name, String property, Object? value) {
    _part(name)[property] = value;
    if (_saved.containsKey(property) && _saved[property] == value) return;
    _saved[property] = value;
    _clear('value:$property');
  }

  /// A value of the page itself (the order a table is sorted in).
  void save(String name, Object? value) => _saved[name] = value;

  bool get hasChanged => _changed.isNotEmpty;

  /// The names changed and not yet asked for.
  Set<String> get changedNames => <String>{..._changed};

  /// The names changed since the last call: what reads them is out of date.
  List<String> takeChanged() {
    final List<String> names = _changed.toList();
    _changed.clear();
    return names;
  }

  /// The server did not get them: they still count as changed.
  void putBack(List<String> names) => _changed.addAll(names);

  /// As the server reads them; [event] is what the tapped part sent.
  Map<String, Object?> toJson({Object? event, bool withEvent = false}) =>
      <String, Object?>{
        ..._saved,
        'ThisPage': <String, Object?>{
          for (final MapEntry<String, Map<String, Object?>> entry
              in _parts.entries)
            _spelling[entry.key]!: entry.value,
          'Input': <String, Object?>{'recordId': recordId},
          if (deviceKey.isNotEmpty)
            'Device': <String, Object?>{
              'Key': deviceKey,
              if (mirrorKey.isNotEmpty) 'MirrorKey': mirrorKey,
            },
        },
        if (withEvent)
          'event': event is Map
              ? <String, Object?>{
                  for (final MapEntry<Object?, Object?> entry in event.entries)
                    if (entry.key is String) '${entry.key}': entry.value,
                  if (event['recordId'] == null && event['record'] is Map)
                    'recordId': (event['record'] as Map)['Id'],
                }
              : <String, Object?>{'value': event},
      };
}

/// Whether the person last pressed the screen rather than a key. A browser
/// tints the focused OK of a message only when no press came before it: a
/// message shown as the page opens, or after a key.
class _LastPress {
  static bool pressed = false;

  static void _pointer(PointerEvent event) {
    if (event is PointerDownEvent) pressed = true;
  }

  static bool _key(KeyEvent event) {
    pressed = false;
    return false;
  }

  /// Starts watching; asked again it changes nothing.
  static void watch() {
    HardwareKeyboard.instance
      ..removeHandler(_key)
      ..addHandler(_key);
    if (_watching) return;
    _watching = true;
    GestureBinding.instance.pointerRouter.addGlobalRoute(_pointer);
  }

  static bool _watching = false;
}

/// CONFIRMSCREEN / INFOSCREEN (web messageScreen.ts): true for OK or Yes.
Future<bool> showSmartMessage(
  BuildContext context, {
  required String message,
  bool confirm = false,
  String style = '',
  String size = '',
}) async {
  final bool danger = style.trim().toLowerCase() == 'danger';
  final bool tinted = !_LastPress.pressed;
  final String look = size.trim().toLowerCase();
  final (double width, double letters, EdgeInsets room, double button) =
      switch (look) {
    'small' => (320.0, 14.0, const EdgeInsets.fromLTRB(16, 16, 16, 12), 44.0),
    'large' => (520.0, 17.0, const EdgeInsets.fromLTRB(24, 24, 24, 20), 52.0),
    _ => (380.0, 15.0, const EdgeInsets.fromLTRB(20, 20, 20, 16), 44.0),
  };
  final bool? answer = await Navigator.of(context, rootNavigator: true)
      .push<bool>(_SmartScreenRoute<bool>(
    barrier: const Color(0x590F172A),
    // Escape or Back: No to a question, OK to a message.
    backValue: !confirm,
    enterValue: true,
    builder: (BuildContext context) {
      Widget choice(String label, bool value) {
        final bool red = danger && value;
        return Expanded(
          child: _MessageButton(
            label: label,
            height: button,
            red: red,
            focused: value && tinted,
            style: smartTextStyle(
              fontSize: letters,
              height: 1.45,
              color: red ? const Color(0xFFFFFFFF) : const Color(0xFF007AFF),
              fontWeight: value ? FontWeight.w600 : FontWeight.w400,
            ),
            onTap: () => Navigator.of(context).pop(value),
          ),
        );
      }

      const BorderSide line = BorderSide(color: Color(0x2E3C3C43));
      return Semantics(
        scopesRoute: true,
        explicitChildNodes: true,
        child: Container(
          width: math.min(width, MediaQuery.sizeOf(context).width * 0.92),
          decoration: BoxDecoration(
            color: const Color(0xFFFFFFFF),
            borderRadius: BorderRadius.circular(12),
            boxShadow: const <BoxShadow>[
              BoxShadow(
                  color: Color(0x47000000),
                  offset: Offset(0, 18),
                  blurRadius: 50),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Flexible(
                  child: SingleChildScrollView(
                    padding: room,
                    child: WebText(
                      message,
                      textAlign: TextAlign.center,
                      style: smartTextStyle(
                          fontSize: letters,
                          height: 1.45,
                          color: const Color(0xFF1D1D1F)),
                    ),
                  ),
                ),
                DecoratedBox(
                  decoration: const BoxDecoration(border: Border(top: line)),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Row(children: <Widget>[
                      if (confirm) ...<Widget>[
                        choice('No', false),
                        Container(
                            width: 1,
                            height: button,
                            color: const Color(0x2E3C3C43)),
                      ],
                      choice(confirm ? 'Yes' : 'OK', true),
                    ]),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    },
  ));
  return answer ?? !confirm;
}

class _MessageButton extends StatefulWidget {
  const _MessageButton({
    required this.label,
    required this.height,
    required this.red,
    required this.focused,
    required this.style,
    required this.onTap,
  });

  final String label;
  final double height;
  final bool red;
  final bool focused;
  final TextStyle style;
  final VoidCallback onTap;

  @override
  State<_MessageButton> createState() => _MessageButtonState();
}

class _MessageButtonState extends State<_MessageButton> {
  bool _over = false;

  @override
  Widget build(BuildContext context) {
    final bool lit = _over || widget.focused;
    return Semantics(
      button: true,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => setState(() => _over = true),
        onExit: (_) => setState(() => _over = false),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          child: Container(
            constraints: BoxConstraints(minHeight: widget.height),
            alignment: Alignment.center,
            color: widget.red
                ? (lit ? const Color(0xFFD70015) : const Color(0xFFFF3B30))
                : (lit ? const Color(0x14007AFF) : const Color(0x00000000)),
            child: WebText(widget.label,
                textAlign: TextAlign.center, style: widget.style),
          ),
        ),
      ),
    );
  }
}

/// How SCREEN(page, mode) shows a page over the open one.
enum SmartScreenMode { popup, fullscreen, forced }

/// What SCREEN asks for: which page, for which record, on which tab.
class SmartScreenRequest {
  const SmartScreenRequest({
    this.page = '',
    this.recordId = '',
    this.popup,
    this.multiPage = '',
    this.tab = 0,
  });

  final String page;
  final String recordId;

  /// Null opens the page in this window.
  final SmartScreenMode? popup;

  /// The MultiPage to open on tab [tab]; blank for none.
  final String multiPage;
  final int tab;
}

/// Opens [page] over the current one and completes when it closes (web
/// FormulaScreenDialog): a pop-up keeps the page's own shape; on a phone it
/// is a full page with Back; fullscreen and forced close only from inside.
Future<void> openSmartScreen(
  BuildContext context, {
  required WidgetBuilder page,
  required double canvasWidth,
  required double canvasHeight,
  SmartScreenMode mode = SmartScreenMode.popup,
}) {
  final bool locked = mode != SmartScreenMode.popup;
  final _SmartScreenRoute<void> route = _SmartScreenRoute<void>(
    barrier: const Color(0x730F172A),
    canGoBack: !locked,
    builder: (BuildContext context) {
      final Size screen = MediaQuery.sizeOf(context);
      final bool full =
          mode == SmartScreenMode.fullscreen || screen.width <= 599;
      void close() => Navigator.of(context).maybePop();
      if (full) {
        return SizedBox.fromSize(
          size: screen,
          child: ColoredBox(
            color: const Color(0xFFFFFFFF),
            child: Column(children: <Widget>[
              if (!locked) _BackBar(onTap: close),
              Expanded(child: page(context)),
            ]),
          ),
        );
      }
      final double shape = canvasWidth / math.max(1, canvasHeight);
      final double width = <double>[
        screen.width * 0.94,
        canvasWidth,
        (screen.height * 0.94 - 4) * shape,
      ].reduce(math.min);
      return _PopupSheet(
        width: width,
        height: width / shape,
        onClose: locked ? null : close,
        child: Builder(builder: page),
      );
    },
  );
  unawaited(Navigator.of(context, rootNavigator: true).push<void>(route));
  return route.closed.future;
}

/// CLOSESCREEN(): closes the pop-up that holds [context], also when
/// another one was opened over it. False on a page that is no pop-up.
bool closeSmartScreen(BuildContext context) {
  final ModalRoute<Object?>? route = ModalRoute.of(context);
  if (route is! _SmartScreenRoute<void>) return false;
  if (route.isCurrent) {
    route.navigator?.pop();
  } else {
    route.navigator?.removeRoute(route);
  }
  return true;
}

/// A small window of the app itself (paired screens, which till): round
/// close button at the top left, swipe down to close.
Future<void> showSmartWindow(BuildContext context,
        {required double width, required WidgetBuilder builder}) =>
    Navigator.of(context, rootNavigator: true)
        .push<void>(_SmartScreenRoute<void>(
      barrier: const Color(0x590F172A),
      builder: (BuildContext context) {
        final Size screen = MediaQuery.sizeOf(context);
        return ConstrainedBox(
          constraints: BoxConstraints(maxHeight: screen.height * 0.94),
          child: _PopupSheet(
            width: math.min(width, screen.width * 0.94),
            onClose: () => Navigator.of(context).maybePop(),
            shadow: const BoxShadow(
                color: Color(0x47000000),
                offset: Offset(0, 18),
                blurRadius: 50),
            child: SingleChildScrollView(child: Builder(builder: builder)),
          ),
        );
      },
    ));

class _BackBar extends StatelessWidget {
  const _BackBar({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Container(
        height: 48,
        padding: const EdgeInsets.symmetric(horizontal: 8),
        alignment: Alignment.centerLeft,
        decoration: const BoxDecoration(
          color: Color(0xFFFFFFFF),
          border: Border(bottom: BorderSide(color: Color(0x1A0F172A))),
        ),
        child: Semantics(
          button: true,
          label: 'Back',
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: WebText('‹ Back',
                  style: smartTextStyle(
                      fontSize: 16,
                      height: 1,
                      color: const Color(0xFF2563EB),
                      fontWeight: FontWeight.w600)),
            ),
          ),
        ),
      );
}

/// The pop-up itself: its corners follow the page's own full-size sheet
/// (web matchSheetRadius), and a finger can swipe it down to close it.
class _PopupSheet extends StatefulWidget {
  const _PopupSheet({
    required this.width,
    this.height,
    required this.onClose,
    this.shadow = const BoxShadow(
        color: Color(0x59000000), offset: Offset(0, 24), blurRadius: 64),
    required this.child,
  });

  final double width;

  /// Null: as high as what is in it.
  final double? height;
  final BoxShadow shadow;

  /// Null when only the page itself closes it.
  final VoidCallback? onClose;
  final Widget child;

  @override
  State<_PopupSheet> createState() => _PopupSheetState();
}

class _PopupSheetState extends State<_PopupSheet>
    with SingleTickerProviderStateMixin {
  final GlobalKey _box = GlobalKey();
  final List<Timer> _looks = <Timer>[];
  late final AnimationController _slide;
  double _radius = 12;

  // The finger: where and when it came down; whether it moves the sheet.
  int? _finger;
  Offset _from = Offset.zero;
  Duration _since = Duration.zero;
  bool _dragging = false;
  bool _leaving = false;

  @override
  void initState() {
    super.initState();
    _slide = AnimationController.unbounded(vsync: this);
    // The page is drawn a moment after the pop-up opens.
    for (final int wait in const <int>[0, 150, 600]) {
      _looks.add(Timer(Duration(milliseconds: wait), _matchCorners));
    }
  }

  @override
  void dispose() {
    for (final Timer timer in _looks) {
      timer.cancel();
    }
    _slide.dispose();
    super.dispose();
  }

  void _matchCorners() {
    final RenderObject? box = _box.currentContext?.findRenderObject();
    if (!mounted || box is! RenderBox || !box.hasSize) return;
    double radius = 0;
    int seen = 0;
    void look(RenderObject object) {
      if (++seen > 2000) return;
      if (object is RenderDecoratedBox && object.hasSize) {
        final Decoration drawn = object.decoration;
        final BorderRadiusGeometry? corners =
            drawn is BoxDecoration ? drawn.borderRadius : null;
        if (corners is BorderRadius && corners.topLeft.x > radius) {
          final Rect own = MatrixUtils.transformRect(
              object.getTransformTo(box), Offset.zero & object.size);
          if ((own.width - box.size.width).abs() <= 3 &&
              (own.height - box.size.height).abs() <= 3) {
            radius = corners.topLeft.x;
          }
        }
      }
      object.visitChildren(look);
    }

    box.visitChildren(look);
    if (radius > 0 && radius != _radius) {
      setState(() => _radius = math.min(radius, 48));
    }
  }

  // Typing, and lists that are scrolled down, keep their own drags.
  bool _taken(Offset place) {
    final RenderObject? box = _box.currentContext?.findRenderObject();
    if (box is! RenderBox) return true;
    final BoxHitTestResult hit = BoxHitTestResult();
    box.hitTest(hit, position: box.globalToLocal(place));
    for (final HitTestEntry<HitTestTarget> entry in hit.path) {
      final HitTestTarget target = entry.target;
      if (target is RenderEditable) return true;
    }
    bool scrolled = false;
    void visit(Element element) {
      if (scrolled) return;
      if (element is StatefulElement && element.state is ScrollableState) {
        final ScrollableState list = element.state as ScrollableState;
        final RenderObject? shown = element.renderObject;
        if (axisDirectionToAxis(list.axisDirection) == Axis.vertical &&
            list.position.hasPixels &&
            list.position.pixels > 0 &&
            shown is RenderBox &&
            shown.hasSize &&
            (Offset.zero & shown.size).contains(shown.globalToLocal(place))) {
          scrolled = true;
          return;
        }
      }
      element.visitChildren(visit);
    }

    (_box.currentContext! as Element).visitChildren(visit);
    return scrolled;
  }

  void _down(PointerDownEvent event) {
    if (event.kind != PointerDeviceKind.touch || _leaving) return;
    if (_finger != null) {
      _back();
      return;
    }
    if (_taken(event.position)) return;
    _finger = event.pointer;
    _from = event.position;
    _since = event.timeStamp;
    _dragging = false;
  }

  void _move(PointerMoveEvent event) {
    if (event.pointer != _finger) return;
    final Offset moved = event.position - _from;
    if (!_dragging) {
      if (moved.dy < 8 && moved.dx.abs() < 8) return;
      // Sideways or upwards: an ordinary scroll, not a close.
      if (moved.dy <= 0 || moved.dx.abs() > moved.dy) {
        _finger = null;
        return;
      }
      _dragging = true;
    }
    _slide.value = math.max(0, moved.dy);
  }

  void _up(PointerUpEvent event) {
    if (event.pointer != _finger) return;
    final double way = _slide.value;
    final bool dragged = _dragging;
    final int took =
        math.max(1, (event.timeStamp - _since).inMilliseconds);
    if (dragged &&
        (way > math.min(140, (context.size?.height ?? 560) * 0.25) ||
            (way > 40 && way / took > 0.6))) {
      _finger = null;
      _leaving = true;
      unawaited(_slide
          .animateTo(MediaQuery.sizeOf(context).height,
              duration: const Duration(milliseconds: 200),
              curve: const Cubic(.4, 0, 1, 1))
          .whenComplete(() => widget.onClose?.call()));
      return;
    }
    _back();
  }

  void _back() {
    _finger = null;
    if (_dragging) {
      unawaited(_slide.animateTo(0,
          duration: const Duration(milliseconds: 180),
          curve: const Cubic(.2, .8, .2, 1)));
    }
    _dragging = false;
  }

  @override
  Widget build(BuildContext context) {
    final BorderRadius corners = BorderRadius.circular(_radius);
    final VoidCallback? close = widget.onClose;
    final Widget sheet = Container(
      width: widget.width,
      height: widget.height,
      decoration: BoxDecoration(
        color: const Color(0xFFFFFFFF),
        borderRadius: corners,
        boxShadow: <BoxShadow>[widget.shadow],
      ),
      child: ClipRRect(
        borderRadius: corners,
        child: Stack(key: _box, children: <Widget>[
          if (widget.height == null)
            widget.child
          else
            Positioned.fill(child: widget.child),
          if (close != null)
            Positioned(left: 10, top: 10, child: _RoundClose(onTap: close)),
        ]),
      ),
    );
    if (close == null) return sheet;
    return Listener(
      onPointerDown: _down,
      onPointerMove: _move,
      onPointerUp: _up,
      onPointerCancel: (_) => _back(),
      child: AnimatedBuilder(
        animation: _slide,
        builder: (BuildContext context, Widget? child) => Transform.translate(
          offset: Offset(0, _slide.value),
          child: Opacity(
            opacity: (1 - _slide.value / 800).clamp(0.6, 1).toDouble(),
            child: child,
          ),
        ),
        child: sheet,
      ),
    );
  }
}

class _RoundClose extends StatelessWidget {
  const _RoundClose({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: 'Close',
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            width: 30,
            height: 30,
            decoration: const BoxDecoration(
                color: Color(0x29787880), shape: BoxShape.circle),
            alignment: Alignment.center,
            child: const CustomPaint(
                size: Size.square(12), painter: _CrossPainter()),
          ),
        ),
      );
}

class _CrossPainter extends CustomPainter {
  const _CrossPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final Paint pen = Paint()
      ..color = const Color(0xBF3C3C43)
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(const Offset(2, 2), const Offset(10, 10), pen);
    canvas.drawLine(const Offset(10, 2), const Offset(2, 10), pen);
  }

  @override
  bool shouldRepaint(_CrossPainter oldDelegate) => false;
}

/// Opens and closes at once, like the published pop-ups.
class _SmartScreenRoute<T> extends PopupRoute<T> {
  _SmartScreenRoute({
    required this.builder,
    required this.barrier,
    this.canGoBack = true,
    this.backValue,
    this.enterValue,
  });

  final WidgetBuilder builder;
  final Color barrier;
  final bool canGoBack;
  final T? backValue;
  final T? enterValue;

  /// Completes when the screen is gone, however it was closed.
  final Completer<void> closed = Completer<void>();

  @override
  void dispose() {
    if (!closed.isCompleted) closed.complete();
    super.dispose();
  }

  @override
  Color get barrierColor => barrier;
  @override
  bool get barrierDismissible => false;
  @override
  String? get barrierLabel => null;
  @override
  Duration get transitionDuration => Duration.zero;
  @override
  T? get currentResult => backValue;
  @override
  RoutePopDisposition get popDisposition =>
      canGoBack ? super.popDisposition : RoutePopDisposition.doNotPop;

  @override
  Widget buildPage(BuildContext context, Animation<double> animation,
          Animation<double> secondaryAnimation) =>
      Center(
        child: DefaultTextStyle(
          style: DefaultTextStyle.of(navigator!.context)
              .style
              .copyWith(decoration: TextDecoration.none),
          child: CallbackShortcuts(
            bindings: <ShortcutActivator, VoidCallback>{
              if (canGoBack)
                const SingleActivator(LogicalKeyboardKey.escape): () =>
                    navigator?.maybePop(),
              if (enterValue != null)
                const SingleActivator(LogicalKeyboardKey.enter): () =>
                    navigator?.pop(enterValue),
            },
            child: Focus(autofocus: true, child: Builder(builder: builder)),
          ),
        ),
      );
}

/// The setting(s) of a component that @ThisPage.Name.BackgroundColor and
/// the like change (web uiPropertyProps). Visible and Disabled are part of
/// the component's binding instead.
List<String> smartLookSettings(String property, {bool button = false}) =>
    switch (property.toLowerCase()) {
      'caption' => const <String>['label'],
      'backgroundcolor' => const <String>['backgroundColor', 'shapeFill'],
      'textcolor' => const <String>['labelColor'],
      'bordercolor' => const <String>['borderColor'],
      'iconcolor' => const <String>['iconFillColor'],
      'underlinecolor' => const <String>['underlineColor'],
      'icon' => button ? const <String>['shapeId'] : const <String>['iconId'],
      _ => const <String>[],
    };

/// A refusal in words for the person ("Cart is empty").
class SmartPageError implements Exception {
  const SmartPageError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// One saved action of component [id]: its key on the server and event.
class SmartPageAction {
  const SmartPageAction(this.id, this.key, this.event);
  final String id;
  final String key;
  final String event;
}

/// What a page does by itself, without a tap.
class SmartPageSchedule {
  const SmartPageSchedule({
    this.opens = const <SmartPageAction>[],
    this.subs = const <SmartPageAction>[],
    this.live = const <String>[],
    this.repeats = const <SmartPageAction, int>{},
  });

  /// start (once in a sitting) and pageLoad (each time the page opens).
  final List<SmartPageAction> opens;

  /// Public Subs other pages can run: sub_Name.
  final List<SmartPageAction> subs;

  /// Components that show other people's changes every five seconds.
  final List<String> live;

  /// Actions repeated every so many milliseconds.
  final Map<SmartPageAction, int> repeats;
}

/// A page's data by binding key, and the rows its taps read.
class SmartPageAnswer {
  const SmartPageAnswer(this.data, [this.held]);

  /// As the server sends it.
  factory SmartPageAnswer.of(Map<String, Object?> answer) {
    final Object? data = answer['data'];
    return SmartPageAnswer(
      data is Map ? Map<String, Object?>.from(data) : const <String, Object?>{},
      answer['held'],
    );
  }

  final Map<String, Object?> data;
  final Object? held;
}

/// How a page reaches its GO server.
abstract class SmartPageServer {
  /// The page's data by binding key; with [changed] only what reads those
  /// page values.
  Future<SmartPageAnswer> pageData(
      String page, Map<String, Object?> values, List<String> changed,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]});

  /// Anything else the app asks its server: devices, paper, tills ...
  /// [path] is under the app, or under /api/go when it starts with /.
  Future<Map<String, Object?>> send(String path, Map<String, Object?> body);

  /// What the page's actions and formulas are, so taps show at once.
  /// Empty when the server cannot say: every tap then waits for it.
  Future<Map<String, Object?>> plan(String page);

  /// The rows those actions read. [shown]: ids listed now, by object.
  Future<Map<String, Object?>> held(String page, Map<String, Object?> values,
      Map<String, List<String>> shown);

  /// Runs one action and returns the server's whole answer. [answers]:
  /// what the app found out for it (a location, a finished PDF).
  Future<Map<String, Object?>> action({
    required String page,
    required String bindingKey,
    required String event,
    required Map<String, Object?> values,
    required List<String> changed,
    required String requestId,
    Map<String, Object?> answers = const <String, Object?>{},
  });
}

/// One open page: its values, its data and the actions that run on it.
class SmartPageSession {
  SmartPageSession({
    required this.page,
    required this.server,
    required this.bindingFor,
    required this.context,
    required this.host,
    required this.onSetting,
    required this.onScreen,
    this.onLook,
    this.onEffect,
    this.onNeeds,
    this.onWarning,
    Map<String, String> names = const <String, String>{},
    Map<String, List<String>> collections = const <String, List<String>>{},
    Map<String, List<String>> clears = const <String, List<String>>{},
    String recordId = '',
  }) : values = SmartPageValues(
          names: names,
          recordId: recordId,
          collections: collections,
          clears: clears,
        ) {
    _LastPress.watch();
  }

  /// The page as the server knows it (home, or home.Phone).
  final String page;
  final SmartPageServer server;
  final SmartBindingController Function(String id) bindingFor;

  /// The page itself; null once it is gone.
  final BuildContext? Function() context;

  /// Where message boxes open. It outlives the page: a box asked for by
  /// an action that also closed its page still shows.
  final BuildContext? Function() host;

  /// A worked-out setting by binding key.
  final void Function(String key, Object? value) onSetting;

  /// SCREEN: opens a page; done when a pop-up closes. False when this app
  /// has no such page.
  final Future<bool> Function(
      SmartPageSession from, SmartScreenRequest request) onScreen;

  /// A caption, colour or icon an action set on component [id].
  final void Function(String id, String property, Object? value)? onLook;

  /// Anything else (print, device ...): true when the host did it.
  final Future<bool> Function(
      SmartPageSession from, Map<Object?, Object?> effect)? onEffect;

  /// What the server must know before an action can go on (location,
  /// create-pdf): the answer, or null when this app has none.
  final Future<Object?> Function(
      SmartPageSession from, Map<Object?, Object?> needs)? onNeeds;

  /// A note from the server that stops nothing.
  final void Function(String message)? onWarning;

  final SmartPageValues values;

  /// This open app: the server does not tell it of its own saves.
  static final String client = newSmartDeviceKey();

  /// The page has its data, or [loadError] says why not.
  bool loaded = false;

  // The components that wait for the page's first answer.
  List<String> _waiting = const <String>[];
  String loadError = '';

  /// Nothing is being asked or run now.
  bool get quiet => loaded && _running == 0 && !_refreshing;

  /// Every page open now, the newest last (@Pages.Name.Part.Value).
  static final List<SmartPageSession> open = <SmartPageSession>[];
  static int _requests = 0;

  // MultiPage id -> its tabs in order.
  Map<String, List<String>> _tabs = const <String, List<String>>{};
  static final Map<String, Timer> _tabReturns = <String, Timer>{};

  bool _closed = false;
  bool get closed => _closed;

  final Map<String, int> _order = <String, int>{};
  final Map<String, Object?> _seen = <String, Object?>{};
  final Map<String, Object?> _given = <String, Object?>{};
  final Map<String, Map<String, bool>> _held = <String, Map<String, bool>>{};
  final Map<String, Future<void>> _queue = <String, Future<void>>{};
  int _asked = 0;
  int _running = 0;
  bool _overlapped = false;

  // The server's last answers, and what waiting taps show on top of them.
  final Map<String, Object?> _base = <String, Object?>{};
  Map<String, Object?> _drawn = const <String, Object?>{};
  SmartTaps? _taps;

  // The last tap already shown: what comes after it is sent after it.
  Future<void>? _saving;
  bool _refreshing = false;

  /// Takes taps and typing from the components, then loads the page.
  /// [tapActions] and [changeActions]: component id -> action, for the
  /// components that report it only through their binding.
  void start({
    Iterable<String> ids = const <String>[],
    Set<String> plain = const <String>{},
    Map<String, String> tapActions = const <String, String>{},
    Map<String, String> changeActions = const <String, String>{},
    Map<String, List<String>> tabs = const <String, List<String>>{},
    SmartScreenRequest request = const SmartScreenRequest(),
    SmartPageSchedule schedule = const SmartPageSchedule(),
  }) {
    open.add(this);
    _schedule = schedule;
    _tabs = tabs;
    if (request.multiPage.isNotEmpty) showTab(request.multiPage, request.tab);
    _waiting = ids.toList();
    for (final String id in _waiting) {
      final String? tap = tapActions[id];
      final String? change = changeActions[id];
      bindingFor(id).update((SmartBinding current) => current.copyWith(
            loading: true,
            onPick: (Map<String, Object?> pick) {
              if (!_closed && _publish(id, pick)) unawaited(_refresh());
            },
            onChange: (Object? value) async {
              changed(id, value);
              if (change != null) await run(id, change, 'change', value);
            },
            // A picture or icon without an action takes no taps.
            onTap: tap == null && plain.contains(id)
                ? null
                : (Object? value) async {
                    if (tap != null) {
                      await run(id, tap, 'click', value);
                    } else if (_publish(id, value)) {
                      unawaited(_refresh());
                    }
                  },
          ));
    }
    unawaited(_begin());
  }

  SmartPageSchedule _schedule = const SmartPageSchedule();
  final List<Timer> _timers = <Timer>[];
  static final Set<String> _started = <String>{};

  static bool get _inSight {
    final AppLifecycleState? state = WidgetsBinding.instance.lifecycleState;
    return state == null || state == AppLifecycleState.resumed;
  }

  Future<void> _begin() async {
    unawaited(_prepare());
    if (_schedule.live.isNotEmpty) {
      bool asking = false;
      _timers.add(Timer.periodic(const Duration(seconds: 5), (_) async {
        if (asking || !_inSight) return;
        asking = true;
        await _ask(const <String>[], live: _schedule.live);
        asking = false;
      }));
    }
    _schedule.repeats.forEach((SmartPageAction action, int every) {
      bool running = false;
      _timers.add(Timer.periodic(Duration(milliseconds: every), (_) async {
        if (running || !_inSight) return;
        running = true;
        await run(action.id, action.key, action.event, null);
        running = false;
      }));
    });
    for (final SmartPageAction action in _schedule.opens) {
      if (action.event == 'start' && !_started.add('$page|${action.key}')) {
        continue;
      }
      await run(action.id, action.key, action.event, null);
    }
  }

  /// @Pages.<this page>.[name]: runs a Public Sub of this page.
  bool runSub(String name) {
    for (final SmartPageAction sub in _schedule.subs) {
      if (sub.event.toLowerCase() == 'sub_${name.toLowerCase()}') {
        unawaited(run(sub.id, sub.key, sub.event, null));
        return true;
      }
    }
    return false;
  }

  void close() {
    _closed = true;
    for (final Timer timer in _timers) {
      timer.cancel();
    }
    _timers.clear();
    open.remove(this);
  }

  /// Typed or picked in component [id]: shown at once, then whatever
  /// reads it is worked out again.
  void changed(String id, Object? value) {
    if (_closed) return;
    _given.remove(id);
    // What is typed replaces the text an action or a formula gave the box;
    // a list keeps its rows' captions.
    bindingFor(id).update((SmartBinding current) => current.copyWith(
          value: value,
          displayText: current.rows == null ? null : current.displayText,
        ));
    if (_publish(id, value)) unawaited(_refresh());
  }

  bool _publish(String id, Object? value) {
    final bool changed = values.publish(id, value);
    _showCleared();
    if (changed) _workOut(values.changedNames);
    return changed;
  }

  // A list whose pick was cleared shows no pick.
  void _showCleared() {
    for (final String name in values.takeCleared()) {
      final String? id = values.idOf(name);
      if (id == null || _closed) continue;
      _given.remove(id);
      bindingFor(id).update((SmartBinding current) =>
          current.rows == null && current.options == null
              ? current
              : current.copyWith(value: null));
    }
  }

  Future<void> load() async {
    await _ask(const <String>[]);
    await _hold();
  }

  bool _asking = false;
  final Set<String> _others = <String>{};

  /// Someone else saved records of [objects]: what shows them is read
  /// again. A page asks once at a time, however fast the changes come.
  Future<void> changedElsewhere(Iterable<String> objects) async {
    _others.addAll(objects);
    if (_asking || _closed) return;
    _asking = true;
    try {
      while (_others.isNotEmpty && !_closed) {
        final List<String> now = _others.toList();
        _others.clear();
        await _ask(const <String>[], objects: now);
      }
    } finally {
      _asking = false;
    }
  }

  /// The page first; then what makes its taps show at once.
  Future<void> _prepare() async {
    final Future<Map<String, Object?>> asked = server.plan(page).catchError(
      (Object error) {
        debugPrint('$page: $error');
        return const <String, Object?>{};
      },
      test: (Object error) => error is SmartPageError,
    );
    await _ask(const <String>[]);
    final Map<String, Object?> answer = await asked;
    if (answer['plan'] is! Map || _closed) return;
    _taps = SmartTaps(SmartTapPlan(answer))
      ..shown = (String key) => _base[key];
    await _hold();
  }

  int _heldOrder = 0;

  // Rows from an older answer never replace newer ones.
  void _keep(Object? held, int order) {
    if (held is! Map || order < _heldOrder) return;
    _heldOrder = order;
    _taps?.hold(held);
  }

  Future<void> _hold() async {
    final SmartTaps? taps = _taps;
    if (taps == null || _closed) return;
    final Map<String, List<String>> shown = <String, List<String>>{};
    taps.plan.queries.forEach((String key, Map<String, Object?> query) {
      final Object? list = _base[key];
      final Object? rows = list is Map ? list['Records'] : null;
      if (rows is! List) return;
      (shown['${query['object']}'] ??= <String>[])
          .addAll(rows.map(smartRowId).where((String id) => id.isNotEmpty));
    });
    final int order = ++_asked;
    try {
      final Map<String, Object?> answer =
          await server.held(page, SmartTaps.withoutNewRows(_now()), shown);
      if (_closed) return;
      if (order < _heldOrder) {
        // A tap was saved meanwhile: these rows are from before it.
        await _hold();
        return;
      }
      _keep(answer['held'], order);
      taps.again();
      _redraw(const <String>{});
    } on SmartPageError catch (error) {
      debugPrint('$page: ${error.message}');
    }
  }

  Future<void> _ask(List<String> names,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]}) async {
    final int order = ++_asked;
    try {
      final SmartPageAnswer answer = await server.pageData(
        page,
        SmartTaps.withoutNewRows(_now()),
        names,
        live: live,
        objects: objects,
      );
      _keep(answer.held, order);
      if (objects.isNotEmpty) _taps?.again();
      _apply(answer.data, order);
      loadError = '';
    } on SmartPageError catch (error) {
      if (names.isEmpty && live.isEmpty) debugPrint('$page: ${error.message}');
      if (!loaded) loadError = error.message;
    }
    loaded = true;
    for (final String id in _waiting) {
      bindingFor(id).update(
          (SmartBinding current) => current.copyWith(loading: null));
    }
    _waiting = const <String>[];
  }

  // One question at a time; what changed meanwhile goes in the next one.
  Future<void> _refresh() async {
    if (_refreshing || !values.hasChanged) return;
    _refreshing = true;
    try {
      // Let the action of the same tap take the change with it.
      await Future<void>.delayed(Duration.zero);
      while (!_closed) {
        final List<String> names = values.takeChanged();
        if (names.isEmpty) break;
        await _ask(names);
      }
    } finally {
      _refreshing = false;
    }
  }

  void _apply(Map<Object?, Object?> data, int order) {
    if (_closed) return;
    final Set<String> touched = <String>{};
    void take(Map<Object?, Object?> answers) {
      answers.forEach((Object? name, Object? value) {
        final String key = '$name';
        if (key == 'bindings' && value is Map) {
          take(value);
          return;
        }
        if (!key.contains('/')) return;
        // An older answer never replaces a newer one.
        if ((_order[key] ?? 0) > order) return;
        _order[key] = order;
        if (key.contains('#')) {
          onSetting(key, value);
          return;
        }
        _base[key] = value;
        touched.add(key);
      });
    }

    take(data);
    _redraw(touched);
  }

  /// The page's values, with saved ids for rows made here.
  Map<String, Object?> _now({Object? event, bool withEvent = false}) {
    final Map<String, Object?> now =
        values.toJson(event: event, withEvent: withEvent);
    return _taps?.saved(now) ?? now;
  }

  /// Shows the answers under [touched], with the waiting taps on top.
  void _redraw(Set<String> touched) {
    if (_closed) return;
    final Map<String, Object?> before = _drawn;
    _drawn = _taps?.drawn(_base, _now()) ?? const <String, Object?>{};
    for (final String key in <String>{
      ...touched,
      ...before.keys,
      ..._drawn.keys,
    }) {
      if (_drawn.containsKey(key)) {
        _show(key, _drawn[key]);
      } else if (_base.containsKey(key)) {
        _show(key, _base[key]);
      }
    }
  }

  void _show(String key, Object? value) {
    onSetting(key, value);
    if (_seen.containsKey(key) && smartSameData(_seen[key], value)) return;
    _seen[key] = value;
    final List<String> parts = key.split('/');
    final String id = parts[1];
    final String setting = parts.skip(2).join('/');
    if (_given.containsKey(id) && (setting == '@value' || setting == '@text')) {
      return;
    }
    bindingFor(id).update((SmartBinding current) => _keepHeld(
        id, smartBindingWithResult(current, setting, value) ?? current));
  }

  /// The page's own formulas that read these parts, worked out here; the
  /// server's answer follows.
  void _workOut(Set<String> names) {
    final SmartTaps? taps = _taps;
    if (taps == null || names.isEmpty || _closed) return;
    final Map<String, Object?> data =
        taps.after(names, _base, _now());
    if (data.isNotEmpty) _apply(data, ++_asked);
  }

  // Visible and Disabled set by an action win over the page's own rule.
  SmartBinding _keepHeld(String id, SmartBinding next) {
    final Map<String, bool>? held = _held[id];
    if (held == null) return next;
    return next.copyWith(
      visible: held['visible'] ?? next.visible,
      disabled: held['disabled'] ?? next.disabled,
    );
  }

  /// Runs the action of component [id]. Its result shows at once when the
  /// page holds what it reads; taps are sent in the order they were made.
  Future<void> run(String id, String bindingKey, String event, Object? value) {
    if (_closed) return Future<void>.value();
    if (_publish(id, value)) unawaited(_refresh());
    return _tap(id, bindingKey, event, value);
  }

  Future<void> _tap(String id, String bindingKey, String event, Object? value) {
    // What the tap saw goes with it, whatever is tapped next.
    final Map<String, Object?> sent = _now(event: value, withEvent: true);
    final SmartTap? tap = _taps?.run(bindingKey, event, sent);
    if (tap != null && tap.predicted && !tap.saves) {
      // It only changes the screen: no action to send. Lists that read what
      // it set are asked for.
      return _effects(id, bindingKey, value, tap.effects).then((_) {
        values.putBack(<String>[
          for (final Map<Object?, Object?> effect in tap.effects)
            if (effect['Kind'] == 'set-value' ||
                effect['Kind'] == 'set-property') ...<String>[
              '${effect['Component']}',
              if (effect['Property'] != null) '${effect['Property']}',
            ],
        ]);
        unawaited(_refresh());
      });
    }
    final List<Map<Object?, Object?>> early = <Map<Object?, Object?>>[];
    Future<void> shown = Future<void>.value();
    if (tap != null && tap.predicted) {
      _taps!.waiting.add(tap);
      _redraw(const <String>{});
      // A page opens at once, unless a message box comes before it.
      bool boxed = false;
      for (final Map<Object?, Object?> effect in tap.effects) {
        final Object? kind = effect['Kind'];
        boxed = boxed || _isBox(effect);
        if (kind == 'set-value' ||
            kind == 'set-property' ||
            kind == 'screen' && !boxed) {
          if (!SmartTaps.namesNewRow(effect)) early.add(effect);
        }
      }
      shown = _effects(id, bindingKey, value, early);
    }
    final Future<void> before = Future.wait<void>(<Future<void>>[
      if (_queue[id] case final Future<void> own) own,
      if (_saving case final Future<void> last) last,
    ]);
    late final Future<void> mine;
    mine = before
        .then((_) => _run(id, bindingKey, event, value, sent, tap, early))
        .whenComplete(() {
      if (identical(_queue[id], mine)) _queue.remove(id);
      if (identical(_saving, mine)) _saving = null;
    });
    if (tap != null && tap.predicted) {
      _saving = mine;
      // It shows already: the button is free again.
      unawaited(mine);
      return shown;
    }
    return _queue[id] = mine;
  }

  // The drawing of a tap that failed goes, with what it opened.
  void _undo(SmartTap? tap, List<Map<Object?, Object?>> early) {
    if (tap == null || !tap.predicted) return;
    _taps!
      ..waiting.remove(tap)
      ..again();
    _redraw(const <String>{});
    _closeOpened(early);
  }

  void _closeOpened(List<Map<Object?, Object?>> effects) {
    for (final Map<Object?, Object?> effect in effects) {
      if (effect['Kind'] != 'screen' || effect['Mode'] == 'current') continue;
      for (final SmartPageSession other in open.reversed.toList()) {
        if (other.page.split('.').first.toLowerCase() !=
            '${effect['Page']}'.toLowerCase()) {
          continue;
        }
        final BuildContext? where = other.context();
        if (where != null && where.mounted) closeSmartScreen(where);
        break;
      }
    }
  }

  static bool _sameEffect(
          Map<Object?, Object?> a, Map<Object?, Object?> b) =>
      <String>[
        'Kind',
        'Page',
        'Mode',
        'RecordID',
        'Component',
        'Property',
        'Tab',
        'Value',
      ].every((String name) =>
          smartToText(a[name]).toLowerCase() ==
          smartToText(b[name]).toLowerCase());

  Future<void> _run(
      String id,
      String bindingKey,
      String event,
      Object? value,
      Map<String, Object?> sent,
      SmartTap? tap,
      List<Map<Object?, Object?>> early) async {
    // Rows made by an earlier tap are saved by now.
    final Map<String, Object?> ready = _taps?.saved(sent) ?? sent;
    if (SmartTaps.namesNewRow(ready['event'])) {
      // Its row was never saved.
      _undo(tap, early);
      unawaited(load());
      return;
    }
    final int order = ++_asked;
    if (++_running > 1) _overlapped = true;
    Map<String, Object?> answer = const <String, Object?>{};
    final List<String> names = values.takeChanged();
    final String requestId = '$bindingKey:$event:${++_requests}:'
        '${DateTime.now().microsecondsSinceEpoch}';
    final Map<String, Object?> answers = <String, Object?>{};
    try {
      while (true) {
        answer = await server.action(
          page: page,
          bindingKey: bindingKey,
          event: event,
          values: SmartTaps.withoutNewRows(ready),
          changed: names,
          requestId: requestId,
          answers: answers,
        );
        // Nothing was saved yet: the action runs again with the answer.
        final Object? asked = (answer['result'] is Map
            ? answer['result']! as Map
            : answer)['Needs'];
        if (asked is! Map || answers.length > 20) break;
        final Object? found = await onNeeds?.call(this, asked);
        if (found == null) break;
        answers['${asked['Key']}'] = found;
      }
    } on SmartPageError catch (error) {
      values.putBack(names);
      if (names.isNotEmpty) unawaited(_refresh());
      _undo(tap, early);
      _say(error.message);
      return;
    } finally {
      // Answers of taps made together can cross: read the page once more.
      if (--_running == 0 && _overlapped) {
        _overlapped = false;
        if (!_closed) unawaited(load());
      }
    }
    // Sign-in answers wrap the result; what changed sits beside it.
    final Object? inner = answer['result'];
    final Map<Object?, Object?> result = inner is Map ? inner : answer;
    final SmartTaps? taps = _taps;
    if (taps != null) {
      _keep(answer['held'], order);
      if (tap != null && tap.predicted) {
        taps.answered(tap, result['Created']);
      } else {
        taps.again();
      }
    }
    final Object? data = answer['changedData'];
    _apply(data is Map ? data : const <Object?, Object?>{}, order);
    final Object? warnings = result['Warnings'];
    for (final Object? warning
        in warnings is List ? warnings : const <Object?>[]) {
      onWarning != null ? onWarning!('$warning') : debugPrint('$warning');
    }
    final Object? needs = result['Needs'];
    if (needs is Map) {
      _closeOpened(early);
      _say('This app cannot answer "${needs['Kind']}" yet. Nothing was saved.');
      return;
    }
    // What the tap already did is not done twice.
    final List<Map<Object?, Object?>> done = early.toList();
    final Object? effects = result['Effects'];
    final List<Map<Object?, Object?>> left = <Map<Object?, Object?>>[];
    for (final Object? effect
        in effects is List ? effects : const <Object?>[]) {
      if (effect is! Map) continue;
      final int at = done.indexWhere(
          (Map<Object?, Object?> other) => _sameEffect(other, effect));
      if (at < 0) {
        left.add(effect);
      } else {
        done.removeAt(at);
      }
    }
    // The server took another way: close what was opened too soon.
    _closeOpened(done);
    await _effects(id, bindingKey, value, left);
    unawaited(_refresh());
  }

  /// Values the action set show at once. The rest happens in the order it
  /// was written, like the web page: what follows a message box waits until
  /// the box is closed.
  Future<void> _effects(String id, String bindingKey, Object? value,
      List<Map<Object?, Object?>> effects) async {
    final List<Map<Object?, Object?>> after = <Map<Object?, Object?>>[];
    for (final Map<Object?, Object?> effect in effects) {
      final Object? kind = effect['Kind'];
      final bool sets = kind == 'set-value' || kind == 'set-property';
      if (_isBox(effect) || after.isNotEmpty && !sets) {
        after.add(effect);
      } else {
        await _effect(id, effect);
      }
    }
    if (after.isNotEmpty) {
      // The tap itself is done: the button is free while a box is open.
      unawaited(_boxes(id, bindingKey, value, after));
    }
  }

  static bool _isBox(Map<Object?, Object?> effect) =>
      effect['Kind'] == 'info-screen' || effect['Kind'] == 'confirm-screen';

  Future<void> _boxes(String id, String bindingKey, Object? value,
      List<Map<Object?, Object?>> effects) async {
    for (final Map<Object?, Object?> box in effects) {
      if (!_isBox(box)) {
        await _effect(id, box);
        continue;
      }
      final BuildContext? where = host();
      if (where == null || !where.mounted) return;
      final bool yes = await showSmartMessage(
        where,
        message: '${box['Message'] ?? ''}',
        confirm: box['Kind'] == 'confirm-screen',
        style: '${box['Style'] ?? ''}',
        size: '${box['Size'] ?? ''}',
      );
      final Object? next = yes ? box['Yes'] : box['No'];
      if (next is String && next.isNotEmpty) {
        await _tap(id, bindingKey, next, value);
      }
    }
  }

  /// A message for the person using the page.
  void say(String message) => _say(message);

  void _say(String message) {
    final BuildContext? where = host();
    if (where == null || !where.mounted) return;
    unawaited(showSmartMessage(where, message: message));
  }

  /// @ThisPage.[name].Value := value.
  void setValue(String name, Object? value) {
    values.set(name, value);
    _showCleared();
    _workOut(<String>{name});
    final String? id = values.idOf(name);
    if (id == null || _closed) return;
    _given[id] = value;
    bindingFor(id).update((SmartBinding current) => current.copyWith(
          value: value ?? '',
          // A list keeps its rows' captions: the value is what is picked.
          displayText: current.rows == null
              ? '${smartStateFromEvent(value)?['Text'] ?? ''}'
              : current.displayText,
        ));
  }

  /// The same, from another page or another screen of this device.
  void takeValue(String name, String property, Object? value) {
    if (property.isEmpty || property.toLowerCase() == 'value') {
      setValue(name, value);
    } else {
      setProperty(name, property, value);
    }
    unawaited(_ask(<String>[name]));
  }

  /// @ThisPage.[name].[property] := value.
  void setProperty(String name, String property, Object? value) {
    values.setProperty(name, property, value);
    _showCleared();
    _workOut(<String>{name, property});
    final String? id = values.idOf(name);
    if (id == null || _closed) return;
    final String key = property.toLowerCase();
    if (key == 'visible' || key == 'disabled') {
      (_held[id] ??= <String, bool>{})[key] = smartFormulaTruth(value);
      bindingFor(id).update((SmartBinding current) => _keepHeld(id, current));
    } else if (smartLookSettings(property).isNotEmpty) {
      onLook?.call(id, property, value);
    }
  }

  Future<void> _effect(String id, Map<Object?, Object?> effect) async {
    final String component = '${effect['Component'] ?? ''}';
    final String property = '${effect['Property'] ?? ''}';
    final Object? value = effect['Value'];
    switch (effect['Kind']) {
      case 'set-value':
        setValue(component, value);
      case 'set-property':
        setProperty(component, property, value);
      case 'page-value':
        final String target = '${effect['Page'] ?? ''}'.toLowerCase();
        for (final SmartPageSession other in open.toList()) {
          if (other.page.split('.').first.toLowerCase() != target) continue;
          other.takeValue(component, property, value);
        }
        await onEffect?.call(this, effect);
      case 'run-on-page':
        for (final SmartPageSession other in open.toList()) {
          if (other.page.split('.').first.toLowerCase() ==
              '${effect['Page'] ?? ''}'.toLowerCase()) {
            other.runSub(component);
          }
        }
        await onEffect?.call(this, effect);
      case 'filter':
        await load();
      case 'close-screen':
        final BuildContext? where = context();
        if (where == null || !where.mounted) return;
        if ('${effect['Mode'] ?? ''}'.isNotEmpty) {
          await _other(effect);
        } else if (!closeSmartScreen(where)) {
          _say('CLOSESCREEN runs only inside a popup screen');
        }
      case 'screen':
        await _screen(effect);
      default:
        await _other(effect);
    }
  }

  /// Tab [index] of the MultiPage called [name]; false when not here.
  bool showTab(String name, int index) {
    final String? id = values.idOf(name);
    final List<String>? tabs = _tabs[id];
    if (id == null ||
        tabs == null ||
        index < 0 ||
        index >= tabs.length ||
        tabs[index].isEmpty) {
      return false;
    }
    bindingFor(id).setValue(tabs[index]);
    if (_publish(id, tabs[index])) unawaited(_refresh());
    return true;
  }

  /// Tab [index] of [name] on [page], wherever it is open here.
  static bool showTabOn(String page, String name, int index) =>
      _showTabWhereOpen(page, name, index);

  static bool _showTabWhereOpen(String page, String name, int index) {
    bool shown = false;
    for (final SmartPageSession other in open.toList()) {
      if (other.page.split('.').first.toLowerCase() != page.toLowerCase()) {
        continue;
      }
      shown = other.showTab(name, index) || shown;
    }
    return shown;
  }

  // Here, else on this device's other screens.
  Future<bool> _showTabAnywhere(String page, String name, int index) async =>
      _showTabWhereOpen(page, name, index) ||
      (await onEffect?.call(this, <Object?, Object?>{
            'Kind': 'show-tab',
            'Page': page,
            'Component': name,
            'Tab': index,
          }) ??
          false);

  Future<void> _screen(Map<Object?, Object?> effect) async {
    final String target = '${effect['Page'] ?? ''}';
    final String mode = '${effect['Mode'] ?? ''}'.toLowerCase();
    final String multiPage = '${effect['Component'] ?? ''}';
    final int tab = int.tryParse('${effect['Tab'] ?? ''}') ?? 0;
    final SmartScreenMode? popup = switch (mode) {
      'popup' => SmartScreenMode.popup,
      'fullscreen' => SmartScreenMode.fullscreen,
      'forced' => SmartScreenMode.forced,
      _ => null,
    };
    if (popup == null && mode != 'current' && mode.isNotEmpty) {
      await _other(effect);
      return;
    }
    if (multiPage.isNotEmpty && popup == null) {
      // SCREEN(Page, Pages, 3): the page switches where it is open; only
      // SCREEN(Page, current, Pages, 3) may also open it here.
      final String key = '$target|$multiPage'.toLowerCase();
      _tabReturns.remove(key)?.cancel();
      final Object? seconds = effect['Seconds'];
      if (seconds is num && seconds > 0) {
        _tabReturns[key] = Timer(Duration(seconds: seconds.toInt()), () {
          _tabReturns.remove(key);
          unawaited(_showTabAnywhere(target, multiPage, 0));
        });
      }
      if (await _showTabAnywhere(target, multiPage, tab) || mode.isEmpty) {
        return;
      }
    }
    // The action goes on; this page is read again when the pop-up closes.
    unawaited(onScreen(
      this,
      SmartScreenRequest(
        page: target,
        recordId: '${effect['RecordID'] ?? ''}',
        popup: popup,
        multiPage: multiPage,
        tab: tab,
      ),
    ).then((bool opened) {
      if (!opened) {
        _say('Page $target is not in this app');
      } else if (!_closed) {
        unawaited(load());
      }
    }));
  }

  Future<void> _other(Map<Object?, Object?> effect) async {
    if (await onEffect?.call(this, effect) ?? false) return;
    _say('"${effect['Kind']}" is not available in this app yet.');
  }
}

/// The same answer again: nothing to draw.
bool smartSameData(Object? a, Object? b) {
  if (a is Map && b is Map) {
    return a.length == b.length &&
        a.keys.every((Object? key) =>
            b.containsKey(key) && smartSameData(a[key], b[key]));
  }
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (int index = 0; index < a.length; index++) {
      if (!smartSameData(a[index], b[index])) return false;
    }
    return true;
  }
  return a == b;
}
