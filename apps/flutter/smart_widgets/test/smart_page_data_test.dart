import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

SmartBinding _with(String property, Object? result) =>
    smartBindingWithResult(const SmartBinding(), property, result)!;

Map<String, Object?> _rows(List<Map<String, Object?>> records) =>
    <String, Object?>{'Records': records, 'Total': records.length};

Widget _app(Widget child) => MaterialApp(
      home: Scaffold(
          body: Center(child: SizedBox(width: 640, height: 420, child: child))),
    );

void main() {
  test('each answer goes to its own place', () {
    expect(_with('@text', 'Tea').displayText, 'Tea');
    expect(_with('@text', null).displayText, '');
    expect(_with('@value', true).value, true);
    expect(_with('visibleFormula', 0).visible, false);
    expect(_with('disabledFormula', 'FORMULAERROR').disabled, true);
    expect(_with('@field', {'label': 'Phone', 'locked': true}).fieldRule!.locked,
        true);
    // An ordinary setting is the widget's own, never the held value.
    expect(
        smartBindingWithResult(const SmartBinding(), 'labelColor', '#fff'), null);
  });

  test('choices use their caption formula, and a plain word is its own value',
      () {
    final SmartBinding bound = _with(
        '',
        _rows(<Map<String, Object?>>[
          {
            'Id': 'r1',
            'Name': 'Milk',
            '__props': {'textSource': 'Milk (2)', 'itemDisabledWhen': true}
          },
          {'Name': 'Cash', '__collectionValue': 'Cash'},
        ]));
    expect(bound.options!.first.label, 'Milk (2)');
    expect(bound.options!.first.disabled, true);
    expect(bound.options!.last.value, 'Cash');
    expect(bound.value, null);
  });

  testWidgets('a card shows the values worked out for its row',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(_with(
        '',
        _rows(<Map<String, Object?>>[
          {
            'Id': 'r1',
            'Name': 'Tea',
            'Price': 2.5,
            '__props': {'textSource': 'Tea', 'cardValue': '£2.50'}
          },
        ])));
    await tester.pumpWidget(_app(SmartCardGrid(
        id: 'cards',
        binding: binding,
        textSource: '=@Product.Name',
        cardValue: '=FORMAT(@Product.Price, "£0.00")')));
    await tester.pumpAndSettle();
    expect(find.text('£2.50'), findsOneWidget);
    expect(tester.takeException(), null);
  });

  testWidgets('a cart draws typed sizes and swapped quantity buttons',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(_with(
        '',
        _rows(<Map<String, Object?>>[
          {'Id': 'l1', 'Name': 'Tea', 'Quantity': 2},
        ])));
    await tester.pumpWidget(_app(SmartCart(
        id: 'cart',
        binding: binding,
        label: 'Order',
        textSource: '=@CartLine.Name',
        column3Source: '=@CartLine.Quantity',
        headerBoxWidth: 200,
        summaryWidth: 300,
        qtyDecreasePlacement: 'right',
        qtyIncreasePlacement: 'left',
        onQtyIcon: (_) {})));
    await tester.pumpAndSettle();
    expect(tester.takeException(), null);
    expect(tester.getCenter(find.text('+')).dx,
        lessThan(tester.getCenter(find.text('−')).dx));
  });

  testWidgets('a table takes its typed row and footer widths',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(_with(
        '',
        _rows(<Map<String, Object?>>[
          {'Id': 'l1', 'Name': 'Tea', 'Price': 2},
        ])));
    await tester.pumpWidget(_app(SmartTable(
        id: 'table', binding: binding, rowWidth: 300, footerWidth: 150)));
    await tester.pumpAndSettle();
    expect(tester.takeException(), null);
    expect(find.text('1 record'), findsOneWidget);
  });

  testWidgets('a locked field shows the lock and takes no taps',
      (WidgetTester tester) async {
    int taps = 0;
    await tester.pumpWidget(_app(SmartToggle(
        id: 'toggle',
        binding: SmartBindingController(
            const SmartBinding(fieldRule: SmartFieldRule(locked: true))),
        onChange: (_) => taps++)));
    await tester.tapAt(tester.getCenter(find.byType(SmartToggle)));
    await tester.pumpAndSettle();
    expect(find.text('🔒'), findsOneWidget);
    expect(taps, 0);
  });
}
