// Golden + behaviour tests for the first five rendered smart components:
// smart_container, smart_label, smart_button, smart_textbox, smart_toggle.
// Sizes are the component.json default footprints where practical.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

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

void main() {
  group('smart_container', () {
    testWidgets('default with children', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartContainer(children: [
          SizedBox(height: 40, child: SmartLabel(textSource: 'Title')),
          SizedBox(height: 48, child: SmartButton(label: 'Pay')),
        ]),
        width: 320,
        height: 200,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_container_default.png'));
    });

    testWidgets('background, border, radius, shadow',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartContainer(
          backgroundColor: '#f5f5f7',
          borderColor: '#d2dbe5',
          radius: 16,
          shadow: 'medium',
          children: [
            SizedBox(height: 40, child: SmartLabel(textSource: 'Inside')),
          ],
        ),
        width: 320,
        height: 200,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_container_styled.png'));
    });
  });

  group('smart_label', () {
    testWidgets('default', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartLabel(textSource: 'Product Name'),
        width: 260,
        height: 40,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_label_default.png'));
    });

    testWidgets('centred, bold, background and border',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartLabel(
          textSource: 'Total',
          labelAlignment: 'center',
          headerBold: true,
          backgroundColor: '#eef4ff',
          borderColor: '#007aff',
          labelColor: '#007aff',
          textSize: 20,
        ),
        width: 260,
        height: 40,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_label_styled.png'));
    });

    testWidgets('defaultValue when textSource empty',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartLabel(defaultValue: 'Fallback'),
        width: 260,
        height: 40,
      ));
      expect(find.text('Fallback'), findsOneWidget);
    });
  });

  group('smart_button', () {
    testWidgets('default', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(label: 'Pay'),
        width: 180,
        height: 48,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_default.png'));
    });

    testWidgets('centred, bold, custom colour and shadow',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(
          label: 'Start Order',
          labelAlignment: 'center',
          headerBold: true,
          backgroundColor: '#16a34a',
          radius: 24,
          shadow: 'small',
          textSize: 18,
        ),
        width: 220,
        height: 56,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_styled.png'));
    });

    testWidgets('disabled look', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(label: 'Pay', disabled: true),
        width: 180,
        height: 48,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_disabled.png'));
    });

    testWidgets('click fires, disabled does not', (WidgetTester tester) async {
      int clicks = 0;
      await tester.pumpWidget(harness(
        SmartButton(label: 'Pay', onClick: (_) => clicks++),
        width: 180,
        height: 48,
      ));
      await tester.tap(find.byType(SmartButton));
      expect(clicks, 1);

      await tester.pumpWidget(harness(
        SmartButton(label: 'Pay', disabled: true, onClick: (_) => clicks++),
        width: 180,
        height: 48,
      ));
      await tester.tap(find.byType(SmartButton));
      expect(clicks, 1);
    });
  });

  group('smart_textbox', () {
    testWidgets('default caption and value', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTextbox(label: 'Name', textSource: 'Jane Smith'),
        width: 360,
        height: 46,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_textbox_default.png'));
    });

    testWidgets('bold value, custom colours', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartTextbox(
          label: 'Total',
          textSource: '£12.50',
          headerBold: true,
          backgroundColor: '#1d1d1f',
          labelColor: '#ffffff',
          headerBodyColor: '#f5f5f7',
          radius: 12,
          shadow: 'small',
        ),
        width: 360,
        height: 46,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_textbox_styled.png'));
    });
  });

  group('smart_toggle', () {
    testWidgets('off by default', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartToggle(),
        width: 64,
        height: 40,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_toggle_off.png'));
    });

    testWidgets('on with defaultCheck', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartToggle(defaultCheck: true),
        width: 64,
        height: 40,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_toggle_on.png'));
    });

    testWidgets('tap flips and fires change then click',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      await tester.pumpWidget(harness(
        SmartToggle(
          onChange: (Object? value) => events.add('change:$value'),
          onClick: (Object? value) => events.add('click:$value'),
        ),
        width: 64,
        height: 40,
      ));
      await tester.tap(find.byType(SmartToggle));
      await tester.pump(const Duration(milliseconds: 250));
      expect(events, <Object?>['change:true', 'click:true']);
      await tester.tap(find.byType(SmartToggle));
      await tester.pump(const Duration(milliseconds: 250));
      expect(events, <Object?>[
        'change:true',
        'click:true',
        'change:false',
        'click:false'
      ]);
    });
  });

  group('smart_button icon and shape masks', () {
    testWidgets('library icon before label (unset alignment)',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(label: 'Pay', shapeId: 'credit-card'),
        width: 220,
        height: 56,
      ));
      expect(find.byType(SmartIconGlyph), findsOneWidget);
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_icon.png'));
    });

    testWidgets('icon far right when labelAlignment left',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(
            label: 'Start Order',
            shapeId: 'arrow-right',
            labelAlignment: 'left'),
        width: 260,
        height: 56,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_icon_far_right.png'));
    });

    testWidgets('icon only, centred', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(shapeId: 'house'),
        width: 64,
        height: 64,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_icon_only.png'));
    });

    testWidgets('icon above label, underline bar',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(
          label: 'All',
          shapeId: 'layout-grid',
          iconPlacement: 'top',
          underlineColor: '#007aff',
          backgroundColor: '#f5f5f7',
          labelColor: '#1d1d1f',
        ),
        width: 120,
        height: 84,
      ));
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_button_icon_top_underline.png'));
    });

    for (final String shape in const [
      'shape:triangle',
      'shape:circle',
      'shape:star',
      'shape:arrow-right',
      'shape:line',
      'shape:document',
    ]) {
      testWidgets('shape mask $shape', (WidgetTester tester) async {
        await tester.pumpWidget(harness(
          SmartButton(label: 'Go', shapeId: shape, labelAlignment: 'center'),
          width: 200,
          height: 100,
        ));
        await expectLater(
            find.byKey(const ValueKey<String>('golden')),
            matchesGoldenFile(
                'goldens/smart_button_${shape.replaceAll(':', '_').replaceAll('-', '_')}.png'));
      });
    }

    testWidgets('working spinner replaces icon', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartButton(label: 'Paying', shapeId: 'credit-card', working: true),
        width: 220,
        height: 56,
      ));
      expect(find.byType(SmartIconGlyph), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 100));
    });

    testWidgets('every library icon and shape is known',
        (WidgetTester tester) async {
      expect(smartIcons.length, 104);
      expect(smartShapes.length, 22);
      for (final String shapeId in smartShapes.keys) {
        expect(smartShapeMask(shapeId, const Size(200, 100)) == null,
            const ['shape:rectangle', 'shape:round-rectangle', 'shape:oval']
                .contains(shapeId),
            reason: shapeId);
      }
    });
  });

  group('smart_multipage', () {
    testWidgets('segmented tabs, open page fills area',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      await tester.pumpWidget(harness(
        SmartMultipage(
          onChange: (Object? value) => events.add(value),
          pages: const [
            SmartMultipagePage(
              pageKey: 'one',
              label: 'One',
              child: SmartContainer(children: [
                SizedBox(height: 40, child: SmartLabel(textSource: 'First')),
              ]),
            ),
            SmartMultipagePage(
              pageKey: 'two',
              label: 'Two',
              child: SmartContainer(children: [
                SizedBox(height: 40, child: SmartLabel(textSource: 'Second')),
              ]),
            ),
          ],
        ),
        width: 420,
        height: 320,
      ));
      expect(find.text('First'), findsOneWidget);
      expect(find.text('Second'), findsNothing);
      await expectLater(find.byKey(const ValueKey<String>('golden')),
          matchesGoldenFile('goldens/smart_multipage_segmented.png'));
      await tester.tap(find.text('Two'));
      await tester.pump();
      expect(find.text('Second'), findsOneWidget);
      expect(events, <Object?>['two']);
    });
  });
}
