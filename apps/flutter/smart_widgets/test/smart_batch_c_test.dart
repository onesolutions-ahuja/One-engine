// Golden + behaviour tests for batch C: smart_navigation, smart_tabs,
// smart_dock, smart_paired_screens, smart_spacemap. Sizes are the
// component.json default footprints where practical.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'golden_helper.dart';

Widget harness(Widget child,
    {required double width,
    required double height,
    Color background = Colors.white}) {
  return MaterialApp(
    debugShowCheckedModeBanner: false,
    home: Scaffold(
      backgroundColor: background,
      body: Center(
        child: RepaintBoundary(
          key: const ValueKey<String>('golden'),
          child: ColoredBox(
            color: background,
            child: SizedBox(width: width, height: height, child: child),
          ),
        ),
      ),
    ),
  );
}

Future<void> golden(WidgetTester tester, String name) async {
  await tester.pump();
  await expectGolden(
      find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');
}

const String _png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

void main() {
  group('smart_navigation', () {
    testWidgets('default items', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNavigation(
          binding: SmartBindingController(const SmartBinding(options: [
            SmartOption(value: 'home', label: 'Home'),
            SmartOption(value: 'products', label: 'Products'),
            SmartOption(value: 'settings', label: 'Settings'),
          ])),
        ),
        width: 520,
        height: 54,
      ));
      await golden(tester, 'smart_navigation_default');
    });

    testWidgets('vertical rows with image', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNavigation(
          navigationDirection: 'vertical',
          imageBackgroundColor: '#ff3b30',
          binding: SmartBindingController(const SmartBinding(rows: [
            {'Id': '1', 'Name': 'Counter', 'imageSrc': _png},
            {'Id': '2', 'Name': 'Kitchen'},
            {'Id': '3', 'Name': 'Reports'},
          ])),
        ),
        width: 260,
        height: 180,
      ));
      expect(find.byType(Image), findsOneWidget);
      await golden(tester, 'smart_navigation_vertical');
    });

    testWidgets('wrap text at tab width', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNavigation(
          wrapText: true,
          tabWidth: 110,
          binding: SmartBindingController(const SmartBinding(options: [
            SmartOption(value: 'a', label: 'Customer display settings'),
            SmartOption(value: 'b', label: 'Kitchen orders'),
          ])),
        ),
        width: 340,
        height: 90,
      ));
      await golden(tester, 'smart_navigation_wrap');
    });

    testWidgets('tap fires onTap and change with the item',
        (WidgetTester tester) async {
      final List<Object?> tapped = [];
      final List<Object?> changed = [];
      await tester.pumpWidget(harness(
        SmartNavigation(
          onChange: changed.add,
          binding: SmartBindingController(SmartBinding(
            options: const [
              SmartOption(value: 'home', label: 'Home'),
              SmartOption(value: 'orders', label: 'Orders'),
            ],
            onTap: (Object? value) async => tapped.add(value),
          )),
        ),
        width: 360,
        height: 54,
      ));
      await tester.tap(find.text('Orders'));
      await tester.pump();
      expect(tapped, [
        {'value': 'orders', 'label': 'Orders'}
      ]);
      expect(changed, tapped);
    });

    testWidgets('empty with no items, disabled blocks taps',
        (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartNavigation(), width: 360, height: 54));
      expect(find.byType(Text), findsNothing);

      int taps = 0;
      await tester.pumpWidget(harness(
        SmartNavigation(
          onChange: (_) => taps++,
          binding: SmartBindingController(const SmartBinding(
            disabled: true,
            options: [SmartOption(value: 'home', label: 'Home')],
          )),
        ),
        width: 360,
        height: 54,
      ));
      await tester.tap(find.text('Home'));
      await tester.pump();
      expect(taps, 0);
    });
  });

  group('smart_tabs', () {
    testWidgets('default segmented', (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(const SmartTabs(label: 'All'), width: 340, height: 120));
      await golden(tester, 'smart_tabs_default');
    });

    testWidgets('vertical', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTabs(tabOrientation: 'vertical', tabIndex: 1),
        width: 260,
        height: 200,
      ));
      await golden(tester, 'smart_tabs_vertical');
    });

    testWidgets('set background and colours, second selected',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTabs(
          backgroundColor: '#eef4ff',
          tabColor: '#ffffff',
          selectedTabColor: '#16a34a',
          tabIndex: 1,
          tabs: ['Breakfast', 'Lunch', 'Dinner'],
        ),
        width: 420,
        height: 80,
      ));
      await golden(tester, 'smart_tabs_styled');
    });

    testWidgets('many tabs show overflow arrow', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTabs(tabCount: 8),
        width: 340,
        height: 64,
      ));
      await tester.pump();
      expect(find.bySemanticsLabel('More tabs right'), findsOneWidget);
      await golden(tester, 'smart_tabs_overflow');
    });

    testWidgets('data rows, bound value selects', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTabs(
          objectApiName: 'Category',
          textSource: 'Name',
          binding: SmartBindingController(const SmartBinding(
            value: '2',
            rows: [
              {'Id': '1', 'Name': 'Drinks'},
              {'Id': '2', 'Name': 'Food'},
              {'Id': '3', 'Name': 'Desserts'},
            ],
          )),
        ),
        width: 420,
        height: 80,
      ));
      await golden(tester, 'smart_tabs_rows');
    });

    testWidgets('data rows uncapped when tabCount unset, capped when set',
        (WidgetTester tester) async {
      final List<Map<String, Object?>> rows = [
        for (int i = 1; i <= 6; i++) {'Id': '$i', 'Name': 'Cat $i'},
      ];
      await tester.pumpWidget(harness(
        SmartTabs(
          objectApiName: 'Category',
          textSource: 'Name',
          binding: SmartBindingController(SmartBinding(rows: rows)),
        ),
        width: 900,
        height: 80,
      ));
      for (int i = 1; i <= 6; i++) {
        expect(find.text('Cat $i'), findsOneWidget);
      }
      await tester.pumpWidget(harness(
        SmartTabs(
          tabCount: 2,
          objectApiName: 'Category',
          textSource: 'Name',
          binding: SmartBindingController(SmartBinding(rows: rows)),
        ),
        width: 900,
        height: 80,
      ));
      expect(find.text('Cat 2'), findsOneWidget);
      expect(find.text('Cat 3'), findsNothing);
    });

    testWidgets('empty data source', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTabs(
          objectApiName: 'Category',
          textSource: 'Name',
          binding: SmartBindingController(const SmartBinding(rows: [])),
        ),
        width: 340,
        height: 80,
      ));
      expect(find.text('No matching records'), findsOneWidget);
      await golden(tester, 'smart_tabs_empty');
    });

    testWidgets('tap fires change payload and binding value',
        (WidgetTester tester) async {
      final List<Object?> changed = [];
      final List<Object?> bound = [];
      await tester.pumpWidget(harness(
        SmartTabs(
          tabs: const ['One', 'Two', 'Three'],
          onChange: changed.add,
          binding: SmartBindingController(SmartBinding(
            onChange: (Object? value) async => bound.add(value),
          )),
        ),
        width: 420,
        height: 80,
      ));
      await tester.tap(find.text('Two'));
      await tester.pump();
      expect(bound, ['static-tab-1']);
      expect(changed, [
        {
          'index': 1,
          'value': 'static-tab-1',
          'record': {'Id': 'static-tab-1', 'Name': 'Two'},
        }
      ]);
    });

    testWidgets('defaultValue names the selected caption',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTabs(
          tabs: ['Manager', 'Cashier', 'Kitchen'],
          defaultValue: 'Cashier',
        ),
        width: 420,
        height: 80,
      ));
      await golden(tester, 'smart_tabs_default_value');
    });
  });

  group('smart_dock', () {
    const SmartDock dock = SmartDock(
      dockItem1Icon: 'house',
      dockItem1Label: 'Home',
      dockItem2Icon: 'search',
      dockItem2Label: 'Search',
      dockItem3Icon: 'receipt',
      dockItem3Label: 'Orders',
      dockItem4Icon: 'settings',
      dockItem4Label: 'Settings',
    );

    testWidgets('default glass, labels hidden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(dock,
          width: 360, height: 72, background: const Color(0xFFDBEAFE)));
      await golden(tester, 'smart_dock_default');
    });

    testWidgets('labels, badge, indicator, active second',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartDock(
          dockShowLabels: true,
          dockShowIndicator: true,
          dockActiveItem: '2',
          dockItem1Icon: 'house',
          dockItem1Label: 'Home',
          dockItem2Icon: 'bell',
          dockItem2Label: 'Alerts',
          dockItem2Badge: '3',
          dockItem3Icon: 'receipt',
          dockItem3Label: 'Orders',
          dockItem3Badge: '120',
          dockItem4Label: 'More',
        ),
        width: 420,
        height: 84,
        background: const Color(0xFFDBEAFE),
      ));
      await golden(tester, 'smart_dock_labels');
    });

    testWidgets('vertical', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartDock(
          navigationDirection: 'vertical',
          dockShowLabels: true,
          dockItemCount: 3,
          dockItem1Icon: 'house',
          dockItem1Label: 'Home',
          dockItem2Icon: 'search',
          dockItem2Label: 'Search',
          dockItem3Icon: 'settings',
          dockItem3Label: 'Settings',
        ),
        width: 96,
        height: 320,
        background: const Color(0xFFDBEAFE),
      ));
      await golden(tester, 'smart_dock_vertical');
    });

    testWidgets('explicit dark background and tile fills',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartDock(
          backgroundColor: '#1c1c1e',
          numpadKeyFill: '#2c2c2e',
          numpadFocusedFill: '#0a84ff',
          numpadFocusedTextColor: '#ffffff',
          numpadKeyTextColor: '#f2f2f7',
          dockShowLabels: true,
          dockItem1Icon: 'house',
          dockItem1Label: 'Home',
          dockItem2Icon: 'search',
          dockItem2Label: 'Search',
          dockItem3Icon: 'receipt',
          dockItem3Label: 'Orders',
          dockItem4Icon: 'settings',
          dockItem4Label: 'Settings',
        ),
        width: 360,
        height: 84,
      ));
      await golden(tester, 'smart_dock_dark');
    });

    testWidgets('tap fires item, click and binding; hidden item skipped',
        (WidgetTester tester) async {
      final List<Object?> events = [];
      await tester.pumpWidget(harness(
        SmartDock(
          dockShowLabels: true,
          dockItem1Icon: 'house',
          dockItem1Label: 'Home',
          dockItem2Icon: 'search',
          dockItem2Label: 'Search',
          dockItem2Visible: 'false',
          dockItem3Icon: 'receipt',
          dockItem3Label: 'Orders',
          dockItem4Icon: 'settings',
          dockItem4Label: 'Settings',
          onDockItem3: (Object? v) => events.add(['item3', v]),
          onClick: (Object? v) => events.add(['click', v]),
          binding: SmartBindingController(SmartBinding(
            onTap: (Object? v) async => events.add(['bound', v]),
          )),
        ),
        width: 420,
        height: 84,
      ));
      expect(find.text('Search'), findsNothing);
      await tester.tap(find.text('Orders'));
      await tester.pump();
      expect(events, [
        [
          'bound',
          {'item': 3, 'label': 'Orders'}
        ],
        [
          'item3',
          {'item': 3, 'label': 'Orders'}
        ],
        [
          'click',
          {'item': 3, 'label': 'Orders'}
        ],
      ]);
    });
  });

  group('smart_paired_screens', () {
    testWidgets('default empty', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartPairedScreens(textSource: '="smart_till_customer_display"'),
        width: 420,
        height: 260,
      ));
      expect(find.text('No other screens yet.'), findsOneWidget);
      await golden(tester, 'smart_paired_screens_default');
    });

    testWidgets('paired screens list', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartPairedScreens(
          label: 'Customer displays',
          textSource: 'smart_till_customer_display',
          binding: SmartBindingController(const SmartBinding(
            record: {'host': 'till.example.co.uk', 'autoOpen': true},
            rows: [
              {'id': 'a', 'name': 'Counter', 'online': true},
              {
                'id': 'b',
                'name': 'Kitchen',
                'online': false,
                'lastSeenAt': null
              },
            ],
          )),
        ),
        width: 420,
        height: 260,
      ));
      expect(find.text('Online'), findsOneWidget);
      expect(find.text('Not opened yet'), findsOneWidget);
      await golden(tester, 'smart_paired_screens_list');
    });

    testWidgets('add form', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartPairedScreens(
          textSource: 'smart_till_customer_display',
          binding: SmartBindingController(const SmartBinding(
            record: {'host': 'till.example.co.uk'},
            rows: [
              {'id': 'a', 'name': 'Counter', 'online': true},
            ],
          )),
        ),
        width: 420,
        height: 340,
      ));
      await tester.tap(find.text('+ Add display'));
      await tester.pump();
      await golden(tester, 'smart_paired_screens_add');
    });

    testWidgets('pair validates then asks host', (WidgetTester tester) async {
      final List<Object?> actions = [];
      final SmartBindingController controller = SmartBindingController(
        SmartBinding(
          record: const {'host': 'till.example.co.uk'},
          rows: const [],
          onTap: (Object? value) async => actions.add(value),
        ),
      );
      await tester.pumpWidget(harness(
        SmartPairedScreens(
          textSource: 'smart_till_customer_display',
          binding: controller,
        ),
        width: 420,
        height: 340,
      ));
      await tester.tap(find.text('+ Add display'));
      await tester.pump();
      await tester.tap(find.text('Pair'));
      await tester.pump();
      expect(
          find.text('Type the 4 digits shown on the screen'), findsOneWidget);
      await tester.enterText(find.byType(EditableText).first, '1234');
      await tester.enterText(find.byType(EditableText).last, 'Counter');
      await tester.tap(find.text('Pair'));
      await tester.pump();
      expect(actions, [
        {
          'action': 'add',
          'code': '1234',
          'name': 'Counter',
          'page': 'smart_till_customer_display',
        }
      ]);
      expect(
          find.text('Paired. The screen opens in a moment.'), findsOneWidget);
    });

    testWidgets('rename, unpair and auto-open ask host',
        (WidgetTester tester) async {
      final List<Object?> actions = [];
      final List<Object?> changes = [];
      await tester.pumpWidget(harness(
        SmartPairedScreens(
          textSource: 'display_page',
          binding: SmartBindingController(SmartBinding(
            rows: const [
              {'id': 'a', 'name': 'Counter', 'online': true},
            ],
            onTap: (Object? value) async => actions.add(value),
            onChange: (Object? value) async => changes.add(value),
          )),
        ),
        width: 420,
        height: 260,
      ));
      await tester.tap(find.text("Open on this computer's second screen"));
      await tester.pump();
      await tester.tap(find.text('Rename'));
      await tester.pump();
      await tester.enterText(find.byType(EditableText).first, 'Front counter');
      await tester.tap(find.text('Save'));
      await tester.pump();
      await tester.tap(find.text('Unpair'));
      await tester.pump();
      expect(changes, [true]);
      expect(actions, [
        {'action': 'autoOpen:set', 'page': 'display_page', 'on': true},
        {'action': 'rename', 'id': 'a', 'name': 'Front counter'},
        {'action': 'revoke', 'id': 'a'},
      ]);
      expect(find.text('Counter unpaired.'), findsOneWidget);
    });
  });

  group('smart_spacemap', () {
    SmartSpacemap map(
        {String mode = 'none', bool zoom = false, SmartBinding? binding}) {
      return SmartSpacemap(
        mapMode: mode,
        mapBackground: 'Grid',
        gridSize: 20,
        zoomToFit: zoom,
        xField: 'X',
        yField: 'Y',
        widthField: 'W',
        heightField: 'H',
        rotationField: 'Rotation',
        labelField: 'Name',
        subLabelField: 'Sub',
        shapeField: 'Shape',
        binding: SmartBindingController(binding ??
            const SmartBinding(rows: [
              {
                'Id': 't1',
                'Name': 'Table 1',
                'Sub': '4 seats',
                'X': 20,
                'Y': 20,
                'W': 110,
                'H': 80,
                'Shape': 'Rectangle',
                'colour': '#e8f5e9',
                'badge': '2',
              },
              {
                'Id': 't2',
                'Name': 'Table 2',
                'Sub': '2 seats',
                'X': 170,
                'Y': 30,
                'W': 90,
                'H': 90,
                'Shape': 'Round',
                'colour': '#fff3e0',
                'pulse': 'true',
              },
              {
                'Id': 't3',
                'Name': 'Bench',
                'Sub': 'Window',
                'X': 40,
                'Y': 150,
                'W': 220,
                'H': 56,
                'Shape': 'Bench',
              },
              {
                'Id': 't4',
                'Name': 'Bar',
                'Sub': '',
                'X': 320,
                'Y': 140,
                'W': 150,
                'H': 70,
                'Shape': 'Rectangle',
                'Rotation': -8,
                'border': '#007aff',
              },
            ])),
      );
    }

    testWidgets('default grid tiles', (WidgetTester tester) async {
      await tester.pumpWidget(harness(map(), width: 600, height: 350));
      await golden(tester, 'smart_spacemap_default');
    });

    testWidgets('zoom to fit with selection', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        map(
          zoom: true,
          binding: const SmartBinding(value: 't2', rows: [
            {
              'Id': 't1',
              'Name': 'Table 1',
              'Sub': '4 seats',
              'X': 20,
              'Y': 20,
              'W': 110,
              'H': 80,
              'Shape': 'Rectangle',
            },
            {
              'Id': 't2',
              'Name': 'Table 2',
              'Sub': '2 seats',
              'X': 170,
              'Y': 30,
              'W': 90,
              'H': 90,
              'Shape': 'Round',
            },
            {
              'Id': 't3',
              'Name': 'Bench',
              'Sub': 'Window',
              'X': 40,
              'Y': 150,
              'W': 220,
              'H': 56,
              'Shape': 'Bench',
            },
            {
              'Id': 't4',
              'Name': 'Bar',
              'Sub': '',
              'X': 320,
              'Y': 140,
              'W': 150,
              'H': 70,
              'Shape': 'Rectangle',
            },
          ]),
        ),
        width: 400,
        height: 240,
      ));
      await golden(tester, 'smart_spacemap_zoom');
    });

    testWidgets('edit mode header and handles', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(map(mode: 'Edit'), width: 600, height: 350));
      expect(find.text('Add item'), findsOneWidget);
      expect(find.text('Delete item'), findsOneWidget);
      await golden(tester, 'smart_spacemap_edit');
    });

    testWidgets('empty grid', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        map(binding: const SmartBinding(rows: [])),
        width: 400,
        height: 240,
      ));
      expect(find.byType(Text), findsNothing);
      await golden(tester, 'smart_spacemap_empty');
    });

    testWidgets('tap and long press fire with record',
        (WidgetTester tester) async {
      final List<Object?> clicks = [];
      final List<Object?> holds = [];
      await tester.pumpWidget(harness(
        SmartSpacemap(
          labelField: 'Name',
          xField: 'X',
          yField: 'Y',
          widthField: 'W',
          heightField: 'H',
          onClick: clicks.add,
          onLongPress: holds.add,
          binding: SmartBindingController(const SmartBinding(rows: [
            {
              'Id': 't1',
              'Name': 'Table 1',
              'X': 20,
              'Y': 20,
              'W': 110,
              'H': 80
            },
          ])),
        ),
        width: 400,
        height: 240,
      ));
      await tester.tap(find.text('Table 1'));
      await tester.pump();
      expect(clicks.length, 1);
      expect((clicks.single as Map)['recordId'], 't1');

      final TestGesture gesture =
          await tester.startGesture(tester.getCenter(find.text('Table 1')));
      await tester.pump(const Duration(milliseconds: 600));
      await gesture.up();
      await tester.pump();
      expect(holds.length, 1);
      expect(clicks.length, 1);
    });

    testWidgets('edit drag snaps and fires change',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      final List<Object?> actions = [];
      await tester.pumpWidget(harness(
        SmartSpacemap(
          mapMode: 'Edit',
          gridSize: 20,
          labelField: 'Name',
          xField: 'X',
          yField: 'Y',
          widthField: 'W',
          heightField: 'H',
          onChange: changes.add,
          binding: SmartBindingController(SmartBinding(
            rows: const [
              {
                'Id': 't1',
                'Name': 'Table 1',
                'X': 20,
                'Y': 20,
                'W': 110,
                'H': 80
              },
            ],
            onTap: (Object? value) async => actions.add(value),
            onChange: (Object? value) async {},
          )),
        ),
        width: 400,
        height: 300,
      ));
      await tester.drag(find.text('Table 1'), const Offset(43, 21));
      await tester.pump();
      expect(changes.length, 1);
      final Map<dynamic, dynamic> updated =
          changes.single as Map<dynamic, dynamic>;
      expect(updated['X'], 60.0);
      expect(updated['Y'], 40.0);
      expect(actions, [
        {
          'action': 'update',
          'recordId': 't1',
          'values': {'X': 60.0, 'Y': 40.0},
        }
      ]);
    });
  });
}
