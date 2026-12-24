import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'package:smart_widgets/src/smart_paper.dart';

typedef _Json = Map<String, Object?>;

class _Server implements SmartPageServer {
  final List<(String, _Json)> posted = <(String, _Json)>[];
  final Map<String, _Json> replies = <String, _Json>{};
  final List<_Json> answered = <_Json>[];
  final List<List<String>> objects = <List<String>>[];
  _Json data = <String, Object?>{};

  @override
  Future<_Json> send(String path, _Json body) async {
    posted.add((path, body));
    return replies[path] ?? <String, Object?>{};
  }

  @override
  Future<SmartPageAnswer> pageData(
      String page, _Json values, List<String> changed,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]}) async {
    this.objects.add(objects);
    return SmartPageAnswer(data);
  }

  @override
  Future<_Json> plan(String page) async => <String, Object?>{};

  @override
  Future<_Json> held(
          String page, _Json values, Map<String, List<String>> shown) async =>
      <String, Object?>{};

  @override
  Future<_Json> action({
    required String page,
    required String bindingKey,
    required String event,
    required _Json values,
    required List<String> changed,
    required String requestId,
    _Json answers = const <String, Object?>{},
  }) async {
    answered.add(Map<String, Object?>.of(answers));
    return answers.containsKey('createPdf')
        ? <String, Object?>{}
        : <String, Object?>{
            'Needs': <String, Object?>{
              'Kind': 'create-pdf',
              'Key': 'createPdf',
              'Template': 'receipt',
              'RecordID': 'r1',
            },
          };
  }
}

class _Host implements SmartDeviceHost {
  _Host(this.server, this.navigator, this.pages);
  @override
  final _Server server;
  final GlobalKey<NavigatorState> navigator;
  final Map<String, WidgetBuilder> pages;
  final List<(String, _Json)> calls = <(String, _Json)>[];
  bool broken = false;

  @override
  String get app => 'shop';
  @override
  BuildContext? get overlay => navigator.currentContext;
  @override
  WidgetBuilder? paper(String name, String recordId) => pages[name];
  @override
  Future<_Json> device(String name, _Json input) async {
    if (broken && name == 'send') throw const SmartPageError('no paper');
    calls.add((name, input));
    return <String, Object?>{};
  }
}

void main() {
  test('a list takes the height of its rows and moves what is below it', () {
    final List<SmartPaperBox> placed = smartPaperFlow(const <SmartPaperBox>[
      SmartPaperBox(0, 40),
      SmartPaperBox(50, 100, 60),
      SmartPaperBox(160, 20),
      SmartPaperBox(60, 10),
    ]);
    expect(placed.map((SmartPaperBox box) => box.top), <double>[0, 50, 220, 60]);
    expect(placed[1].height, 160);
    expect(smartPaperHeight(placed), 260);
    // Fewer rows use less paper, but a list never disappears.
    expect(
        smartPaperFlow(const <SmartPaperBox>[SmartPaperBox(0, 100, -90)])
            .single
            .height,
        24);
  });

  test('printer bytes are the published ones', () {
    expect(smartEscPos('Open'), <int>[27, 64, 27, 112, 0, 25, 250]);
    expect(smartEscPos('PRINT', '£1€é'),
        <int>[27, 64, 0x9c, 49, 0xd5, 63, 10, 10, 10, 10, 29, 86, 1]);
    expect(smartPrinterDots(302), 576);
    expect(smartPrinterDots(200), 424);
    final SmartPaperDots dots =
        SmartPaperDots(Uint8List.fromList(<int>[0x80, 0, 1]), 8, 3);
    expect(smartEscPosPicture(dots, band: 2), <int>[
      27, 64, //
      29, 118, 48, 0, 1, 0, 2, 0, 0x80, 0, //
      29, 118, 48, 0, 1, 0, 1, 0, 1, //
      10, 10, 10, 10, 29, 86, 1,
    ]);
  });

  testWidgets('a receipt becomes a real PNG for network printers',
      (WidgetTester tester) async {
    await tester.runAsync(() async {
      final Uint8List png = smartDotsPng(
          SmartPaperDots(Uint8List.fromList(<int>[0x80, 0, 1]), 8, 3));
      final ui.Codec codec = await ui.instantiateImageCodec(png);
      final ui.Image image = (await codec.getNextFrame()).image;
      expect(<int>[image.width, image.height], <int>[8, 3]);
      final ByteData pixels = (await image.toByteData())!;
      expect(pixels.getUint8(0), 0);
      expect(pixels.getUint8(4), 255);
      expect(pixels.getUint8((2 * 8 + 7) * 4), 0);
    });
  });

  late _Server server;
  late _Host host;
  late SmartDevices devices;
  late GlobalKey<NavigatorState> navigator;
  late SmartPageSession till;

  SmartPageSession session(String page) => SmartPageSession(
        page: page,
        server: server,
        bindingFor: (_) => SmartBindingController(),
        context: () => navigator.currentContext,
        host: () => navigator.currentContext,
        onSetting: (_, __) {},
        onScreen: (_, __) async => true,
        onEffect: devices.run,
        onNeeds: devices.answer,
      );

  Widget rows(int count) => ListView(
        padding: EdgeInsets.zero,
        children: <Widget>[
          for (int row = 0; row < count; row++)
            Container(height: 30, color: const Color(0xFF000000)),
        ],
      );

  Future<void> show(WidgetTester tester, {double width = 302}) async {
    navigator = GlobalKey<NavigatorState>();
    server = _Server();
    host = _Host(server, navigator, <String, WidgetBuilder>{
      'receipt': (BuildContext context) => _Paper(
            session: session('receipt'),
            width: width,
            children: <Widget>[
              Positioned(
                  left: 0, top: 10, width: width, height: 60, child: rows(10)),
              Positioned(
                left: 0,
                top: 80,
                width: 50,
                height: 20,
                child: const ColoredBox(color: Color(0xFF000000)),
              ),
            ],
          ),
    });
    devices = SmartDevices(host);
    till = session('till');
    addTearDown(till.close);
    await tester.pumpWidget(Directionality(
      textDirection: TextDirection.ltr,
      child: MediaQuery(
        data: const MediaQueryData(size: Size(800, 600)),
        child: Navigator(
          key: navigator,
          onGenerateRoute: (_) => PageRouteBuilder<void>(
              pageBuilder: (_, __, ___) => const SizedBox.expand()),
        ),
      ),
    ));
    await tester.pump();
  }

  Future<void> until(WidgetTester tester, bool Function() done) async {
    for (int turn = 0; turn < 120 && !done(); turn++) {
      await Future<void>.delayed(const Duration(milliseconds: 25));
      await tester.pump();
    }
    expect(done(), isTrue);
  }

  const Map<Object?, Object?> print = <Object?, Object?>{
    'Kind': 'print',
    'Template': 'receipt',
    'RecordID': 'r1',
    'Device': 'printer-1',
  };

  testWidgets('a receipt goes straight to the till printer',
      (WidgetTester tester) async {
    await show(tester);
    server.replies['device'] = <String, Object?>{
      'found': true,
      'connection': 'USB',
      'address': 'usb:1:2',
      'baud': 9600,
    };
    await tester.runAsync(() async {
      expect(await devices.run(till, print), isTrue);
      await until(tester, () => host.calls.isNotEmpty);
    });
    expect(host.calls.single.$1, 'send');
    final Uint8List bytes =
        base64Decode(host.calls.single.$2['bytes']! as String);
    // 10 rows of 30 at 10, the box 10 under them, 20 under that: 360 high
    // for 302 across, printed 576 dots wide.
    const int dots = 687;
    const int bands = 6;
    expect(bytes.length, 2 + bands * 8 + 72 * dots + 7);
    await tester.pump();
    expect(find.byType(_Paper, skipOffstage: false), findsNothing);
  });

  testWidgets('without a working printer the print window opens',
      (WidgetTester tester) async {
    await show(tester);
    host.broken = true;
    server.replies['device'] = <String, Object?>{
      'found': true,
      'connection': 'Serial',
    };
    await tester.runAsync(() async {
      await devices.run(till, print);
      await until(tester, () => host.calls.isNotEmpty);
    });
    expect(host.calls.single.$1, 'print');
    expect(host.calls.single.$2['width'], 302);
    expect(host.calls.single.$2['height'], 360);
  });

  testWidgets('CREATEPDF draws the pages and runs the action again',
      (WidgetTester tester) async {
    await show(tester, width: 500);
    server.replies['paper'] = <String, Object?>{'FileId': 'asset:1'};
    await tester.runAsync(() async {
      unawaited(till.run('b', 'k', 'click', null));
      await until(tester, () => server.answered.length == 2);
    });
    expect(server.answered.last['createPdf'],
        <String, Object?>{'FileId': 'asset:1'});
    final _Json sent = server.posted
        .firstWhere(((String, _Json) call) => call.$1 == 'paper')
        .$2;
    // 360 high on paper of 200: two pages.
    expect(sent['height'], 200);
    expect(sent['pages'], hasLength(2));
  });

  testWidgets('what others save is asked for once at a time',
      (WidgetTester tester) async {
    await show(tester);
    await till.load();
    server.objects.clear();
    unawaited(till.changedElsewhere(<String>['Cart']));
    unawaited(till.changedElsewhere(<String>['Line']));
    unawaited(till.changedElsewhere(<String>['Line']));
    await tester.pump();
    expect(server.objects, <List<String>>[
      <String>['Cart'],
      <String>['Line'],
    ]);
  });

  testWidgets('a device command and an unknown template',
      (WidgetTester tester) async {
    await show(tester);
    server.replies['device'] = <String, Object?>{'queued': true};
    await devices.run(till, <Object?, Object?>{
      'Kind': 'device',
      'Device': 'drawer-1',
      'DeviceCommand': 'Open',
    });
    await tester.pump();
    expect(host.calls, isEmpty);
    expect(server.posted.single.$2['device'], 'drawer-1');
    await devices.run(till, <Object?, Object?>{
      'Kind': 'print',
      'Template': 'gone',
    });
    await tester.pump();
    await tester.pump();
    expect(find.textContaining('Print Template gone is not in this app'),
        findsOneWidget);
  });
}

class _Paper extends StatefulWidget {
  const _Paper(
      {required this.session, required this.width, required this.children});
  final SmartPageSession session;
  final double width;
  final List<Widget> children;

  @override
  State<_Paper> createState() => _PaperState();
}

class _PaperState extends State<_Paper> {
  @override
  void initState() {
    super.initState();
    widget.session.start();
  }

  @override
  void dispose() {
    widget.session.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SmartPaperCanvas(
        canvasWidth: widget.width,
        canvasHeight: 200,
        session: widget.session,
        children: widget.children,
      );
}
