// Batch D: smart_table, smart_card_grid, smart_profile_grid,
// smart_ticket_board, smart_line_items. Goldens: default + with-rows +
// empty per component, plus interaction/binding tests. Row maps are web
// records (keys are the record fields); saved sources are the field
// references a Page Builder author would save.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'golden_helper.dart';

Widget harness(Widget child, {required double width, required double height}) {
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

SmartBindingController rowsBinding(List<Map<String, Object?>?> rows) =>
    SmartBindingController(SmartBinding(rows: rows));

Future<void> golden(WidgetTester tester, String name) async {
  await expectGolden(
      find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');
}

const List<Map<String, Object?>> productRows = [
  {
    'Id': 'p1',
    'Name': 'Cheeseburger',
    'Price': 8.5,
    'Quantity': 12,
    'Status': 'In stock',
    'Description': 'Beef, cheese, house sauce',
    'PriceText': '£8.50',
    'Badge': 'Popular',
  },
  {
    'Id': 'p2',
    'Name': 'Chicken Burger',
    'Price': 7.25,
    'Quantity': 3,
    'Status': 'Low',
    'Description': 'Grilled chicken, garlic mayo',
    'PriceText': '£7.25',
    'Badge': '',
  },
  {
    'Id': 'p3',
    'Name': 'Large Fries',
    'Price': 3.5,
    'Quantity': 40,
    'Status': 'In stock',
    'Description': 'Sea salt, skin on',
    'PriceText': '£3.50',
    'Badge': '',
  },
  {
    'Id': 'p4',
    'Name': 'Onion Rings',
    'Price': 4.0,
    'Quantity': 0,
    'Status': 'Out of stock',
    'Description': 'Beer battered',
    'PriceText': '£4.00',
    'Badge': 'New',
  },
  {
    'Id': 'p5',
    'Name': 'Milkshake',
    'Price': 5.25,
    'Quantity': 18,
    'Status': 'In stock',
    'Description': 'Vanilla, chocolate or strawberry',
    'PriceText': '£5.25',
    'Badge': '',
  },
  {
    'Id': 'p6',
    'Name': 'Garden Salad',
    'Price': 6.0,
    'Quantity': 9,
    'Status': 'In stock',
    'Description': 'Leaves, tomato, cucumber',
    'PriceText': '£6.00',
    'Badge': '',
  },
];

void main() {
  setUp(() {
    final TestWidgetsFlutterBinding binding =
        TestWidgetsFlutterBinding.ensureInitialized();
    binding.platformDispatcher.views.first.physicalSize =
        const Size(1600, 1100);
    binding.platformDispatcher.views.first.devicePixelRatio = 1;
  });
  group('smart_table', () {
    testWidgets('default golden', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartTable(), width: 640, height: 360));
      await golden(tester, 'smart_table_default');
    });

    testWidgets('with rows golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTable(
          binding: rowsBinding(productRows),
          tableColumns: 'Name, Price, Quantity, Status',
          customButton1Label: 'Delete',
          customButton2Label: 'View',
          onCustomButton1: (_) {},
          onCustomButton2: (_) {},
          onRowSelect: (_) {},
        ),
        width: 640,
        height: 360,
      ));
      await golden(tester, 'smart_table_rows');
    });

    testWidgets('empty golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTable(
          binding: rowsBinding(const []),
          tableColumns: 'Name, Price, Quantity, Status',
          emptyText: 'No products',
          emptySubtitle: 'Add a product to get started.',
        ),
        width: 640,
        height: 360,
      ));
      await golden(tester, 'smart_table_empty');
    });

    testWidgets('row select, sort, row button, binding update',
        (WidgetTester tester) async {
      Object? selected;
      Object? deleted;
      final SmartBindingController controller = rowsBinding(productRows);
      await tester.pumpWidget(harness(
        SmartTable(
          binding: controller,
          tableColumns: 'Name, Price, Quantity, Status',
          customButton1Label: 'Delete',
          onCustomButton1: (Object? value) => deleted = value,
          onRowSelect: (Object? value) => selected = value,
        ),
        // Columns are as wide as their text, and the test font is very wide.
        width: 1200,
        height: 360,
      ));
      await tester.tap(find.text('Chicken Burger'));
      await tester.pump();
      expect((selected! as Map)['recordId'], 'p2');

      await tester.tap(find.text('Delete').first);
      await tester.pump();
      expect((deleted! as Map)['recordId'], 'p1');

      // Header tap sorts ascending by price: Large Fries first.
      await tester.tap(find.text('PRICE'));
      await tester.pump();
      expect(
        tester.getTopLeft(find.text('Large Fries')).dy,
        lessThan(tester.getTopLeft(find.text('Cheeseburger')).dy),
      );
      // Second tap reverses.
      await tester.tap(find.text('PRICE'));
      await tester.pump();
      expect(
        tester.getTopLeft(find.text('Cheeseburger')).dy,
        lessThan(tester.getTopLeft(find.text('Large Fries')).dy),
      );

      controller.update((SmartBinding current) => current.copyWith(rows: [
            {
              'Id': 'p9',
              'Name': 'Soup',
              'Price': 4.5,
              'Quantity': 2,
              'Status': 'Low'
            },
          ]));
      await tester.pump();
      expect(find.text('Soup'), findsOneWidget);
      expect(find.text('1 record'), findsOneWidget);
    });

    testWidgets('show-only filter and lazy rows', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTable(
          binding: rowsBinding([
            for (int i = 0; i < 200; i++)
              {
                'Id': 'r$i',
                'Name': 'Item $i',
                'Status': i.isEven ? 'Low' : 'In stock',
              },
          ]),
          tableColumns: 'Name, Status',
          tableShowWhen: 'Status=Low',
        ),
        width: 640,
        height: 360,
      ));
      expect(find.text('100 of 200 records'), findsOneWidget);
      expect(find.text('Item 199'), findsNothing);
      expect(find.byType(ListView), findsOneWidget);
    });

    testWidgets('a stored date shows as the raw value, a text does not',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTable(
          binding: rowsBinding([
            {
              'Id': 'r1',
              'Day': '2026-12-11',
              'Starts': '2026-12-11T09:30:05.120Z',
              'Code': '2026-12-12',
            },
            {'Id': 'r2', 'Day': null, 'Starts': '2026-12-11T10:00:00Z'},
          ]),
          tableColumns: 'Day, Starts, Code',
          tableDateColumns: 'Day, Starts',
        ),
        width: 900,
        height: 360,
      ));
      expect(find.text('2026-12-11T00:00:00.000Z'), findsOneWidget);
      expect(find.text('2026-12-11T09:30:05.120Z'), findsOneWidget);
      expect(find.text('2026-12-11T10:00:00.000Z'), findsOneWidget);
      expect(find.text('2026-12-12'), findsOneWidget);
    });

    testWidgets('loading state hides empty state', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTable(
          binding: SmartBindingController(
              const SmartBinding(rows: [], working: true)),
          tableColumns: 'Name, Price',
        ),
        width: 640,
        height: 360,
      ));
      expect(find.bySemanticsLabel('Loading records'), findsOneWidget);
      expect(find.text('No records found'), findsNothing);
    });
  });

  group('smart_card_grid', () {
    SmartCardGrid cardGrid(SmartBindingController controller,
        {void Function(Object?)? onClick,
        void Function(Object?)? onChange,
        void Function(Object?)? onCustom}) {
      return SmartCardGrid(
        binding: controller,
        textSource: '@Product.Name',
        cardDescription: '@Product.Description',
        cardValue: '@Product.PriceText',
        badgeText: '@Product.Badge',
        cardButtonText: 'Add',
        customButton1Label: '+',
        selectionMode: 'single',
        cardsPerRow: 3,
        cardsPerColumn: 2,
        onClick: onClick,
        onChange: onChange,
        onCustomButton1: onCustom,
      );
    }

    testWidgets('default golden', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartCardGrid(), width: 600, height: 350));
      await golden(tester, 'smart_card_grid_default');
    });

    testWidgets('with rows golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        cardGrid(rowsBinding(productRows),
            onClick: (_) {}, onChange: (_) {}, onCustom: (_) {}),
        width: 600,
        height: 350,
      ));
      await golden(tester, 'smart_card_grid_rows');
    });

    testWidgets('empty golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartCardGrid(
          binding: rowsBinding(const []),
          gridBackgroundColor: '#f5f5f7',
        ),
        width: 600,
        height: 350,
      ));
      await golden(tester, 'smart_card_grid_empty');
    });

    testWidgets('card select, card button, custom button, binding update',
        (WidgetTester tester) async {
      Object? clicked;
      Object? changed;
      Object? custom;
      final SmartBindingController controller = rowsBinding(productRows);
      await tester.pumpWidget(harness(
        cardGrid(controller,
            onClick: (Object? value) => clicked = value,
            onChange: (Object? value) => changed = value,
            onCustom: (Object? value) => custom = value),
        width: 600,
        height: 350,
      ));
      await tester.tap(find.text('Chicken Burger'));
      await tester.pump();
      expect((clicked! as Map)['recordId'], 'p2');
      expect((changed! as Map)['selectedRecordIds'], ['p2']);

      await tester.tap(find.text('+').first);
      await tester.pump();
      expect((custom! as Map)['recordId'], 'p1');

      await tester.tap(find.text('Add').first);
      await tester.pump();
      expect((clicked! as Map)['recordId'], 'p1');

      controller.update((SmartBinding current) =>
          current.copyWith(rows: const <Map<String, Object?>?>[]));
      await tester.pump();
      expect(find.text('Nothing to show yet'), findsOneWidget);
    });

    testWidgets('error state and lazy grid', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartCardGrid(
          binding: SmartBindingController(
              const SmartBinding(rows: [], error: 'Could not load products')),
        ),
        width: 600,
        height: 350,
      ));
      expect(find.text('Could not load products'), findsOneWidget);

      await tester.pumpWidget(harness(
        cardGrid(rowsBinding([
          for (int i = 0; i < 60; i++)
            {
              'Id': 'c$i',
              'Name': 'Card $i',
              'Description': 'Desc $i',
              'PriceText': '£1.00',
              'Badge': '',
            },
        ])),
        width: 600,
        height: 350,
      ));
      expect(find.byType(GridView), findsOneWidget);
      expect(find.text('Card 59'), findsNothing);
    });
  });

  group('smart_profile_grid', () {
    const List<Map<String, Object?>> staffRows = [
      {
        'Id': 's1',
        'Name': 'Jane Smith',
        'Role': 'Manager',
        'Badge': 'On shift'
      },
      {'Id': 's2', 'Name': 'Tom Baker', 'Role': 'Chef', 'Badge': ''},
      {'Id': 's3', 'Name': 'Priya Patel', 'Role': 'Cashier', 'Badge': ''},
      {'Id': 's4', 'Name': 'Leo Chen', 'Role': 'Driver', 'Badge': ''},
      {'Id': 's5', 'Name': 'Ana Garcia', 'Role': 'Barista', 'Badge': 'New'},
      {'Id': 's6', 'Name': 'Sam Osei', 'Role': 'Cleaner', 'Badge': ''},
    ];

    SmartProfileGrid profileGrid(SmartBindingController controller,
        {void Function(Object?)? onClick}) {
      return SmartProfileGrid(
        binding: controller,
        textSource: '@Staff.Name',
        cardDescription: '@Staff.Role',
        badgeText: '@Staff.Badge',
        imageShape: 'shape:oval',
        imageWidth: 72,
        imageHeight: 72,
        imageIcon: 'user-round',
        imageBackgroundColor: '#e8eef7',
        imageIconColor: '#526276',
        headerAlignment: 'center',
        supportingAlignment: 'center',
        cardsPerRow: 3,
        cardsPerColumn: 2,
        onClick: onClick,
      );
    }

    testWidgets('default golden', (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(const SmartProfileGrid(), width: 600, height: 350));
      await golden(tester, 'smart_profile_grid_default');
    });

    testWidgets('with rows golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        profileGrid(rowsBinding(staffRows), onClick: (_) {}),
        width: 600,
        height: 350,
      ));
      await golden(tester, 'smart_profile_grid_rows');
    });

    testWidgets('empty golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartProfileGrid(
          binding: rowsBinding(const []),
          gridBackgroundColor: '#f5f5f7',
        ),
        width: 600,
        height: 350,
      ));
      await golden(tester, 'smart_profile_grid_empty');
    });

    testWidgets('card tap fires click with the record',
        (WidgetTester tester) async {
      Object? clicked;
      await tester.pumpWidget(harness(
        profileGrid(rowsBinding(staffRows),
            onClick: (Object? value) => clicked = value),
        width: 600,
        height: 350,
      ));
      await tester.tap(find.text('Priya Patel'));
      await tester.pump();
      expect((clicked! as Map)['recordId'], 's3');
      expect(find.text('Cashier'), findsOneWidget);
    });
  });

  group('smart_ticket_board', () {
    const List<Map<String, Object?>> lineRows = [
      {
        'Id': 'l1',
        'OrderId': 'o1',
        'OrderName': 'Table 10',
        'Subtitle': 'Dine-in · 4 covers',
        'Badge': '#1038',
        'Name': 'Classic Cheeseburger',
        'Quantity': '2',
        'Note': 'No onion',
        'State': 'Done',
        'Tag': '',
        'Section': 'Course 1',
      },
      {
        'Id': 'l2',
        'OrderId': 'o1',
        'OrderName': 'Table 10',
        'Subtitle': 'Dine-in · 4 covers',
        'Badge': '#1038',
        'Name': 'Chicken Burger',
        'Quantity': '1',
        'Note': 'Allergy: sesame',
        'State': '',
        'Tag': '',
        'Section': 'Course 1',
      },
      {
        'Id': 'l3',
        'OrderId': 'o1',
        'OrderName': 'Table 10',
        'Subtitle': 'Dine-in · 4 covers',
        'Badge': '#1038',
        'Name': 'Large Fries',
        'Quantity': '3',
        'Note': '',
        'State': '',
        'Tag': '',
        'Section': 'Course 2',
      },
      {
        'Id': 'l4',
        'OrderId': 'o2',
        'OrderName': 'Online · Collection',
        'Subtitle': 'Pickup 19:30',
        'Badge': '#1041',
        'Name': 'Bacon Double',
        'Quantity': '2',
        'Note': 'Medium',
        'State': '',
        'Tag': '',
        'Section': '',
      },
      {
        'Id': 'l5',
        'OrderId': 'o2',
        'OrderName': 'Online · Collection',
        'Subtitle': 'Pickup 19:30',
        'Badge': '#1041',
        'Name': 'Nuggets',
        'Quantity': '1',
        'Note': '',
        'State': 'Short',
        'Tag': '1 of 2',
        'Section': '',
      },
      {
        'Id': 'l6',
        'OrderId': 'o3',
        'OrderName': 'T2',
        'Subtitle': 'Dine-in',
        'Badge': '#1044',
        'Name': 'Jalapeño Burger',
        'Quantity': '1',
        'Note': '',
        'State': 'Held',
        'Tag': '',
        'Section': '',
      },
    ];

    SmartTicketBoard board(SmartBindingController controller,
        {void Function(Object?)? onClick,
        void Function(Object?)? onChange,
        void Function(Object?)? onLongPress,
        void Function(Object?)? onButton1}) {
      return SmartTicketBoard(
        binding: controller,
        ticketGroupField: '@OrderLine.OrderId',
        ticketTitle: '@OrderLine.OrderName',
        cardDescription: '@OrderLine.Subtitle',
        badgeText: '@OrderLine.Badge',
        textSource: '@OrderLine.Name',
        column2Source: '@OrderLine.Quantity',
        rowSupportingSource: '@OrderLine.Note',
        column3Source: '@OrderLine.State',
        column4Source: '@OrderLine.Tag',
        ticketSection: '@OrderLine.Section',
        ticketLineTaps: true,
        customButton1Label: 'Complete',
        customButton2Label: 'Print',
        onClick: onClick,
        onChange: onChange,
        onLongPress: onLongPress,
        onCustomButton1: onButton1,
        onCustomButton2: (_) {},
      );
    }

    testWidgets('default golden', (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(const SmartTicketBoard(), width: 900, height: 520));
      await golden(tester, 'smart_ticket_board_default');
    });

    testWidgets('with rows golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        board(rowsBinding(lineRows),
            onClick: (_) {}, onChange: (_) {}, onButton1: (_) {}),
        width: 1100,
        height: 520,
      ));
      await golden(tester, 'smart_ticket_board_rows');
    });

    testWidgets('empty golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartTicketBoard(
          binding: rowsBinding(const []),
          emptyText: 'Kitchen clear',
        ),
        width: 900,
        height: 520,
      ));
      await golden(tester, 'smart_ticket_board_empty');
    });

    testWidgets('line tap, long press, ticket tap, button, binding update',
        (WidgetTester tester) async {
      Object? clicked;
      Object? changed;
      Object? held;
      Object? completed;
      final SmartBindingController controller = rowsBinding(lineRows);
      await tester.pumpWidget(harness(
        board(controller,
            onClick: (Object? value) => clicked = value,
            onChange: (Object? value) => changed = value,
            onLongPress: (Object? value) => held = value,
            onButton1: (Object? value) => completed = value),
        width: 900,
        height: 520,
      ));
      expect(find.text('1 of 3 done'), findsOneWidget);

      await tester.tap(find.text('Chicken Burger'));
      await tester.pump();
      expect((clicked! as Map)['recordId'], 'l2');
      expect((clicked! as Map)['ticketId'], 'o1');
      expect(changed, isNull);

      await tester.longPress(find.text('Large Fries'));
      await tester.pump();
      expect((held! as Map)['recordId'], 'l3');

      await tester.tap(find.text('Table 10'));
      await tester.pump();
      expect((changed! as Map)['recordId'], 'o1');
      expect((changed! as Map)['recordIds'], ['l1', 'l2', 'l3']);

      await tester.tap(find.text('Complete').first);
      await tester.pump();
      expect((completed! as Map)['recordId'], 'o1');

      controller.update((SmartBinding current) =>
          current.copyWith(rows: const <Map<String, Object?>?>[]));
      await tester.pump();
      expect(find.text('No open tickets'), findsOneWidget);
    });

    testWidgets('age timer shows New then age, hide-done',
        (WidgetTester tester) async {
      final int now = DateTime.now().millisecondsSinceEpoch;
      await tester.pumpWidget(harness(
        SmartTicketBoard(
          binding: rowsBinding([
            {
              'Id': 'l1',
              'OrderId': 'o1',
              'OrderName': 'Table 4',
              'Name': 'Soup',
              'Quantity': '1',
              'State': 'Done',
              'CreatedAt': now - 30000,
            },
            {
              'Id': 'l2',
              'OrderId': 'o1',
              'OrderName': 'Table 4',
              'Name': 'Salad',
              'Quantity': '1',
              'State': '',
              'CreatedAt': now - 30000,
            },
          ]),
          ticketGroupField: '@OrderLine.OrderId',
          ticketTitle: '@OrderLine.OrderName',
          textSource: '@OrderLine.Name',
          column2Source: '@OrderLine.Quantity',
          column3Source: '@OrderLine.State',
          ticketTime: '@OrderLine.CreatedAt',
          ticketHideDone: true,
        ),
        width: 420,
        height: 360,
      ));
      expect(find.text('New'), findsOneWidget);
      expect(find.text('Soup'), findsNothing);
      expect(find.text('1 to make · 1 done'), findsOneWidget);
    });
  });

  group('smart_line_items', () {
    const List<Map<String, Object?>> receiptRows = [
      {
        'Id': 'l1',
        'Name': '2 x Classic Cheeseburger',
        'LineTotal': 10.98,
        'Note': 'No onions · Extra cheese',
        'Extra': 'Discount 10%',
        'ExtraAmount': -1.1,
      },
      {
        'Id': 'l2',
        'Name': '1 x Large Fries',
        'LineTotal': 3.5,
        'Note': '',
        'Extra': '',
        'ExtraAmount': '',
      },
      {
        'Id': 'l3',
        'Name': '1 x Milkshake',
        'LineTotal': 5.25,
        'Note': 'Strawberry',
        'Extra': '',
        'ExtraAmount': '',
      },
    ];

    testWidgets('default golden', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartLineItems(), width: 320, height: 220));
      await golden(tester, 'smart_line_items_default');
    });

    testWidgets('with rows golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartLineItems(
          binding: rowsBinding(receiptRows),
          label: 'Items',
          column3Source: '@OrderLine.Note',
          column4Source: '@OrderLine.Extra',
          column5Source: '@OrderLine.ExtraAmount',
          lineItemsSeparator: 'dashed',
        ),
        width: 320,
        height: 220,
      ));
      await golden(tester, 'smart_line_items_rows');
    });

    testWidgets('empty golden', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartLineItems(
          binding: rowsBinding(const []),
          label: 'Items',
        ),
        width: 320,
        height: 220,
      ));
      await golden(tester, 'smart_line_items_empty');
    });

    testWidgets('money formatting, fallbacks, binding update',
        (WidgetTester tester) async {
      final SmartBindingController controller = rowsBinding(receiptRows);
      await tester.pumpWidget(harness(
        SmartLineItems(
          binding: controller,
          label: 'Items',
          column3Source: '@OrderLine.Note',
          column4Source: '@OrderLine.Extra',
          column5Source: '@OrderLine.ExtraAmount',
          lineItemsSeparator: 'dashed',
        ),
        width: 320,
        height: 220,
      ));
      // Name/LineTotal fallbacks, numbers at 2 decimals.
      expect(find.text('2 x Classic Cheeseburger'), findsOneWidget);
      expect(find.text('10.98'), findsOneWidget);
      expect(find.text('-1.10'), findsOneWidget);
      expect(find.text('No onions · Extra cheese'), findsOneWidget);

      controller.update((SmartBinding current) => current.copyWith(rows: [
            {'Id': 'l9', 'ProductName': 'Soup', 'Total': 4.5},
          ]));
      await tester.pump();
      expect(find.text('Soup'), findsOneWidget);
      expect(find.text('4.50'), findsOneWidget);
    });
  });
}
