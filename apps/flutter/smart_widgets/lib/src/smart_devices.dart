// What an action asks of the device it was tapped on: printing, printers
// and cash drawers, the second screen, paired screens, a location; and
// changes made on other tills. The same for the GO web app and the phone
// app; each gives its own SmartDeviceHost. No app or page is named here.
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_device_windows.dart';
import 'smart_page_session.dart';
import 'smart_paper.dart';
import 'smart_platform.dart'
    if (dart.library.js_interop) 'smart_platform_web.dart';

/// What the app around the pages gives.
abstract class SmartDeviceHost {
  /// This app's API name.
  String get app;

  SmartPageServer get server;

  /// Where windows open; null once the app is gone.
  BuildContext? get overlay;

  /// The print template [name] for a record; null when the app has none.
  WidgetBuilder? paper(String name, String recordId);

  /// The device's own part: `send` (bytes to a printer on a cable),
  /// `print` (the print window), `openSecond`, `location` ...
  Future<Map<String, Object?>> device(String name, Map<String, Object?> input);
}

/// The host's part in a browser.
Future<Map<String, Object?>> smartBrowserCall(
    String name, Map<String, Object?> input) async {
  final Object? answer =
      jsonDecode(await smartBrowserDevice(name, jsonEncode(input)));
  if (answer is Map && answer['error'] is String) {
    throw SmartPageError(answer['error'] as String);
  }
  final Object? ok = answer is Map ? answer['ok'] : null;
  return ok is Map ? Map<String, Object?>.from(ok) : <String, Object?>{};
}

/// ESC/POS bytes for a printer or cash drawer. Text uses code page 437.
Uint8List smartEscPos(String command, [String text = '']) {
  final List<int> out = <int>[0x1b, 0x40];
  final String name = command.toUpperCase();
  if (name == 'OPEN') out.addAll(const <int>[0x1b, 0x70, 0, 0x19, 0xfa]);
  if (name == 'PRINT') {
    for (final int code
        in text.replaceAll(RegExp(r'\r\n?'), '\n').runes) {
      out.add(code == 0xa3
          ? 0x9c
          : code == 0x20ac
              ? 0xd5
              : code < 128
                  ? code
                  : 0x3f);
    }
    out.addAll(const <int>[10, 10, 10, 10]);
  }
  if (name == 'PRINT' || name == 'CUT') {
    out.addAll(const <int>[0x1d, 0x56, 1]);
  }
  return Uint8List.fromList(out);
}

/// A drawn receipt for a printer, in bands its small memory keeps up with.
Uint8List smartEscPosPicture(SmartPaperDots dots, {int band = 128}) {
  final int across = dots.rowBytes;
  final BytesBuilder out = BytesBuilder()..add(const <int>[0x1b, 0x40]);
  for (int top = 0; top < dots.rows; top += band) {
    final int rows = math.min(band, dots.rows - top);
    out
      ..add(<int>[
        0x1d, 0x76, 0x30, 0, //
        across & 255, across >> 8, rows & 255, rows >> 8,
      ])
      ..add(Uint8List.sublistView(
          dots.bits, top * across, (top + rows) * across));
  }
  out.add(const <int>[10, 10, 10, 10, 0x1d, 0x56, 1]);
  return out.toBytes();
}

/// The same receipt as a black and white PNG, for network printers.
Uint8List smartDotsPng(SmartPaperDots dots) {
  final int across = dots.rowBytes;
  final Uint8List raw = Uint8List((across + 1) * dots.rows);
  for (int y = 0; y < dots.rows; y++) {
    for (int x = 0; x < across; x++) {
      // In a PNG 1 is white.
      raw[y * (across + 1) + 1 + x] = ~dots.bits[y * across + x] & 255;
    }
  }
  final BytesBuilder packed = BytesBuilder()..add(const <int>[0x78, 1]);
  for (int at = 0; at < raw.length; at += 65535) {
    final int size = math.min(65535, raw.length - at);
    packed
      ..add(<int>[
        at + size >= raw.length ? 1 : 0, //
        size & 255, size >> 8, ~size & 255, (~size >> 8) & 255,
      ])
      ..add(Uint8List.sublistView(raw, at, at + size));
  }
  int a = 1;
  int b = 0;
  for (final int byte in raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  List<int> four(int value) => <int>[
        (value >> 24) & 255,
        (value >> 16) & 255,
        (value >> 8) & 255,
        value & 255,
      ];
  packed
    ..add(<int>[b >> 8, b & 255])
    ..add(<int>[a >> 8, a & 255]);
  final BytesBuilder out = BytesBuilder()
    ..add(const <int>[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  void part(String name, List<int> content) {
    final List<int> named = <int>[...ascii.encode(name), ...content];
    out
      ..add(four(content.length))
      ..add(named)
      ..add(four(_crc(named)));
  }

  part('IHDR',
      <int>[...four(across * 8), ...four(dots.rows), 1, 0, 0, 0, 0]);
  part('IDAT', packed.toBytes());
  part('IEND', const <int>[]);
  return out.toBytes();
}

int _crc(List<int> bytes) {
  int crc = 0xffffffff;
  for (final int byte in bytes) {
    crc ^= byte;
    for (int bit = 0; bit < 8; bit++) {
      crc = crc & 1 == 1 ? (crc >> 1) ^ 0xedb88320 : crc >> 1;
    }
  }
  return (crc ^ 0xffffffff) & 0xffffffff;
}

/// Does what actions ask of this device.
class SmartDevices {
  SmartDevices(this.host);

  final SmartDeviceHost host;

  static final RegExp _key = RegExp(r'^[A-Za-z0-9_-]{16,128}$');

  Map<String, Object?> _values() => <String, Object?>{
        'ThisPage': <String, Object?>{
          'Device': <String, Object?>{
            'Key': SmartPageValues.deviceKey,
            if (SmartPageValues.mirrorKey.isNotEmpty)
              'MirrorKey': SmartPageValues.mirrorKey,
          },
        },
      };

  /// True when it is done or on its way; false for what no device does.
  Future<bool> run(SmartPageSession from, Map<Object?, Object?> effect) async {
    String text(String name) => '${effect[name] ?? ''}';
    switch (effect['Kind']) {
      case 'print':
        // The page is free while the paper is made.
        _later(from, 'Printing failed: ',
            () => _print(
                text('Template'), text('RecordID'), text('Device')));
      case 'device':
        _later(
          from,
          '',
          () => _command(text('Device'), text('DeviceCommand'),
              text('Text')),
        );
      case 'flow':
        _later(from, '', () async {
          await host.server.send(
              'flows/${Uri.encodeComponent(text('FlowAPI'))}/run',
              <String, Object?>{});
          await from.load();
        });
      case 'screen':
        final String multiPage = text('Component');
        final Map<String, Object?> target = <String, Object?>{
          'page': text('Page'),
          'tab': multiPage.isEmpty ? '' : '$multiPage:${text('Tab')}',
        };
        final bool second = text('Mode').toLowerCase() == 'second';
        _later(
          from,
          '',
          () => host.device(second ? 'openSecond' : 'openWindow',
              <String, Object?>{
                ...target,
                if (second) 'mirror': SmartPageValues.deviceKey,
              }),
        );
      case 'close-screen':
        _later(from, '',
            () => host.device('closeSecond', const <String, Object?>{}));
      case 'pair-display':
      case 'pair-guest':
        final BuildContext? where = host.overlay;
        if (where == null || !where.mounted) return true;
        final bool guest = effect['Kind'] == 'pair-guest';
        unawaited(showSmartPairing(
          where,
          this,
          page: guest ? '' : text('Page'),
          app: guest ? text('Page') : host.app,
          guestRecordId: guest ? text('RecordID') : null,
        ));
      case 'show-tab':
        return _showTab(text('Page'), text('Component'),
            int.tryParse(text('Tab')) ?? 0);
      case 'page-value':
        _tell('value', <String, Object?>{
          'page': text('Page'),
          'component': text('Component'),
          'property': text('Property').isEmpty ? 'Value' : text('Property'),
          'value': _plain(effect['Value']),
        });
      case 'run-on-page':
        _tell('run', <String, Object?>{
          'page': text('Page'),
          'sub': text('Component'),
        });
      default:
        return false;
    }
    return true;
  }

  static Object _plain(Object? value) =>
      value is String || value is num || value is bool
          ? value!
          : value == null
              ? ''
              : '$value';

  void _later(SmartPageSession from, String before,
      Future<void> Function() work) {
    unawaited(() async {
      try {
        await work();
      } on SmartPageError catch (error) {
        from.say('$before${error.message}');
      } catch (error) {
        debugPrint('$error');
        from.say('${before}The device did not answer');
      }
    }());
  }

  /// What an action must know before it can go on; null when this app has
  /// no answer.
  Future<Object?> answer(
      SmartPageSession from, Map<Object?, Object?> needs) async {
    switch (needs['Kind']) {
      case 'location':
        return host.device('location', const <String, Object?>{});
      case 'create-pdf':
        final String template = '${needs['Template'] ?? ''}';
        final String record = '${needs['RecordID'] ?? ''}';
        return _draw(template, record, (SmartPaperSheet sheet) async {
          final List<SmartPaperPicture> pictures = await sheet.pictures();
          return host.server.send('paper', <String, Object?>{
            'template': template,
            'recordId': record,
            'width': sheet.width,
            'height': sheet.pageHeight,
            'heights': <double>[
              for (final SmartPaperPicture picture in pictures) picture.height,
            ],
            'pages': <String>[
              for (final SmartPaperPicture picture in pictures)
                base64Encode(picture.png),
            ],
          });
        });
    }
    return null;
  }

  // ---- printing ----

  Future<T> _draw<T>(String template, String recordId,
      Future<T> Function(SmartPaperSheet sheet) use) async {
    final WidgetBuilder? page = host.paper(template, recordId);
    final BuildContext? where = host.overlay;
    if (page == null) {
      throw SmartPageError('Print Template $template is not in this app');
    }
    if (where == null || !where.mounted) {
      throw const SmartPageError('Print Template was closed');
    }
    return drawSmartPaper<T>(where, page: page, use: use);
  }

  Future<void> _print(
      String template, String recordId, String device) async {
    // Where the printer is: asked while the paper is drawn. Without a
    // printer the print window opens.
    final Future<Map<String, Object?>> found = device.isEmpty
        ? Future<Map<String, Object?>>.value(<String, Object?>{})
        : host.server.send(
      'device',
      <String, Object?>{
        'device': device,
        'find': true,
      },
    ).catchError((Object _) => <String, Object?>{},
        test: (Object error) => error is SmartPageError);
    await _draw(template, recordId, (SmartPaperSheet sheet) async {
      if (sheet.roll) {
        final Map<String, Object?> printer = await found;
        try {
          if (await _onPrinter(sheet, device, printer)) return;
        } on SmartPageError catch (error) {
          // The receipt is not lost: the print window opens instead.
          debugPrint('Receipt printer: ${error.message}');
        }
      }
      final List<SmartPaperPicture> pictures = await sheet.pictures();
      await host.device('print', <String, Object?>{
        'width': sheet.width.round(),
        'height': sheet.pageHeight.ceil(),
        'pictures': <Map<String, Object?>>[
          for (final SmartPaperPicture picture in pictures)
            <String, Object?>{
              'png': base64Encode(picture.png),
              'height': picture.height,
            },
        ],
      });
    });
  }

  Future<bool> _onPrinter(SmartPaperSheet sheet, String device,
      Map<String, Object?> printer) async {
    final String connection = '${printer['connection'] ?? ''}';
    if (printer['found'] != true ||
        !const <String>{'USB', 'Serial', 'Bluetooth', 'Network'}
            .contains(connection)) {
      return false;
    }
    final SmartPaperDots dots = await sheet.dots();
    if (connection == 'Network') {
      await host.server.send('device', <String, Object?>{
        'device': device,
        'command': 'PRINT',
        'image': base64Encode(smartDotsPng(dots)),
      });
    } else {
      await _send(printer, smartEscPosPicture(dots));
    }
    return true;
  }

  Future<void> _command(String chosen, String command, String text) async {
    final Map<String, Object?> device =
        await host.server.send('device', <String, Object?>{
      'device': chosen,
      'command': command,
      'text': text,
    });
    if (device['queued'] == true) return;
    await _send(device, smartEscPos(command, text));
  }

  Future<void> _send(Map<String, Object?> device, Uint8List bytes) =>
      host.device('send', <String, Object?>{
        'connection': device['connection'],
        'address': device['address'],
        'baud': device['baud'],
        'name': device['name'],
        'bytes': base64Encode(bytes),
      });

  // ---- other screens of this device ----

  void _tell(String kind, Map<String, Object?> message) {
    if (!_key.hasMatch(SmartPageValues.deviceKey)) return;
    unawaited(() async {
      try {
        // The second screen at once; paired screens through the server.
        await host.device('tell', <String, Object?>{'kind': kind, ...message});
      } on SmartPageError {
        // No second screen on this device.
      }
      try {
        await host.server.send('/screens/$kind', <String, Object?>{
          'deviceKey': SmartPageValues.deviceKey,
          ...message,
        });
      } on SmartPageError catch (error) {
        debugPrint('Other screens: ${error.message}');
      }
    }());
  }

  Future<bool> _showTab(String page, String multiPage, int tab) async {
    if (!_key.hasMatch(SmartPageValues.deviceKey)) return false;
    final Map<String, Object?> message = <String, Object?>{
      'page': page,
      'multiPage': multiPage,
      'tab': tab,
    };
    try {
      await host.device('tell', <String, Object?>{'kind': 'tab', ...message});
    } on SmartPageError {
      // No second screen on this device.
    }
    try {
      final Map<String, Object?> answer = await host.server.send(
        '/screens/tab',
        <String, Object?>{
          'deviceKey': SmartPageValues.deviceKey,
          ...message,
        },
      );
      final Object? screens = answer['screens'];
      return screens is num && screens > 0;
    } on SmartPageError {
      return false;
    }
  }

  // ---- changes made elsewhere ----

  bool _watching = false;
  bool _stopped = false;

  void stop() => _stopped = true;

  /// Follows what other tills save, for as long as the app is open; a
  /// customer display also follows its till.
  void watch() {
    if (_watching) return;
    _watching = true;
    _stopped = false;
    unawaited(_watch());
    if (SmartPageValues.mirrorKey.isNotEmpty) {
      unawaited(_hear());
      unawaited(_follow());
    }
  }

  Future<void> _watch() async {
    int since = 0;
    Duration wait = const Duration(seconds: 1);
    while (!_stopped) {
      try {
        final Map<String, Object?> news = await host.server.send(
          'live',
          <String, Object?>{'since': since, 'client': SmartPageSession.client},
        );
        if (_stopped) break;
        final Object? number = news['number'];
        if (number is! num) throw const SmartPageError('no live changes');
        since = number.toInt();
        wait = const Duration(seconds: 1);
        final List<SmartPageSession> pages = SmartPageSession.open.toList();
        if (news['again'] == true) {
          for (final SmartPageSession page in pages) {
            unawaited(page.load());
          }
          unawaited(_follow());
          continue;
        }
        final Object? objects = news['objects'];
        if (objects is List && objects.isNotEmpty) {
          for (final SmartPageSession page in pages) {
            unawaited(page.changedElsewhere(objects.cast<String>()));
          }
        }
        final Object? screens = news['screens'];
        if (screens is List && screens.contains(SmartPageValues.mirrorKey)) {
          unawaited(_follow());
        }
      } on SmartPageError {
        // No connection, or signed out: try again, less and less often.
        await Future<void>.delayed(wait);
        if (wait < const Duration(seconds: 30)) wait *= 2;
      }
    }
    _watching = false;
  }

  final Map<String, String> _seen = <String, String>{};

  // Subs already run because the till's window said so.
  final Map<String, int> _ran = <String, int>{};

  // What the till asked of its screens, from the server.
  Future<void> _follow() async {
    if (SmartPageValues.mirrorKey.isEmpty) return;
    try {
      final Map<String, Object?> state = await host.server.send(
        '/screens/current-session',
        <String, Object?>{'mirrorKey': SmartPageValues.mirrorKey},
      );
      for (final String kind in const <String>['tabs', 'values', 'runs']) {
        final Object? all = state[kind];
        if (all is! Map) continue;
        all.forEach((Object? name, Object? value) {
          final String now = jsonEncode(value);
          if (_seen['$kind/$name'] == now) return;
          final List<String> parts = '$name'.split('|');
          if (parts.length < 2) return;
          final bool shown = switch (kind) {
            'tabs' => _take(<String, Object?>{
                'kind': 'tab',
                'page': parts[0],
                'multiPage': parts[1],
                'tab': value,
              }),
            'values' => parts.length > 2 &&
                _take(<String, Object?>{
                  'kind': 'value',
                  'page': parts[0],
                  'component': parts[1],
                  'property': parts[2],
                  'value': value,
                }),
            _ => _alreadyRan('$name') ||
                _take(<String, Object?>{
                  'kind': 'run',
                  'page': parts[0],
                  'sub': parts[1],
                }),
          };
          // A page that is not open yet gets it when it is.
          if (shown) _seen['$kind/$name'] = now;
        });
      }
    } on SmartPageError catch (error) {
      debugPrint('Till: ${error.message}');
    }
  }

  bool _alreadyRan(String name) {
    final int times = _ran[name] ?? 0;
    if (times > 0) _ran[name] = times - 1;
    return times > 0;
  }

  // The same, straight from the till's own window.
  Future<void> _hear() async {
    while (!_stopped) {
      try {
        final Map<String, Object?> message =
            await host.device('hear', const <String, Object?>{});
        if (_take(message) && message['kind'] == 'run') {
          final String name =
              '${message['page']}|${message['sub']}'.toLowerCase();
          _ran[name] = (_ran[name] ?? 0) + 1;
        }
      } on SmartPageError {
        return;
      }
    }
  }

  bool _take(Map<String, Object?> message) {
    final String page = '${message['page'] ?? ''}'.toLowerCase();
    final List<SmartPageSession> here = <SmartPageSession>[
      for (final SmartPageSession open in SmartPageSession.open)
        if (open.page.split('.').first.toLowerCase() == page) open,
    ];
    final Object? tab = message['tab'];
    for (final SmartPageSession open in here) {
      switch (message['kind']) {
        case 'tab':
          if (tab is num) open.showTab('${message['multiPage']}', tab.toInt());
        case 'value':
          open.takeValue('${message['component']}', '${message['property']}',
              message['value']);
        case 'run':
          open.runSub('${message['sub']}');
      }
    }
    return here.isNotEmpty;
  }

  // ---- windows ----

  /// Asks "Which till is this?" on a device that is none yet, once.
  Future<void> askTill() async {
    if (_askedTill ||
        SmartPageValues.mirrorKey.isNotEmpty ||
        !_key.hasMatch(SmartPageValues.deviceKey)) return;
    _askedTill = true;
    try {
      if ((await remember('une.tillPicker.notNow')) == '1') return;
      final Map<String, Object?> answer = await host.server
          .send('till', <String, Object?>{'values': _values()});
      if (answer['till'] != null) return;
      final BuildContext? where = host.overlay;
      if (where == null || !where.mounted) return;
      await showSmartTillPicker(where, this, answer['tills']);
    } on SmartPageError catch (error) {
      _askedTill = false;
      debugPrint('Till: ${error.message}');
    }
  }

  bool _askedTill = false;

  /// Makes this device till [id]; the open pages then show its rows.
  Future<void> setTill(String id, String code) async {
    await host.server.send('till/assign', <String, Object?>{
      'values': _values(),
      'tillId': id,
      'code': code,
    });
    for (final SmartPageSession page in SmartPageSession.open.toList()) {
      unawaited(page.load());
    }
  }

  /// A small note kept on this device; blank when there is none.
  Future<String> remember(String name, [String? value]) async {
    try {
      final Map<String, Object?> kept = await host.device(
        'remember',
        <String, Object?>{
          'name': name,
          if (value != null) 'value': value,
        },
      );
      return '${kept['value'] ?? ''}';
    } on SmartPageError {
      return '';
    }
  }

  /// The paired screens of this device (or of a guest record).
  Future<Map<String, Object?>> screens(String name,
          [Map<String, Object?> body = const <String, Object?>{}]) =>
      host.server.send('/screens/$name', <String, Object?>{
        'deviceKey': SmartPageValues.deviceKey,
        ...body,
      });

  /// The Smart Paired Screens component [id] of an open page: its list, and
  /// what its buttons do.
  Future<void> pairedScreens(SmartPageSession page, String id) async {
    Map<String, Object?> facts = const <String, Object?>{};
    void show(SmartBinding Function(SmartBinding) change) {
      if (!page.closed) page.bindingFor(id).update(change);
    }

    Future<void> list() async {
      try {
        final Object? all = (await screens('list'))['screens'];
        show((SmartBinding now) => now.copyWith(
              error: null,
              rows: <Map<String, Object?>?>[
                if (all is List)
                  for (final Object? screen in all)
                    if (screen is Map) Map<String, Object?>.from(screen),
              ],
            ));
      } on SmartPageError catch (error) {
        show((SmartBinding now) => now.copyWith(error: error.message));
      }
    }

    show((SmartBinding now) => now.copyWith(onTap: (Object? value) async {
          final Map<Object?, Object?> action =
              value is Map ? value : const <Object?, Object?>{};
          switch (action['action']) {
            case 'add':
              await screens('approve', <String, Object?>{
                'code': action['code'],
                'name': action['name'],
                'appId': host.app,
                'pageApiName': action['page'],
              });
            case 'rename':
              await screens('rename', <String, Object?>{
                'id': action['id'],
                'name': action['name'],
              });
            case 'revoke':
              await screens('revoke', <String, Object?>{'id': action['id']});
            case 'autoOpen:set':
              await setAutoOpen(
                  action['on'] == true ? '${action['page'] ?? ''}' : '');
              return;
          }
          await list();
        }));
    try {
      facts = <String, Object?>{
        ...await host.device('host', const <String, Object?>{}),
        'autoOpen': (await autoOpenPage()).isNotEmpty,
      };
    } on SmartPageError {
      // A phone has no second screen of its own.
    }
    show((SmartBinding now) => now.copyWith(record: facts));
    await list();
    Timer.periodic(const Duration(seconds: 15), (Timer timer) {
      page.closed ? timer.cancel() : unawaited(list());
    });
  }

  /// "Open on this computer's second screen": the page kept for it.
  Future<String> autoOpenPage() async => '${(await host.device(
        'autoOpenGet',
        <String, Object?>{'app': host.app},
      ))['page'] ?? ''}';

  Future<void> setAutoOpen(String page) async {
    await host.device(
        'autoOpenSet', <String, Object?>{'app': host.app, 'page': page});
    if (page.isNotEmpty) await autoOpen();
  }

  /// Opens this device's customer display if that setting is on.
  Future<void> autoOpen() async {
    try {
      await host.device('autoOpen', <String, Object?>{
        'app': host.app,
        'mirror': SmartPageValues.deviceKey,
      });
    } on SmartPageError catch (error) {
      debugPrint('Second screen: ${error.message}');
    }
  }
}
