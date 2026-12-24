import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

typedef _Call = ({String event, Map<String, Object?> values, List<String> changed});

class _Server implements SmartPageServer {
  final Map<String, Object?> posted = <String, Object?>{};

  @override
  Future<Map<String, Object?>> send(
      String path, Map<String, Object?> body) async {
    posted[path] = body;
    return <String, Object?>{};
  }

  final List<_Call> actions = <_Call>[];
  final List<List<String>> asked = <List<String>>[];
  Map<String, Object?> data = <String, Object?>{};
  Future<Map<String, Object?>> Function(String event) answer =
      (_) async => <String, Object?>{};

  @override
  Future<SmartPageAnswer> pageData(
      String page, Map<String, Object?> values, List<String> changed,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]}) async {
    asked.add(live.isEmpty ? changed : <String>['live', ...live]);
    return SmartPageAnswer(data);
  }

  Map<String, Object?> planned = <String, Object?>{};
  Map<String, Object?> rows = <String, Object?>{};

  @override
  Future<Map<String, Object?>> plan(String page) async => planned;

  @override
  Future<Map<String, Object?>> held(String page, Map<String, Object?> values,
          Map<String, List<String>> shown) async =>
      rows;

  @override
  Future<Map<String, Object?>> action({
    required String page,
    required String bindingKey,
    required String event,
    required Map<String, Object?> values,
    required List<String> changed,
    required String requestId,
    Map<String, Object?> answers = const <String, Object?>{},
  }) {
    actions.add((event: event, values: values, changed: changed));
    return answer(event);
  }
}

Map<String, Object?> _effects(List<Map<String, Object?>> effects) =>
    <String, Object?>{'Effects': effects};

void main() {
  test('a device key is one the server accepts', () {
    final String key = newSmartDeviceKey();
    expect(key, matches(r'^[A-Za-z0-9_-]{16,128}$'));
    expect(newSmartDeviceKey(), isNot(key));
  });

  test('picking a parent forgets what was picked under it', () {
    final SmartPageValues values = SmartPageValues(
      names: const <String, String>{'a': 'Tabs', 'b': 'Items'},
      collections: const <String, List<String>>{
        'a': <String>['Category'],
      },
      clears: const <String, List<String>>{
        'part:tabs': <String>['part:items', 'value:itemId'],
      },
    );
    values
      ..publish('a', 'drinks')
      ..publish('b', 'tea')
      ..setProperty('Items', 'itemId', 't1')
      ..takeChanged()
      ..publish('a', 'food');
    expect(values['Tabs'], 'food');
    expect(values['Category'], 'food');
    expect(values['Items'], isNull);
    expect(values.toJson()['itemId'], isNull);
    expect(values.takeCleared(), <String>['items']);
    expect(values.takeChanged(),
        unorderedEquals(<String>['Tabs', 'Category', 'Items', 'itemId']));
  });

  late _Server server;
  late Map<String, SmartBindingController> bindings;
  late GlobalKey<NavigatorState> navigator;
  late List<SmartScreenRequest> screens;
  final List<SmartPageSession> made = <SmartPageSession>[];

  SmartBindingController bindingFor(String id) =>
      bindings.putIfAbsent(id, SmartBindingController.new);

  SmartPageSession session({String recordId = ''}) {
    final SmartPageSession page = SmartPageSession(
      page: 'home',
      server: server,
      bindingFor: bindingFor,
      context: () => navigator.currentContext,
      host: () => navigator.currentContext,
      onSetting: (_, __) {},
      onScreen: (_, SmartScreenRequest request) async {
        screens.add(request);
        return true;
      },
      names: const <String, String>{'cash': 'CashBox', 'pages': 'Pages'},
      recordId: recordId,
    );
    made.add(page);
    return page;
  }

  setUp(() {
    server = _Server();
    bindings = <String, SmartBindingController>{};
    navigator = GlobalKey<NavigatorState>();
    screens = <SmartScreenRequest>[];
  });
  tearDown(() {
    for (final SmartPageSession page in made) {
      page.close();
    }
    made.clear();
  });

  Future<void> show(WidgetTester tester) => tester.pumpWidget(MaterialApp(
      navigatorKey: navigator, home: const Scaffold(body: Text('till'))));

  Object? part(_Call call, String name) =>
      (call.values['ThisPage'] as Map<Object?, Object?>)[name];

  testWidgets('typing shows at once and only its readers are asked again',
      (WidgetTester tester) async {
    await show(tester);
    session().start(ids: <String>['cash']);
    await tester.pump();
    unawaited(bindingFor('cash').value.onChange!('5'));
    expect(bindingFor('cash').value.value, '5');
    await tester.pump(const Duration(milliseconds: 1));
    expect(server.asked, <List<String>>[
      <String>[],
      <String>['CashBox'],
    ]);
  });

  testWidgets('keys go into a numpad an action had made blank',
      (WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      navigatorKey: navigator,
      home: Scaffold(
        body: SizedBox(
          width: 320,
          height: 420,
          child: SmartNumpad(
              binding: bindingFor('cash'), numpadInputMode: 'pin'),
        ),
      ),
    ));
    final SmartPageSession page = session()..start(ids: <String>['cash']);
    await tester.pump();
    String shown() => tester
        .widget<EditableText>(find.byType(EditableText))
        .controller
        .text;
    for (int round = 0; round < 2; round++) {
      page.setValue('CashBox', '');
      await tester.pump();
      expect(shown(), '');
      for (final String key in <String>['4', '7', '7', '4']) {
        await tester.tap(find.text(key));
        await tester.pump(const Duration(milliseconds: 1));
      }
      expect(shown(), '4774');
      expect(page.values['CashBox'], '4774');
    }
  });

  testWidgets('a picked tab is known by its caption, with or without an action',
      (WidgetTester tester) async {
    final SmartPageSession page = session();
    await tester.pumpWidget(MaterialApp(
      navigatorKey: navigator,
      home: Scaffold(
        body: SizedBox(
          width: 600,
          height: 60,
          child: SmartTabs(
            binding: bindingFor('cash'),
            tabCount: 2,
            tabs: const <Object?>[
              <String, Object?>{'id': 'next7', 'label': 'Next 7 days'},
              <String, Object?>{'id': 'giftcards', 'label': 'Gift cards'},
            ],
          ),
        ),
      ),
    ));
    page.start(ids: <String>['cash']);
    await tester.pump();
    await tester.tap(find.text('Gift cards'));
    await tester.pump(const Duration(milliseconds: 300));
    final Map<Object?, Object?> held = (page.values.toJson()['ThisPage']!
        as Map<String, Object?>)['CashBox']! as Map<Object?, Object?>;
    expect(held['Text'], 'Gift cards');
    expect((held['Selected']! as Map<Object?, Object?>)['Id'], 'giftcards');
    expect(bindingFor('cash').value.value, 'giftcards');
  });

  testWidgets('typing replaces a text the page worked out',
      (WidgetTester tester) async {
    await show(tester);
    server.data = <String, Object?>{'home/cash/@text': 'Tea'};
    session().start(ids: <String>['cash']);
    await tester.pump();
    expect(bindingFor('cash').value.displayText, 'Tea');
    unawaited(bindingFor('cash').value.onChange!('Coffee'));
    await tester.pump(const Duration(milliseconds: 1));
    expect(smartBindingText(bindingFor('cash').value), 'Coffee');
  });

  testWidgets('an action gets what the page holds and what was tapped',
      (WidgetTester tester) async {
    await show(tester);
    final SmartPageSession page = session(recordId: 'cart-1');
    page.start(ids: <String>['cash']);
    unawaited(bindingFor('cash').value.onChange!('5'));
    await page.run('pay', 'home/pay/actionFlows', 'click',
        <String, Object?>{'record': <String, Object?>{'Id': 'r1'}});
    final _Call call = server.actions.single;
    expect((part(call, 'CashBox')! as Map<Object?, Object?>)['Value'], '5');
    expect(part(call, 'Input'), <String, Object?>{'recordId': 'cart-1'});
    expect((call.values['event']! as Map<Object?, Object?>)['recordId'], 'r1');
    expect(call.changed, <String>['CashBox']);
    await tester.pump(const Duration(milliseconds: 1));
  });

  testWidgets('values an action sets show and are read by the next one',
      (WidgetTester tester) async {
    await show(tester);
    server.answer = (_) async => _effects(<Map<String, Object?>>[
          <String, Object?>{
            'Kind': 'set-value',
            'Component': 'cashbox',
            'Value': 7,
          },
          <String, Object?>{
            'Kind': 'set-property',
            'Component': 'CashBox',
            'Property': 'Visible',
            'Value': false,
          },
        ]);
    final SmartPageSession page = session()..start(ids: <String>['cash']);
    await page.run('pay', 'k', 'click', null);
    expect(bindingFor('cash').value.value, 7);
    expect(bindingFor('cash').value.visible, isFalse);
    // The page's own rule does not undo what the action set.
    server.data = <String, Object?>{'home/cash/visibleFormula': true};
    await page.load();
    expect(bindingFor('cash').value.visible, isFalse);
    await page.run('pay', 'k', 'click', null);
    expect(
        (part(server.actions.last, 'cashbox')! as Map<Object?, Object?>)['Value'],
        7);
  });

  testWidgets('Yes and No run their own part of the action',
      (WidgetTester tester) async {
    await show(tester);
    server.answer = (String event) async => event == 'click'
        ? _effects(<Map<String, Object?>>[
            <String, Object?>{
              'Kind': 'confirm-screen',
              'Message': 'Clear the cart?',
              'Style': 'danger',
              'Yes': 'click__box1__yes',
              'No': 'click__box1__no',
            },
          ])
        : <String, Object?>{};
    final SmartPageSession page = session()..start();
    await page.run('clear', 'k', 'click', null);
    await tester.pump();
    expect(find.text('Clear the cart?'), findsOneWidget);
    await tester.tap(find.text('Yes'));
    await tester.pump();
    expect(find.text('Clear the cart?'), findsNothing);
    expect(server.actions.last.event, 'click__box1__yes');

    await page.run('clear', 'k', 'click', null);
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(server.actions.last.event, 'click__box1__no');
  });

  testWidgets('a refusal is shown in words', (WidgetTester tester) async {
    await show(tester);
    server.answer = (_) async => throw const SmartPageError('Cart is empty');
    final SmartPageSession page = session()..start();
    await page.run('pay', 'k', 'click', null);
    await tester.pump();
    expect(find.text('Cart is empty'), findsOneWidget);
    await tester.tap(find.text('OK'));
    await tester.pump();
    expect(find.text('Cart is empty'), findsNothing);
  });

  testWidgets('OK is tinted after a key, not after a press',
      (WidgetTester tester) async {
    await show(tester);
    server.answer = (_) async => throw const SmartPageError('Cart is empty');
    final SmartPageSession page = session()..start();
    Color? behindOk() => tester
        .widget<Container>(find
            .ancestor(of: find.text('OK'), matching: find.byType(Container))
            .first)
        .color;
    await tester.sendKeyEvent(LogicalKeyboardKey.shiftLeft);
    await page.run('pay', 'k', 'click', null);
    await tester.pump();
    expect(behindOk(), const Color(0x14007AFF));
    await tester.tap(find.text('OK'));
    await tester.pump();
    await page.run('pay', 'k', 'click', null);
    await tester.pump();
    expect(behindOk(), const Color(0x00000000));
    await tester.tap(find.text('OK'));
    await tester.pump();
  });

  testWidgets('a page starts, repeats and runs its own Subs',
      (WidgetTester tester) async {
    await show(tester);
    const SmartPageSchedule schedule = SmartPageSchedule(
      opens: <SmartPageAction>[
        SmartPageAction('code', 'once', 'start'),
        SmartPageAction('code', 'each', 'pageLoad'),
      ],
      subs: <SmartPageAction>[SmartPageAction('code', 'sub', 'sub_CardTake')],
      live: <String>['orders'],
    );
    final SmartPageSession page = session()..start(schedule: schedule);
    await tester.pump();
    await tester.pump(const Duration(seconds: 5));
    expect(server.asked.last, <String>['live', 'orders']);
    expect(page.runSub('cardtake'), isTrue);
    await tester.pump();
    expect(server.actions.map((_Call call) => call.event),
        <String>['start', 'pageLoad', 'sub_CardTake']);
    page.close();
    final SmartPageSession again = session()..start(schedule: schedule);
    await tester.pump();
    again.close();
    // start runs once in a sitting, pageLoad each time.
    expect(server.actions.last.event, 'pageLoad');
    expect(server.actions.length, 4);
  });

  testWidgets('two taps on one part run in order', (WidgetTester tester) async {
    await show(tester);
    final Completer<Map<String, Object?>> first =
        Completer<Map<String, Object?>>();
    server.answer = (_) => server.actions.length == 1
        ? first.future
        : Future<Map<String, Object?>>.value(<String, Object?>{});
    final SmartPageSession page = session()..start();
    unawaited(page.run('add', 'k', 'click', 1));
    final Future<void> second = page.run('add', 'k', 'click', 2);
    await tester.pump();
    expect(server.actions.length, 1);
    first.complete(<String, Object?>{});
    await second;
    expect(server.actions.length, 2);
    await tester.pump(const Duration(milliseconds: 1));
  });

  testWidgets('SCREEN opens a page, or switches a tab that is open',
      (WidgetTester tester) async {
    await show(tester);
    final List<Map<String, Object?>> effects = <Map<String, Object?>>[
      <String, Object?>{
        'Kind': 'screen',
        'Page': 'Cart',
        'Mode': 'popup',
        'RecordID': 'c1',
      },
    ];
    server.answer = (_) async => _effects(effects);
    final SmartPageSession page = session()
      ..start(tabs: const <String, List<String>>{
        'pages': <String>['one', 'two', 'three'],
      });
    await page.run('open', 'k', 'click', null);
    expect(screens.single.page, 'Cart');
    expect(screens.single.recordId, 'c1');
    expect(screens.single.popup, SmartScreenMode.popup);

    effects
      ..clear()
      ..add(<String, Object?>{
        'Kind': 'screen',
        'Page': 'Home',
        'Mode': '',
        'Component': 'Pages',
        'Tab': '2',
      });
    await page.run('open', 'k', 'click', null);
    expect(bindingFor('pages').value.value, 'three');
    expect(screens.length, 1);
    await tester.pump(const Duration(milliseconds: 1));
  });

  testWidgets('a pop-up keeps the page shape and closes', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1200, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await show(tester);
    late BuildContext inside;
    Future<void> open(SmartScreenMode mode) => openSmartScreen(
          navigator.currentContext!,
          canvasWidth: 600,
          canvasHeight: 400,
          mode: mode,
          page: (BuildContext context) {
            inside = context;
            return const SizedBox.expand(key: Key('popup'));
          },
        );
    bool closed = false;
    unawaited(open(SmartScreenMode.popup).then((_) => closed = true));
    await tester.pump();
    expect(tester.getSize(find.byKey(const Key('popup'))), const Size(600, 400));
    expect(closeSmartScreen(inside), isTrue);
    await tester.pumpAndSettle();
    expect(closed, isTrue);
    expect(find.byKey(const Key('popup')), findsNothing);

    // forced: only the page itself closes it.
    unawaited(open(SmartScreenMode.forced));
    await tester.pump();
    await navigator.currentState!.maybePop();
    await tester.pump();
    expect(find.byKey(const Key('popup')), findsOneWidget);
    expect(closeSmartScreen(navigator.currentContext!), isFalse);
    closeSmartScreen(inside);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('popup')), findsNothing);
  });
}
