// Page layout against the published web page (ResponsivePageCanvas,
// nestedCanvasStyle, TemplatePageRuntimeLayout, useFormFactor).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'package:smart_widgets/src/smart_page_layout.dart' show canvasScale;

const Key leaf = ValueKey<String>('leaf');

Future<void> show(WidgetTester tester, Size screen, Widget page) async {
  tester.view.physicalSize = screen;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(home: SizedBox.expand(child: page)));
}

Widget canvas({VoidCallback? onTap}) => SmartPageCanvas(
      canvasWidth: 1920,
      canvasHeight: 1080,
      canvasFillColor: '#112233',
      children: <Widget>[
        Positioned(
          left: 1000,
          top: 500,
          width: 800,
          height: 400,
          child: SmartContainerCanvas(
            width: 800,
            height: 400,
            children: <Widget>[
              Positioned(
                left: 600,
                top: 200,
                width: 100,
                height: 50,
                child: GestureDetector(
                  key: leaf,
                  behavior: HitTestBehavior.opaque,
                  onTap: onTap,
                ),
              ),
            ],
          ),
        ),
      ],
    );

void main() {
  testWidgets('same size: saved places, nested inside the parent',
      (WidgetTester tester) async {
    await show(tester, const Size(1920, 1080), canvas());
    expect(tester.getRect(find.byKey(leaf)),
        const Rect.fromLTWH(1600, 700, 100, 50));
  });

  testWidgets('smaller screen: everything shrinks evenly, nothing is cut',
      (WidgetTester tester) async {
    int taps = 0;
    await show(tester, const Size(960, 540), canvas(onTap: () => taps++));
    expect(tester.getRect(find.byKey(leaf)),
        const Rect.fromLTWH(800, 350, 50, 25));
    await tester.tap(find.byKey(leaf));
    expect(taps, 1);
  });

  testWidgets('wide screen: even scale, spare width shared left and right',
      (WidgetTester tester) async {
    await show(tester, const Size(2400, 1080), canvas());
    expect(tester.getRect(find.byKey(leaf)),
        const Rect.fromLTWH(1840, 700, 100, 50));
  });

  testWidgets('long page: fits the width and scrolls',
      (WidgetTester tester) async {
    await show(
      tester,
      const Size(400, 300),
      const SmartPageCanvas(
        canvasWidth: 400,
        canvasHeight: 2000,
        children: <Widget>[
          Positioned(
              left: 0, top: 1900, width: 50, height: 50, child: SizedBox(key: leaf)),
        ],
      ),
    );
    await tester.drag(find.byType(SmartPageCanvas), const Offset(0, -5000));
    await tester.pumpAndSettle();
    expect(tester.getRect(find.byKey(leaf)).top, 200);
  });

  test('a narrow window leaves room for the scrollbar the page starts with',
      () {
    double shown(double width, double bar) =>
        1920 *
        canvasScale(
          canvasWidth: 1920,
          canvasHeight: 1080,
          availableWidth: width,
          availableHeight: 900,
          scrollbar: bar,
        ).scale;
    // Measured in the published app in a desktop browser.
    expect(shown(390, 15), closeTo(373.33, .01));
    expect(shown(500, 15), closeTo(483.56, .01));
    expect(shown(600, 15), closeTo(584.89, .01));
    // A phone draws its bar over the page.
    expect(shown(390, 0), closeTo(389.33, .01));
  });

  testWidgets('each screen size shows its own layout',
      (WidgetTester tester) async {
    final Widget page = SmartPageVariants(variants: <SmartPageVariant>[
      SmartPageVariant(variant: 'Desktop', builder: (_) => const Text('D')),
      SmartPageVariant(variant: 'Tablet', builder: (_) => const Text('T')),
      SmartPageVariant(variant: 'Mobile', builder: (_) => const Text('M')),
      SmartPageVariant(
          variant: 'Custom',
          customMinWidth: 1500,
          customMaxWidth: 1600,
          builder: (_) => const Text('C')),
    ]);
    for (final (Size size, String text) in <(Size, String)>[
      (const Size(1280, 800), 'D'),
      (const Size(800, 1000), 'T'),
      (const Size(390, 844), 'M'),
      (const Size(900, 400), 'M'),
      (const Size(1550, 900), 'C'),
    ]) {
      await show(tester, size, page);
      expect(find.text(text), findsOneWidget, reason: '$size');
    }
  });

  testWidgets('template: main 2/3, sidebar 1/3, 14px apart',
      (WidgetTester tester) async {
    await show(
      tester,
      const Size(1214, 800),
      const SmartTemplatePage(
        template: 'main-sidebar',
        children: <SmartFlowBox>[
          SmartFlowBox(height: 40, child: SizedBox(key: ValueKey<String>('a'))),
          SmartFlowBox(height: 60, child: SizedBox(key: ValueKey<String>('b'))),
          SmartFlowBox(region: 'sidebar', height: 30, child: SizedBox(key: leaf)),
        ],
      ),
    );
    expect(tester.getRect(find.byKey(const ValueKey<String>('b'))),
        const Rect.fromLTWH(30, 80, 760, 60));
    expect(tester.getRect(find.byKey(leaf)),
        const Rect.fromLTWH(804, 26, 380, 30));
  });
}
