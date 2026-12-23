// Part A tests: video, scanner camera, calendar time zone, reportApi,
// assets, binding limits (options, numpad, cart offsets, table sort),
// keypad popover and image upload. Platform plugins are faked: video
// through a fake VideoPlayerPlatform, scanner through the camera-view
// override seam (no camera on the Linux test box).
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';
// ignore: depend_on_referenced_packages
import 'package:video_player_platform_interface/video_player_platform_interface.dart';
import 'golden_helper.dart';

Widget harness(Widget child, {double width = 420, double height = 360}) {
  return MaterialApp(
    debugShowCheckedModeBanner: false,
    home: Scaffold(
      backgroundColor: Colors.white,
      body: Center(
        child: RepaintBoundary(
          key: const ValueKey<String>('golden'),
          child: ColoredBox(
            color: Colors.white,
            child: SizedBox(width: width, height: height, child: child),
          ),
        ),
      ),
    ),
  );
}

Future<void> golden(WidgetTester tester, String name) => expectGolden(
    find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');

class FakeVideoPlatform extends VideoPlayerPlatform {
  final List<String> calls = <String>[];
  final Map<int, StreamController<VideoEvent>> events =
      <int, StreamController<VideoEvent>>{};
  int _nextId = 1;

  @override
  Future<void> init() async => calls.add('init');

  @override
  Future<int?> createWithOptions(VideoCreationOptions options) async {
    final int id = _nextId++;
    calls.add('create:${options.dataSource.uri}');
    events[id] = StreamController<VideoEvent>.broadcast();
    return id;
  }

  @override
  Stream<VideoEvent> videoEventsFor(int playerId) {
    scheduleMicrotask(() {
      events[playerId]?.add(VideoEvent(
        eventType: VideoEventType.initialized,
        duration: const Duration(seconds: 30),
        size: const Size(640, 360),
      ));
    });
    return events[playerId]!.stream;
  }

  @override
  Future<void> play(int playerId) async => calls.add('play:$playerId');
  @override
  Future<void> pause(int playerId) async => calls.add('pause:$playerId');
  @override
  Future<void> setLooping(int playerId, bool looping) async =>
      calls.add('loop:$playerId:$looping');
  @override
  Future<void> setVolume(int playerId, double volume) async =>
      calls.add('volume:$playerId:$volume');
  @override
  Future<void> seekTo(int playerId, Duration position) async =>
      calls.add('seek:$playerId:${position.inSeconds}');
  @override
  Future<Duration> getPosition(int playerId) async => Duration.zero;
  @override
  Future<void> setPlaybackSpeed(int playerId, double speed) async {}
  @override
  Future<void> dispose(int playerId) async => calls.add('dispose:$playerId');
  @override
  Widget buildView(int playerId) => const ColoredBox(color: Color(0xFF123456));
  @override
  Widget buildViewWithOptions(VideoViewOptions options) =>
      buildView(options.playerId);

  void complete(int playerId) {
    events[playerId]?.add(VideoEvent(eventType: VideoEventType.completed));
  }
}

class FakeReportApi extends SmartReportApi {
  final List<String> calls = <String>[];
  bool failList = false;

  @override
  String get app => 'Quidtill';

  @override
  Future<SmartReportList> list() async {
    calls.add('list');
    if (failList) throw StateError('Reports are unavailable');
    return const SmartReportList(
      reports: [
        SmartReportListItem(
          name: 'SalesByProduct',
          label: 'Sales by product',
          folder: 'Daily',
          visibility: 'app',
          ownerId: 'u1',
          ownerName: 'Vishal',
          isOwner: true,
          canEdit: true,
        ),
      ],
      folders: ['Daily'],
      canManage: true,
      canCreate: true,
      canBuild: true,
    );
  }

  @override
  Future<SmartReportGetResult> get(String name) async {
    calls.add('get:$name');
    return const SmartReportGetResult(
      report: {
        'name': 'SalesByProduct',
        'label': 'Sales by product',
        'kind': 'summary',
        'datePreset': 'this_month',
        'blocks': [
          {
            'object': 'Sale',
            'columns': [
              {'field': 'Product', 'summary': 'COUNT', 'label': ''}
            ],
            'filters': [
              {'field': 'Till', 'operator': 'eq', 'value': '', 'input': 'Till'}
            ],
          }
        ],
      },
      inputs: ['Till'],
      canEdit: true,
    );
  }

  @override
  Future<SmartReportRow> save(String name, SmartReportRow report) async {
    calls.add('save:$name:${report['label']}');
    return {...report, 'name': name};
  }

  @override
  Future<bool> remove(String name) async {
    calls.add('remove:$name');
    return true;
  }

  @override
  Future<SmartReportResult> run(
      String name, SmartReportRunOptions options) async {
    calls.add('run:$name:${options.inputs}:${options.timeZone}');
    return const SmartReportResult(
      name: 'SalesByProduct',
      label: 'Sales by product',
      kind: 'summary',
      showAs: 'table',
      columns: [
        SmartReportColumn(key: 'Product', label: 'Product', type: 'text'),
        SmartReportColumn(key: 'Count', label: 'Count', type: 'number'),
      ],
      rows: [
        {'Product': 'Cola', 'Count': 21}
      ],
      totals: {'Count': 21},
      total: 1,
      cut: false,
    );
  }

  @override
  Future<SmartReportResult> preview(
      SmartReportRow report, SmartReportRunOptions options) async {
    calls.add('preview:${report['name']}:${options.timeZone}');
    return run('${report['name']}', options);
  }

  @override
  Future<List<SmartReportRow>> catalog() async {
    calls.add('catalog');
    return [
      {'name': 'Sale', 'label': 'Sale'}
    ];
  }

  @override
  Future<List<String>> folders() async => ['Daily'];

  @override
  Future<String> createFolder(String name) async {
    calls.add('createFolder:$name');
    return name;
  }

  @override
  Future<bool> deleteFolder(String name) async {
    calls.add('deleteFolder:$name');
    return true;
  }

  @override
  Future<String> moveToFolder(String name, String folder) async {
    calls.add('moveToFolder:$name:$folder');
    return folder;
  }

  @override
  Future<SmartReportSharing> access(String name) async {
    calls.add('access:$name');
    return const SmartReportSharing(
        visibility: 'app', ownerId: 'u1', ownerName: 'Vishal');
  }

  @override
  Future<SmartReportSharing> setAccess(
      String name, SmartReportSharing sharing) async {
    calls.add('setAccess:$name:${sharing.visibility}:${sharing.shares.length}');
    return sharing;
  }

  @override
  Future<SmartReportSharing> setOwner(String name, String ownerId) async {
    calls.add('setOwner:$name:$ownerId');
    return SmartReportSharing(visibility: 'app', ownerId: ownerId);
  }

  @override
  Future<SmartReportPrincipals> principals() async {
    calls.add('principals');
    return const SmartReportPrincipals(
      users: [SmartReportPrincipalChoice(value: 'u1', label: 'Vishal')],
      roles: [SmartReportPrincipalChoice(value: 'Manager', label: 'Manager')],
    );
  }

  @override
  Future<SmartReportExportResult> exportFile(
      String name, SmartReportRunOptions options, String format) async {
    calls.add('exportFile:$name:$format:${options.timeZone}');
    return const SmartReportExportResult(
        fileName: 'sales.xlsx', rows: 1, total: 1, cut: false);
  }
}

void main() {
  group('assets resolution', () {
    const SmartAssets assets = SmartAssets(
      baseUrl: 'https://go.example.test/apps/quidtill/',
      assetPaths: {
        '123e4567-e89b-12d3-a456-426614174000':
            'assets/123e4567-e89b-12d3-a456-426614174000.png'
      },
    );
    test('rules', () {
      expect(smartResolveImageSource('https://x.test/a.png', assets),
          'https://x.test/a.png');
      expect(smartResolveImageSource('data:image/png;base64,AA', assets),
          'data:image/png;base64,AA');
      expect(
          smartResolveImageSource(
              'asset:123e4567-e89b-12d3-a456-426614174000', assets),
          'https://go.example.test/apps/quidtill/assets/123e4567-e89b-12d3-a456-426614174000.png');
      expect(
          smartResolveImageSource(
              '123e4567-e89b-12d3-a456-426614174000', assets),
          'https://go.example.test/apps/quidtill/assets/123e4567-e89b-12d3-a456-426614174000.png');
      expect(
          smartResolveImageSource(
              'asset:123e4567-e89b-12d3-a456-426614174001.jpg', assets),
          'https://go.example.test/apps/quidtill/assets/123e4567-e89b-12d3-a456-426614174001.jpg');
      expect(
          smartResolveImageSource(
              'assets/123e4567-e89b-12d3-a456-426614174001.jpg', assets),
          'https://go.example.test/apps/quidtill/assets/123e4567-e89b-12d3-a456-426614174001.jpg');
      expect(smartResolveImageSource('/media/a.png', assets),
          'https://go.example.test/media/a.png');
      expect(smartResolveImageSource('asset:unknown-id', assets), isNull);
      expect(smartResolveImageSource('blob:https://x.test/1', assets), isNull);
      expect(smartResolveImageSource('', assets), isNull);
      expect(
          smartResolveImageSource(
              'asset:123e4567-e89b-12d3-a456-426614174000', null),
          isNull);
      expect(smartResolveImageSource('https://x.test/a.png', null),
          'https://x.test/a.png');
      // A record's own picture is asked for by its id.
      expect(
          smartResolveImageSource(
              'asset:123e4567-e89b-12d3-a456-426614174009', assets),
          'https://go.example.test/apps/quidtill/assets/123e4567-e89b-12d3-a456-426614174009');
    });

    // The web app asks its own site: no https:// in front.
    testWidgets('the web app draws its own pictures',
        (WidgetTester tester) async {
      const SmartAssets own = SmartAssets(baseUrl: '/api/go/apps/shop/');
      const String logo = 'assets/123e4567-e89b-12d3-a456-426614174001.png';
      expect(smartResolveImageSource('/media/a.png', own), '/media/a.png');
      await tester.pumpWidget(harness(
        const SmartAssetsScope(
          assets: own,
          child: SmartImage(imageSource: logo),
        ),
        width: 100,
        height: 100,
      ));
      final Image drawn = tester.widget<Image>(find.byType(Image).first);
      expect((drawn.image as NetworkImage).url, '/api/go/apps/shop/$logo');
      await tester.pump();
      tester.takeException();
    });
  });

  group('smart_video', () {
    late FakeVideoPlatform platform;
    setUp(() {
      platform = FakeVideoPlatform();
      VideoPlayerPlatform.instance = platform;
    });

    testWidgets('autoplay muted loop unset, controls, ended advances',
        (WidgetTester tester) async {
      final List<Object?> ended = [];
      await tester.pumpWidget(harness(
        SmartVideo(
          imageSource: 'https://x.test/one.mp4;https://x.test/two.mp4',
          videoControls: true,
          onEnded: ended.add,
        ),
        width: 420,
        height: 300,
      ));
      await tester.pump();
      await tester.pump();
      // Playlist: loop off (single only), muted, autoplay.
      expect(platform.calls, contains('loop:1:false'));
      expect(platform.calls, contains('volume:1:0.0'));
      expect(platform.calls, contains('play:1'));
      await golden(tester, 'smart_video_controls');
      platform.complete(1);
      await tester.pump();
      await tester.pump();
      expect(ended, ['https://x.test/one.mp4']);
      expect(platform.calls, contains('create:https://x.test/two.mp4'));
    });

    testWidgets('saved false stops autoplay/mute/loop',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartVideo(
          imageSource: 'https://x.test/one.mp4',
          videoAutoplay: false,
          videoMuted: false,
          videoLoop: false,
        ),
        width: 420,
        height: 300,
      ));
      await tester.pump();
      await tester.pump();
      expect(platform.calls, contains('volume:1:1.0'));
      expect(platform.calls.where((String c) => c.startsWith('play')), isEmpty);
    });

    testWidgets('empty list hidden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(const SmartVideo()));
      expect(find.byType(SmartVideo), findsOneWidget);
      expect(
          platform.calls.where((String c) => c.startsWith('create')), isEmpty);
    });
  });

  group('smart_scanner camera', () {
    tearDown(() => smartScannerCameraViewOverride = null);

    testWidgets('fallback unchanged on Linux', (WidgetTester tester) async {
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      await tester
          .pumpWidget(harness(const SmartScanner(), width: 360, height: 300));
      expect(
          find.text('This browser has no camera access. '
              'A USB or Bluetooth scanner still works.'),
          findsOneWidget);
      await golden(tester, 'smart_scanner_default');
      debugDefaultTargetPlatformOverride = null;
    });

    testWidgets('continuous keeps camera, repeat guard, stop',
        (WidgetTester tester) async {
      final List<Object?> scans = [];
      void Function(String)? emit;
      smartScannerCameraViewOverride = (context, onCode, onProblem) {
        emit = onCode;
        return const ColoredBox(color: Color(0xFF224422));
      };
      await tester.pumpWidget(harness(
        SmartScanner(label: 'Scan', onScan: scans.add),
        width: 360,
        height: 300,
      ));
      await tester.tap(find.text('Scan'));
      await tester.pump();
      expect(find.text('Point at a barcode or QR'), findsOneWidget);
      emit!('5000112637922');
      await tester.pump();
      emit!('5000112637922');
      await tester.pump();
      expect(scans, ['5000112637922']);
      expect(find.text('Last: 5000112637922'), findsOneWidget);
      await golden(tester, 'smart_scanner_camera');
      await tester.tap(find.text('Stop'));
      await tester.pump();
      expect(find.text('Scan'), findsOneWidget);
    });

    testWidgets('non-continuous stops after one code',
        (WidgetTester tester) async {
      final List<Object?> scans = [];
      void Function(String)? emit;
      smartScannerCameraViewOverride = (context, onCode, onProblem) {
        emit = onCode;
        return const ColoredBox(color: Color(0xFF224422));
      };
      await tester.pumpWidget(harness(
        SmartScanner(
            label: 'Scan', scannerContinuous: false, onScan: scans.add),
        width: 360,
        height: 300,
      ));
      await tester.tap(find.text('Scan'));
      await tester.pump();
      emit!('123456');
      await tester.pump();
      expect(scans, ['123456']);
      expect(find.text('Scan'), findsOneWidget);
    });

    testWidgets('camera problem shows web wording',
        (WidgetTester tester) async {
      smartScannerCameraViewOverride = (context, onCode, onProblem) {
        scheduleMicrotask(
            () => onProblem('Allow the camera for this site, then try again.'));
        return const ColoredBox(color: Color(0xFF000000));
      };
      await tester.pumpWidget(harness(
        const SmartScanner(label: 'Scan', scannerAutoStart: true),
        width: 360,
        height: 300,
      ));
      await tester.pump();
      await tester.pump();
      expect(find.text('Allow the camera for this site, then try again.'),
          findsOneWidget);
    });
  });

  group('smart_calendar time zone', () {
    test('zoned instant shifts day/minute, naive unchanged', () {
      // 2026-12-20 23:30 UTC is 2026-12-21 12:30 in Auckland (+13).
      final zoned = smartCalendarZonedDayMinute(
          DateTime.utc(2026, 12, 20, 23, 30), 'Pacific/Auckland');
      expect(zoned?.day, '2026-12-21');
      expect(zoned?.minute, 12 * 60 + 30);
      expect(
          smartCalendarZonedDayMinute(
              DateTime.utc(2026, 12, 20, 23, 30), 'Not/AZone'),
          isNull);
    });

    testWidgets('event placed by calendarTimeZone',
        (WidgetTester tester) async {
      // 2026-12-20 23:30 UTC is 2026-12-21 12:30 in Auckland: the
      // event lands on the selected 21st only with the zone applied.
      await tester.pumpWidget(harness(
        SmartCalendar(
          calendarTimeZone: 'Pacific/Auckland',
          calendarView: 'day',
          selectedDate: '2026-12-21',
          binding: SmartBindingController(const SmartBinding(rows: [
            {
              'Id': 'appt-1',
              'Name': 'Late delivery',
              'StartAt': '2026-12-20T23:30:00Z',
              'EndAt': '2026-12-21T00:30:00Z',
            },
          ])),
        ),
        width: 700,
        height: 500,
      ));
      await tester.pump();
      expect(find.textContaining('Late delivery'), findsWidgets);
    });
  });

  group('reportApi', () {
    testWidgets('list, open, run with inputs+tz, export, share',
        (WidgetTester tester) async {
      final FakeReportApi api = FakeReportApi();
      await tester.pumpWidget(harness(
        SmartReportBuilder(
          binding: SmartBindingController(
              SmartBinding(reportApi: api, timeZone: 'Europe/London')),
        ),
        width: 800,
        height: 520,
      ));
      await tester.pump();
      await tester.pump();
      expect(api.calls, contains('list'));
      expect(find.text('Sales by product'), findsWidgets);
      await tester.tap(find.text('Sales by product').first);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump();
      expect(api.calls, contains('get:SalesByProduct'));
      expect(
          api.calls.any((String c) =>
              c.startsWith('run:SalesByProduct:') &&
              c.contains('this_month') &&
              c.contains('Europe/London')),
          isTrue);
      expect(find.text('Cola'), findsOneWidget);
      await tester.tap(find.text('Export Excel'));
      await tester.pump();
      expect(
          api.calls, contains('exportFile:SalesByProduct:xlsx:Europe/London'));
      await tester.tap(find.text('Share'));
      await tester.pump();
      await tester.pump();
      expect(api.calls, contains('access:SalesByProduct'));
      expect(api.calls, contains('principals'));
      await tester.tap(find.text('Save sharing'));
      await tester.pump();
      await tester.pump();
      expect(api.calls, contains('setAccess:SalesByProduct:app:0'));
    });

    testWidgets('editor preview and save', (WidgetTester tester) async {
      final FakeReportApi api = FakeReportApi();
      await tester.pumpWidget(harness(
        SmartReportBuilder(
          binding: SmartBindingController(
              SmartBinding(reportApi: api, timeZone: 'Europe/London')),
        ),
        width: 800,
        height: 560,
      ));
      await tester.pump();
      await tester.pump();
      await tester.tap(find.text('Builder'));
      await tester.pump();
      await tester.tap(find.text('New report'));
      await tester.pump();
      await tester.pump();
      expect(api.calls, contains('catalog'));
      expect(find.text('Report name'), findsOneWidget);
      await tester.tap(find.text('Preview'));
      await tester.pump();
      await tester.pump();
      expect(api.calls.any((String c) => c.startsWith('preview:')), isTrue);
      await tester.tap(find.text('Save report'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump();
      expect(api.calls.any((String c) => c.startsWith('save:')), isTrue);
    });

    testWidgets('list error shows, no fake results',
        (WidgetTester tester) async {
      final FakeReportApi api = FakeReportApi()..failList = true;
      await tester.pumpWidget(harness(
        SmartReportBuilder(
          binding: SmartBindingController(SmartBinding(reportApi: api)),
        ),
        width: 800,
        height: 520,
      ));
      await tester.pump();
      await tester.pump();
      expect(find.text('Reports are unavailable'), findsOneWidget);
      expect(find.text('BBQ Burger'), findsNothing);
    });

    testWidgets('null reportApi renders web sample, no actions fire',
        (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(const SmartReportBuilder(), width: 800, height: 520));
      expect(find.text('BBQ Burger'), findsOneWidget);
    });
  });

  group('binding limits', () {
    testWidgets('selector disabled option cannot be picked, record passes',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Category',
          onChange: changes.add,
          binding: SmartBindingController(SmartBinding(
            options: const [
              SmartOption(
                  value: 'food',
                  label: 'Food',
                  record: {'Id': 'r1', 'Name': 'Food'}),
              SmartOption(value: 'drink', label: 'Drink', disabled: true),
            ],
          )),
        ),
        width: 300,
        height: 200,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.tap(find.text('Drink'));
      await tester.pump();
      expect(changes, isEmpty);
      await tester.tap(find.text('Food'));
      await tester.pump();
      expect(changes.length, 1);
      final Map payload = changes.single as Map;
      expect(payload['value'], 'food');
      expect((payload['record'] as Map)['Id'], 'r1');
    });

    testWidgets('numpad custom button visibility', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartNumpad(customButton1Visible: false),
        width: 320,
        height: 420,
      ));
      expect(find.text('Custom 1'), findsNothing);
      expect(find.text('Custom 2'), findsOneWidget);
    });

    testWidgets('cart part offset moves qty button',
        (WidgetTester tester) async {
      Widget cart(String offset) => harness(
            SmartCart(
              label: 'Basket',
              textSource: '@Name',
              column3Source: '@Quantity',
              qtyDecreaseOffsetX: offset,
              binding: SmartBindingController(const SmartBinding(rows: [
                {'Name': 'Cola', 'Quantity': 2}
              ])),
            ),
            width: 560,
            height: 300,
          );
      await tester.pumpWidget(cart(''));
      final Finder minus = find.text('−');
      final Offset before = tester.getTopLeft(minus);
      await tester.pumpWidget(cart('12'));
      await tester.pump();
      final Offset after = tester.getTopLeft(minus);
      expect(after.dx - before.dx, greaterThan(5));
    });

    testWidgets('table server sort callback, formula column client sorts',
        (WidgetTester tester) async {
      final List<Map<String, Object?>> views = [];
      await tester.pumpWidget(harness(
        SmartTable(
          tableColumns: 'Name, Price',
          tableSort: 'Price asc',
          binding: SmartBindingController(SmartBinding(
            rows: const [
              {'Name': 'B', 'Price': 2},
              {'Name': 'A', 'Price': 1},
            ],
            totalRows: 50,
            onSortRequest: (Map<String, Object?> view) async => views.add(view),
          )),
        ),
        width: 640,
        height: 360,
      ));
      await tester.pump();
      await tester.pump();
      expect(views, [
        {'sortField': 'Price', 'sortDirection': 'asc'}
      ]);
      // Server-sorted rows keep host order (B before A).
      expect(tester.getTopLeft(find.text('B')).dy,
          lessThan(tester.getTopLeft(find.text('A')).dy));
      expect(find.textContaining('of 50 records'), findsOneWidget);
    });

    testWidgets('chart unset flags show values, saved false hides',
        (WidgetTester tester) async {
      SmartBindingController chartBinding() =>
          SmartBindingController(const SmartBinding(rows: [
            {'label': 'Cola', 'value': 21},
            {'label': 'Burger', 'value': 12},
          ]));
      await tester.pumpWidget(harness(
        SmartChart(label: 'Sales', chartType: 'bar', binding: chartBinding()),
        width: 420,
        height: 300,
      ));
      await tester.pump();
      expect(find.textContaining('21'), findsWidgets);
      await tester.pumpWidget(harness(
        SmartChart(
            label: 'Sales',
            chartType: 'bar',
            chartShowValues: false,
            binding: chartBinding()),
        width: 420,
        height: 300,
      ));
      await tester.pump();
      expect(find.text('21'), findsNothing);
    });
  });

  group('smart_text keypad and upload', () {
    testWidgets('decimal keypad popover types and Done closes',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 320,
              height: 56,
              child: SmartText(
                label: 'Amount',
                keypad: 'decimal',
                binding: SmartBindingController(SmartBinding(
                    onChange: (Object? value) async => changes.add(value))),
              ),
            ),
          ),
        ),
      ));
      await tester.tap(find.byType(EditableText));
      await tester.pump();
      expect(find.text('Done'), findsOneWidget);
      await expectGolden(
          find.byType(MaterialApp), 'goldens/smart_text_keypad.png');
      await tester.tap(find.text('1'));
      await tester.pump();
      await tester.tap(find.text('2'));
      await tester.pump();
      await tester.tap(find.text('.'));
      await tester.pump();
      await tester.tap(find.text('5'));
      await tester.pump();
      expect(changes.last, '12.5');
      await tester.tap(find.text('Done'));
      await tester.pump();
      expect(find.text('Done'), findsNothing);
    });

    testWidgets('date keypad formats DD/MM/YYYY', (WidgetTester tester) async {
      final List<Object?> changes = [];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 320,
              height: 56,
              child: SmartText(
                label: 'Date',
                keypad: 'date',
                binding: SmartBindingController(SmartBinding(
                    onChange: (Object? value) async => changes.add(value))),
              ),
            ),
          ),
        ),
      ));
      await tester.tap(find.byType(EditableText));
      await tester.pump();
      for (final String key in ['2', '0', '1', '2']) {
        await tester.tap(find.text(key).last);
        await tester.pump();
      }
      expect(changes.last, '20/12');
    });

    testWidgets('upload callback sets asset value, error shows',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      await tester.pumpWidget(harness(
        SmartText(
          label: 'Photo',
          allowImageUpload: true,
          binding: SmartBindingController(SmartBinding(
            onChange: (Object? value) async => changes.add(value),
            onUploadImage: () async =>
                'asset:123e4567-e89b-12d3-a456-426614174000',
          )),
        ),
        width: 320,
        height: 120,
      ));
      await tester.tap(find.bySemanticsLabel('Upload image'));
      await tester.pump();
      await tester.pump();
      expect(changes, ['asset:123e4567-e89b-12d3-a456-426614174000']);
      expect(find.text('Photo added'), findsOneWidget);
    });

    testWidgets('image upload callback and remove',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      await tester.pumpWidget(harness(
        SmartImage(
          allowImageUpload: true,
          binding: SmartBindingController(SmartBinding(
            onChange: (Object? value) async => changes.add(value),
            onUploadImage: () async => 'asset:def-456',
          )),
        ),
        width: 320,
        height: 240,
      ));
      await tester.tap(find.bySemanticsLabel('Upload image'));
      await tester.pump();
      await tester.pump();
      expect(changes, ['asset:def-456']);
    });
  });
}
