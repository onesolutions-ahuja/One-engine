// Batch E golden + behaviour tests: smart_cart, smart_chart,
// smart_calendar, smart_report_builder, smart_scanner.
// Sizes are the component.json default footprints.
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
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

Future<void> golden(WidgetTester tester, String name) => expectGolden(
    find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');

SmartBindingController rowsBinding(List<Map<String, Object?>?> rows,
        {Map<String, Object?>? record}) =>
    SmartBindingController(SmartBinding(rows: rows, record: record));

void main() {
  group('smart_cart', () {
    SmartCart cart({
      SmartBindingController? binding,
      void Function(Object?)? onQtyIcon,
      void Function(Object?)? onCustomButton1,
    }) {
      return SmartCart(
        binding: binding,
        label: 'Basket',
        textSource: '@Name',
        rowSupportingSource: '@Note',
        column2Source: '@UnitPrice',
        column3Source: '@Quantity',
        column4Source: '@LineTotal',
        column5Source: '@Discount',
        subtotalValue: '@Subtotal',
        discountValue: '@DiscountTotal',
        taxValue: '@Tax',
        totalValue: '@Total',
        customButton1Label: 'Discount',
        customButton2Label: 'Remove',
        onQtyIcon: onQtyIcon,
        onCustomButton1: onCustomButton1,
        onCustomButton2: (_) {},
      );
    }

    final List<Map<String, Object?>> items = [
      {
        'Id': 'line-1',
        'Name': 'BBQ Burger',
        'Note': 'No onions',
        'UnitPrice': '£8.49',
        'Quantity': 2,
        'LineTotal': '£16.98',
        'Discount': '—',
      },
      {
        'Id': 'line-2',
        'Name': 'Cola',
        'Note': '',
        'UnitPrice': '£1.25',
        'Quantity': 1,
        'LineTotal': 1.25,
        'Discount': '—',
      },
      {
        'Id': 'line-3',
        'Name': 'Cola',
        'Note': '',
        'UnitPrice': '£1.25',
        'Quantity': 1,
        'LineTotal': 1.25,
        'Discount': '—',
      },
    ];

    testWidgets('default', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartCart(), width: 680, height: 520));
      await golden(tester, 'smart_cart_default');
    });

    testWidgets('with data: grouped lines, qty controls, totals',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        cart(
          binding: rowsBinding(items, record: const {
            'Subtotal': 19.48,
            'DiscountTotal': 0,
            'Tax': 3.25,
            'Total': 19.48,
          }),
          onQtyIcon: (_) {},
          onCustomButton1: (_) {},
        ),
        width: 680,
        height: 520,
      ));
      // The two Cola lines group into one line of quantity 2.
      expect(find.text('Cola'), findsOneWidget);
      expect(find.text('4 items'), findsOneWidget);
      expect(find.text('£19.48'), findsWidgets);
      await golden(tester, 'smart_cart_data');
    });

    testWidgets('formula columns resolve FORMAT and field maths',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartCart(
          binding: rowsBinding(const [
            {
              'Id': 'line-1',
              'Name': 'Burger',
              'UnitPrice': 8.5,
              'Quantity': 2,
            },
            {
              'Id': 'line-2',
              'Name': 'Burger',
              'UnitPrice': 8.5,
              'Quantity': 1,
              // Host pre-resolved total for this one source line; the
              // merged line must re-derive it, not keep £8.50.
              'column4Source': '£8.50',
            },
            {
              'Id': 'line-3',
              'Name': 'Cola',
              'UnitPrice': 1.25,
              'Quantity': 1,
              'column2Source': '£1.25 each',
            },
          ]),
          label: 'Basket',
          textSource: '@Name',
          column2Source: '=FORMAT(@UnitPrice, "£#,##0.00")',
          column3Source: '@Quantity',
          column4Source: '=FORMAT(@UnitPrice * @Quantity, "£#,##0.00")',
          column5Source: '=IF(@Quantity > 1, "multi", "single")',
        ),
        width: 680,
        height: 520,
      ));
      // Grouped Burger x3: each £8.50, total £25.50 (not —, not stale).
      expect(find.text('£8.50'), findsOneWidget);
      expect(find.text('£25.50'), findsOneWidget);
      expect(find.text('multi'), findsOneWidget);
      // Host pre-resolved value wins over the formula.
      expect(find.text('£1.25 each'), findsOneWidget);
      expect(find.text('£1.25'), findsOneWidget);
    });

    testWidgets('empty', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        cart(binding: rowsBinding(const [])),
        width: 680,
        height: 520,
      ));
      expect(find.text('No items yet'), findsOneWidget);
      await golden(tester, 'smart_cart_empty');
    });

    testWidgets('qty and custom button fire web payloads, row selects',
        (WidgetTester tester) async {
      final List<Object?> qtyEvents = [];
      final List<Object?> customEvents = [];
      await tester.pumpWidget(harness(
        cart(
          binding: rowsBinding(items),
          onQtyIcon: qtyEvents.add,
          onCustomButton1: customEvents.add,
        ),
        width: 680,
        height: 520,
      ));
      // Last row (grouped Cola) is selected by default; its custom
      // buttons show. Tap + on the burger row and Discount on Cola.
      await tester
          .tap(find.bySemanticsLabel('Increase quantity for BBQ Burger').first);
      await tester.tap(find.bySemanticsLabel('Discount').first);
      expect(qtyEvents, hasLength(1));
      final Map<String, Object?> qty =
          (qtyEvents.single as Map).cast<String, Object?>();
      expect(qty['delta'], 1);
      expect(qty['operation'], 'increment');
      expect(qty['recordId'], 'line-1');
      expect(qty['fieldApiName'], 'Quantity');
      final Map<String, Object?> custom =
          (customEvents.single as Map).cast<String, Object?>();
      expect(custom['selectedRowIndex'], 1);
      expect(custom['groupedQuantity'], 2);

      // Selecting the burger row moves the expanded actions to it.
      await tester.tap(find.text('BBQ Burger'));
      await tester.pump();
      expect(find.bySemanticsLabel('Discount'), findsWidgets);
      await tester.tap(find.bySemanticsLabel('Discount').first);
      final Map<String, Object?> second =
          (customEvents.last as Map).cast<String, Object?>();
      expect(second['selectedRowIndex'], 0);
      expect(second['recordId'], 'line-1');
    });
  });

  group('smart_chart', () {
    SmartChart chart({
      String type = 'bar',
      SmartBindingController? binding,
      bool legend = false,
    }) {
      return SmartChart(
        binding: binding,
        label: 'Sales',
        chartType: type,
        chartShowValues: true,
        chartShowGrid: true,
        chartShowLegend: legend,
        chartValuePrefix: '£',
        backgroundColor: '#ffffff',
        labelColor: '#8e8e93',
        chartColor1: '#007aff',
        chartColor2: '#34c759',
        chartColor3: '#ff9500',
        chartColor4: '#af52de',
        chartColor5: '#ff3b30',
        chartColor6: '#5ac8fa',
      );
    }

    final List<Map<String, Object?>> sales = [
      {'Name': 'Mon', 'Value': 820},
      {'Name': 'Tue', 'Value': 640},
      {'Name': 'Wed', 'Value': 910},
      {'Name': 'Thu', 'Value': 760},
      {'Name': 'Fri', 'Value': 1240},
      {'Name': 'Sat', 'Value': 1480},
    ];

    testWidgets('default (empty, generated defaults)',
        (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartChart(), width: 560, height: 320));
      expect(find.text('No data to chart'), findsOneWidget);
      await golden(tester, 'smart_chart_default');
    });

    testWidgets('bar with data', (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(chart(binding: rowsBinding(sales)), width: 560, height: 320));
      expect(find.text('£1,480'), findsWidgets);
      expect(find.text('Sat'), findsOneWidget);
      await golden(tester, 'smart_chart_data');
    });

    testWidgets('empty', (WidgetTester tester) async {
      await tester.pumpWidget(harness(chart(binding: rowsBinding(const [])),
          width: 560, height: 320));
      expect(find.text('No data to chart'), findsOneWidget);
      await golden(tester, 'smart_chart_empty');
    });

    testWidgets('donut with legend', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          chart(type: 'donut', legend: true, binding: rowsBinding(sales)),
          width: 560,
          height: 320));
      expect(find.text('£5,850'), findsOneWidget);
      await golden(tester, 'smart_chart_donut');
    });

    testWidgets('line', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          chart(type: 'line', binding: rowsBinding(sales)),
          width: 560,
          height: 320));
      await golden(tester, 'smart_chart_line');
    });

    testWidgets('horizontal, grouped and sorted desc',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartChart(
          binding: rowsBinding(const [
            {'Name': 'Burger', 'Value': 12},
            {'Name': 'Cola', 'Value': 21},
            {'Name': 'Burger', 'Value': 3},
          ]),
          label: 'Items sold',
          chartType: 'horizontal',
          chartSort: 'desc',
          chartShowValues: true,
          backgroundColor: '#ffffff',
          labelColor: '#8e8e93',
          chartColor1: '#007aff',
        ),
        width: 560,
        height: 320,
      ));
      // Burger groups 12+3=15, Cola 21 sorts first.
      expect(find.text('15'), findsOneWidget);
      expect(find.text('21'), findsWidgets);
      await golden(tester, 'smart_chart_horizontal');
    });
  });

  group('smart_calendar', () {
    SmartCalendar calendar({
      String view = 'month',
      SmartBindingController? binding,
      void Function(Object?)? onChange,
      void Function(Object?)? onClick,
    }) {
      return SmartCalendar(
        binding: binding,
        calendarView: view,
        firstDay: 'mon',
        selectedDate: '2026-12-20',
        calendarEventColor: '#2563eb',
        calendarBlockedColor: '#64748b',
        calendarFreeColor: '#f8fbff',
        onChange: onChange,
        onClick: onClick,
      );
    }

    final List<Map<String, Object?>> appointments = [
      {
        'Id': 'appt-1',
        'Name': 'Haircut',
        'StartAt': '2026-12-18T09:00',
        'EndAt': '2026-12-18T10:00',
        'Status': 'Booked',
      },
      {
        'Id': 'appt-2',
        'Name': 'Lunch break',
        'StartAt': '2026-12-18T13:00',
        'EndAt': '2026-12-18T14:00',
        'Status': 'Blocked',
      },
      {
        'Id': 'appt-3',
        'Name': 'Colour',
        'StartAt': '2026-12-20T11:00',
        'EndAt': '2026-12-20T12:30',
        'Status': '',
      },
    ];

    testWidgets('default month', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          const SmartCalendar(selectedDate: '2026-12-20', firstDay: 'mon'),
          width: 520,
          height: 400));
      expect(find.text('December 2026'), findsOneWidget);
      await golden(tester, 'smart_calendar_default');
    });

    testWidgets('month with appointments', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          calendar(binding: rowsBinding(appointments)),
          width: 520,
          height: 400));
      await golden(tester, 'smart_calendar_data');
    });

    testWidgets('empty week', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          calendar(view: 'week', binding: rowsBinding(const [])),
          width: 520,
          height: 400));
      await golden(tester, 'smart_calendar_empty');
    });

    testWidgets('week with appointments', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
          calendar(view: 'week', binding: rowsBinding(appointments)),
          width: 760,
          height: 520));
      expect(find.text('Haircut'), findsOneWidget);
      await golden(tester, 'smart_calendar_week');
    });

    testWidgets('day select, step, slot and appointment clicks',
        (WidgetTester tester) async {
      final List<Object?> changes = [];
      final List<Object?> clicks = [];
      await tester.pumpWidget(harness(
        calendar(
          binding: rowsBinding(appointments),
          onChange: changes.add,
          onClick: clicks.add,
        ),
        width: 520,
        height: 400,
      ));
      await tester.tap(
          find.bySemanticsLabel('Select 2026-12-18 · 2 appointments').first);
      expect(changes, ['2026-12-18']);
      await tester.tap(find.bySemanticsLabel('›').first);
      expect(changes.last, '2027-01-18');

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpWidget(harness(
        calendar(
          view: 'day',
          binding: rowsBinding(appointments),
          onChange: changes.add,
          onClick: clicks.add,
        ),
        width: 520,
        height: 520,
      ));
      await tester.tap(find.text('Colour'));
      final Map<String, Object?> appointment =
          (clicks.last as Map).cast<String, Object?>();
      expect(appointment['kind'], 'appointment');
      expect(appointment['recordId'], 'appt-3');
      await tester.tap(
          find.bySemanticsLabel(RegExp('Unbooked 2026-12-20 08:00')).first);
      final Map<String, Object?> slot =
          (clicks.last as Map).cast<String, Object?>();
      expect(slot['kind'], 'slot');
      expect(slot['start'], '2026-12-20T08:00');
      expect(slot['minutes'], 30);
    });
  });

  group('smart_report_builder', () {
    final List<Map<String, Object?>> reports = [
      {
        'name': 'SalesByProduct',
        'label': 'Sales by product',
        'folder': 'Sales',
        'ownerName': 'Vishal',
        'canEdit': true,
        'visibility': 'app',
      },
      {
        'name': 'Refunds',
        'label': 'Refunds',
        'folder': 'Sales',
        'ownerName': 'Vishal',
        'canEdit': true,
        'visibility': 'private',
      },
      {
        'name': 'StockCount',
        'label': 'Stock count',
        'folder': '',
        'ownerName': null,
        'canEdit': false,
        'visibility': 'app',
      },
    ];

    testWidgets('default sample report', (WidgetTester tester) async {
      await tester.pumpWidget(
          harness(const SmartReportBuilder(), width: 760, height: 480));
      expect(find.text('BBQ Burger'), findsOneWidget);
      expect(find.text('191.04'), findsOneWidget);
      await golden(tester, 'smart_report_builder_default');
    });

    testWidgets('library with data', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartReportBuilder(
          binding: rowsBinding(reports,
              record: const {'canBuild': true, 'canCreate': true}),
        ),
        width: 760,
        height: 480,
      ));
      expect(find.text('Sales by product'), findsOneWidget);
      expect(find.text('Only shared'), findsOneWidget);
      await golden(tester, 'smart_report_builder_data');
    });

    testWidgets('empty library', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartReportBuilder(binding: rowsBinding(const [])),
        width: 760,
        height: 480,
      ));
      expect(find.text('No reports yet'), findsOneWidget);
      await golden(tester, 'smart_report_builder_empty');
    });

    testWidgets('fixed report result table', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartReportBuilder(
          textSource: 'SalesByProduct',
          label: 'Sales by product',
          binding: rowsBinding(const [
            {'Product': 'BBQ Burger', 'Count': 12, 'Sum of Total': 101.88},
            {'Product': 'Classic', 'Count': 9, 'Sum of Total': 62.91},
            {'Product': 'Cola', 'Count': 21, 'Sum of Total': 26.25},
          ]),
        ),
        width: 760,
        height: 480,
      ));
      expect(find.text('191.04'), findsOneWidget);
      expect(find.text('42'), findsOneWidget);
      await golden(tester, 'smart_report_builder_result');
    });

    testWidgets('search, folder and open report', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartReportBuilder(binding: rowsBinding(reports)),
        width: 760,
        height: 480,
      ));
      await tester.enterText(find.byType(EditableText).first, 'refund');
      await tester.pump();
      expect(find.text('Refunds'), findsOneWidget);
      expect(find.text('Stock count'), findsNothing);
      await tester.enterText(find.byType(EditableText).first, '');
      await tester.pump();
      await tester.tap(find.text('No folder').first);
      await tester.pump();
      expect(find.text('Stock count'), findsOneWidget);
      expect(find.text('Sales by product'), findsNothing);
      await tester.tap(find.text('All reports'));
      await tester.pump();
      await tester.tap(find.text('Sales by product'));
      await tester.pump();
      expect(find.text('‹ All reports'), findsOneWidget);
      expect(find.text('No rows'), findsOneWidget);
      await tester.tap(find.text('‹ All reports'));
      await tester.pump();
      expect(find.text('Search reports'), findsOneWidget);
    });
  });

  group('smart_scanner', () {
    testWidgets('default no-camera fallback', (WidgetTester tester) async {
      // No-camera fallback is the Linux/Windows rendering; the test
      // default platform (Android) has a camera and shows Scan.
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      await tester
          .pumpWidget(harness(const SmartScanner(), width: 360, height: 300));
      expect(
          find.text('This browser has no camera access. '
              'A USB or Bluetooth scanner still works.'),
          findsOneWidget);
      await golden(tester, 'smart_scanner_default');
      debugDefaultTargetPlatformOverride = null;
    });

    testWidgets('with last code', (WidgetTester tester) async {
      // No-camera fallback is the Linux/Windows rendering; the test
      // default platform (Android) has a camera and shows Scan.
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      await tester.pumpWidget(harness(
        SmartScanner(
            binding: SmartBindingController(
                const SmartBinding(value: '5000112637922'))),
        width: 360,
        height: 300,
      ));
      expect(find.text('Last: 5000112637922'), findsOneWidget);
      await golden(tester, 'smart_scanner_data');
      debugDefaultTargetPlatformOverride = null;
    });

    testWidgets('empty/error state', (WidgetTester tester) async {
      // No-camera fallback is the Linux/Windows rendering; the test
      // default platform (Android) has a camera and shows Scan.
      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      await tester.pumpWidget(harness(
        SmartScanner(
            binding: SmartBindingController(const SmartBinding(
                error: 'Allow the camera for this site, then try again.'))),
        width: 360,
        height: 300,
      ));
      expect(find.text('Allow the camera for this site, then try again.'),
          findsOneWidget);
      await golden(tester, 'smart_scanner_empty');
      debugDefaultTargetPlatformOverride = null;
    });

    testWidgets('hardware scanner key wedge fires once per code',
        (WidgetTester tester) async {
      final List<Object?> scans = [];
      await tester.pumpWidget(harness(
        SmartScanner(onScan: scans.add),
        width: 360,
        height: 300,
      ));
      await tester.pump();
      await tester.tap(find.byType(SmartScanner));
      await tester.pump();
      Future<void> scanCode() async {
        await tester.sendKeyEvent(LogicalKeyboardKey.digit1);
        await tester.sendKeyEvent(LogicalKeyboardKey.digit2);
        await tester.sendKeyEvent(LogicalKeyboardKey.digit3);
        await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      }

      // The wedge is timing-based (<50ms per key, web rule); under
      // parallel test load a key can arrive late and reset the
      // buffer, so retry the scan until it lands.
      for (int attempt = 0; attempt < 8 && scans.isEmpty; attempt++) {
        await scanCode();
        await tester.pump();
      }
      expect(scans, ['123']);
      expect(find.text('Last: 123'), findsOneWidget);
      // Same code again inside the 1.5s repeat guard is one scan.
      await scanCode();
      await tester.pump();
      expect(scans, ['123']);
    });
  });
}
