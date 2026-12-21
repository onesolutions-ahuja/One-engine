// Parity audit 2026-12-20: properties Agent 3 dropped as "needs
// widget"/"runtime ignores" that the web runtime really reads, now in
// the widget API and rendered. Goldens + behaviour per group.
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

Future<void> golden(WidgetTester tester, String name) async {
  await expectGolden(
      find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');
}

void main() {
  testWidgets('button gradient companion, textColor, borderWidth, padding',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartButton(
        label: 'Pay',
        backgroundColor: '#007aff',
        backgroundColorGradient: '90:#007aff:#7c3aed',
        textColor: '#fef08a',
        borderColor: '#111827',
        borderWidth: 4,
        padding: 20,
        fontFamily: 'serif',
      ),
      width: 320,
      height: 120,
    ));
    expect(find.text('Pay'), findsOneWidget);
    await golden(tester, 'parity_button_appearance');
  });

  testWidgets('container gradient, gap, padding, textColor, opacity',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartContainer(
        backgroundColor: '#e0f2fe',
        backgroundColorGradient: '180:#e0f2fe:#bae6fd',
        borderColor: '#0369a1',
        borderWidth: 3,
        gap: 16,
        padding: 16,
        textColor: '#7c2d12',
        children: [
          SmartLabel(textSource: 'First', height: 40),
          SmartLabel(textSource: 'Second', height: 40),
        ],
      ),
      width: 320,
      height: 220,
    ));
    expect(find.text('First'), findsOneWidget);
    await golden(tester, 'parity_container_appearance');
  });

  testWidgets('container layerPopup draws dim backdrop',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartContainer(
        layerPopup: true,
        backgroundColor: '#ffffff',
        children: [SmartLabel(textSource: 'Popup', height: 60)],
      ),
      width: 320,
      height: 200,
    ));
    expect(find.text('Popup'), findsOneWidget);
    expect(find.byType(BackdropFilter), findsOneWidget);
    await golden(tester, 'parity_container_layer_popup');
  });

  testWidgets('table listed column header/align/colour, button visible',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(
      const SmartBinding(rows: <Map<String, Object?>>[
        {'Id': '1', 'Name': 'Tea', 'Price': '2.50', 'Qty': '3'},
        {'Id': '2', 'Name': 'Coffee', 'Price': '3.00', 'Qty': '1'},
      ]),
    );
    await tester.pumpWidget(harness(
      SmartTable(
        tableColumns: 'Name,Price,Qty',
        column1Header: 'Item',
        column2Header: 'Cost',
        column2Align: 'right',
        column2Color: '#b91c1c',
        column3Align: 'center',
        customButton1Label: 'Delete',
        customButton1Visible: false,
        customButton2Label: 'View',
        customButton2Visible: true,
        binding: binding,
      ),
      width: 480,
      height: 260,
    ));
    expect(find.text('Item'), findsOneWidget);
    expect(find.text('Cost'), findsOneWidget);
    expect(find.text('Delete'), findsNothing);
    expect(find.text('View'), findsWidgets);
    await golden(tester, 'parity_table_columns');
  });

  testWidgets('cart customButton3 appearance and placement',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(
      const SmartBinding(rows: <Map<String, Object?>>[
        {
          'Id': '1',
          'Name': 'Tea',
          'Price': 2.5,
          'Quantity': 1,
          'selected': true,
        },
      ]),
    );
    await tester.pumpWidget(harness(
      SmartCart(
        customButton3Label: 'Discount',
        customButton3Visible: true,
        customButton3Fill: '#fef3c7',
        customButton3BorderColor: '#d97706',
        customButton3TextColor: '#92400e',
        customButton3Placement: 'right',
        customButton3Radius: 20,
        onCustomButton3: (Object? value) {},
        binding: binding,
      ),
      width: 720,
      height: 320,
    ));
    await tester.pump();
    expect(find.text('Discount'), findsWidgets);
    await golden(tester, 'parity_cart_custom_button3');
  });

  testWidgets('text placeholder, readonly false editable, displayMode',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartText(placeholder: 'Type here', readonly: false),
      width: 320,
      height: 80,
    ));
    expect(find.text('Type here'), findsOneWidget);
    expect(find.byType(EditableText), findsOneWidget);

    await tester.pumpWidget(harness(
      const SmartText(
          placeholder: 'Hidden', displayMode: 'display', textSource: 'Shown'),
      width: 320,
      height: 80,
    ));
    expect(find.text('Shown'), findsOneWidget);
    expect(find.byType(EditableText), findsNothing);
    await golden(tester, 'parity_text_display_mode');
  });

  testWidgets('search/selector/lookup placeholder beats label fallback',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartSearch(label: 'Find', placeholder: 'Search products'),
      width: 320,
      height: 80,
    ));
    expect(find.text('Search products'), findsOneWidget);

    final SmartBindingController selectorBinding = SmartBindingController(
      const SmartBinding(options: <SmartOption>[
        SmartOption(value: 'a', label: 'Alpha'),
      ]),
    );
    await tester.pumpWidget(harness(
      SmartSelector(
          label: 'Pick', placeholder: 'Choose one', binding: selectorBinding),
      width: 320,
      height: 80,
    ));
    expect(find.text('Choose one'), findsOneWidget);

    await tester.pumpWidget(harness(
      const SmartLookup(label: 'Customer', placeholder: 'Find customer'),
      width: 320,
      height: 80,
    ));
    expect(find.text('Find customer'), findsOneWidget);
    await golden(tester, 'parity_lookup_placeholder');
  });

  testWidgets('tabs appearance: textColor, borderWidth, padding',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartTabs(
        tabs: ['One', 'Two'],
        textColor: '#7c2d12',
        borderColor: '#9a3412',
        borderWidth: 3,
        padding: 18,
        fontFamily: 'mono',
      ),
      width: 420,
      height: 100,
    ));
    expect(find.text('One'), findsOneWidget);
    await golden(tester, 'parity_tabs_appearance');
  });

  testWidgets('label borderWidth and image appearance props accepted',
      (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartLabel(
          textSource: 'Bordered', borderColor: '#111827', borderWidth: 5),
      width: 320,
      height: 80,
    ));
    await golden(tester, 'parity_label_border');

    await tester.pumpWidget(harness(
      const SmartImage(
        textSource: 'Photo',
        borderColor: '#111827',
        borderWidth: 6,
        opacity: 60,
        padding: 12,
      ),
      width: 320,
      height: 220,
    ));
    expect(find.text('Photo'), findsOneWidget);
    await golden(tester, 'parity_image_appearance');
  });

  testWidgets('table column 10 header/source/align/colour (listed)',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController(
      const SmartBinding(rows: <Map<String, Object?>>[
        {
          'Id': '1', 'A': 'a', 'B': 'b', 'C': 'c', 'D': 'd', 'E': 'e',
          'F': 'f', 'G': 'g', 'H': 'h', 'I': 'i', 'J': 'j',
        },
      ]),
    );
    await tester.pumpWidget(harness(
      SmartTable(
        tableColumns: 'A,B,C,D,E,F,G,H,I,J',
        column10Header: 'Tenth',
        column10Source: '="ten"',
        column10Align: 'right',
        column10Color: '#b91c1c',
        binding: binding,
      ),
      width: 900,
      height: 260,
    ));
    expect(find.text('Tenth'), findsOneWidget);
    expect(find.text('ten'), findsOneWidget);
  });

  testWidgets('label value in text priority', (WidgetTester tester) async {
    await tester.pumpWidget(harness(
      const SmartLabel(value: 'From value', label: 'From label'),
      width: 320,
      height: 80,
    ));
    expect(find.text('From value'), findsOneWidget);
    await tester.pumpWidget(harness(
      const SmartLabel(
          defaultValue: 'From default', value: 'From value'),
      width: 320,
      height: 80,
    ));
    expect(find.text('From default'), findsOneWidget);
  });
}
