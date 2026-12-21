// Golden + behaviour tests for batch A: smart_icon, smart_text,
// smart_image, smart_qr, smart_video, smart_id_card.
// Sizes are the component.json default footprints where practical.
import 'dart:convert';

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

Future<void> precacheTestImage(WidgetTester tester, Finder finder) async {
  await tester.runAsync(() async {
    await precacheImage(
      MemoryImage(base64Decode(testImage.split(',').last)),
      tester.element(finder.first),
    );
  });
  await tester.pump();
}

// 32x32 two-tone PNG (blue/green diagonal), so image fit is visible.
const String testImage =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAjklEQVR4nLXNxw2AMBQEURdFM7RCg5QFlkAEhx93pTm/KWU7uFH1ZV+Jg6oTB5fOGjw6ZfDV8YNGBw96HTkY6rDBTMcMBB0wkPXsQNVTA4seHxj14MCuRwYu3T3w6r5BQHcMYrp1ENZNg4yuD5K6Msjr0gCiTwcofTwA6oMBVm8HcP03YOjvgKTfA55eOwFm05ycDDbh4AAAAABJRU5ErkJggg==';

void main() {
  group('smart_icon', () {
    testWidgets('default house fallback', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartIcon(), width: 64, height: 64));
      expect(find.bySemanticsLabel('Home icon'), findsOneWidget);
      await golden(tester, 'smart_icon_default');
    });

    testWidgets('picked icon, colours, border, radius, shadow',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartIcon(
          iconId: 'credit-card',
          iconFillColor: '#16a34a',
          backgroundColor: '#eef4ff',
          borderColor: '#007aff',
          radius: 16,
          shadow: 'medium',
        ),
        width: 64,
        height: 64,
      ));
      await golden(tester, 'smart_icon_styled');
    });

    testWidgets('shape glyph and outline shape', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const Row(children: [
          SizedBox(
              width: 64, height: 64, child: SmartIcon(iconId: 'shape:star')),
          SizedBox(
              width: 64,
              height: 64,
              child: SmartIcon(
                  iconId: 'shape:arrow-line', iconFillColor: '#ff3b30')),
          SizedBox(width: 64, height: 64, child: SmartIcon(iconId: 'paypal')),
        ]),
        width: 192,
        height: 64,
      ));
      await tester.runAsync(() async {
        await precacheImage(
          const AssetImage('assets/paypal.png', package: 'smart_widgets'),
          tester.element(find.byType(SmartIcon).first),
        );
      });
      await tester.pump();
      expect(find.bySemanticsLabel('Five-point star icon'), findsOneWidget);
      expect(find.bySemanticsLabel('PayPal icon'), findsOneWidget);
      await golden(tester, 'smart_icon_shapes_paypal');
    });

    testWidgets('bound value overrides icon, tap fires, disabled blocks',
        (WidgetTester tester) async {
      final List<Object?> taps = <Object?>[];
      final SmartBindingController binding = SmartBindingController(
        SmartBinding(
          value: 'credit-card',
          onTap: (Object? value) async => taps.add(value),
        ),
      );
      await tester.pumpWidget(harness(
        SmartIcon(iconId: 'house', binding: binding),
        width: 64,
        height: 64,
      ));
      await tester.tap(find.byType(SmartIcon));
      expect(taps, <Object?>['credit-card']);
      binding
          .update((SmartBinding current) => current.copyWith(disabled: true));
      await tester.pump();
      await tester.tap(find.byType(SmartIcon));
      expect(taps, hasLength(1));
    });
  });

  group('smart_text', () {
    testWidgets('default placeholder input', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartText(label: 'Name'),
        width: 260,
        height: 48,
      ));
      expect(find.text('Name'), findsOneWidget);
      await golden(tester, 'smart_text_default');
    });

    testWidgets('value, centred, styled', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartText(
          label: 'Total',
          defaultValue: '12.50',
          labelAlignment: 'center',
          backgroundColor: '#eef4ff',
          borderColor: '#007aff',
          radius: 16,
          shadow: 'small',
          textSize: 18,
        ),
        width: 260,
        height: 48,
      ));
      await golden(tester, 'smart_text_styled');
    });

    testWidgets('data-bound display text', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartText(textSource: 'Jane Smith', headerBold: true),
        width: 260,
        height: 48,
      ));
      expect(find.byType(EditableText), findsNothing);
      await golden(tester, 'smart_text_display');
    });

    testWidgets('masked and multiline', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const Column(children: [
          SizedBox(
            height: 48,
            child:
                SmartText(label: 'PIN', defaultValue: '1234', maskInput: true),
          ),
          SizedBox(height: 12),
          SizedBox(
            height: 96,
            child: SmartText(
                label: 'Notes', defaultValue: 'Line one', inputRows: 3),
          ),
        ]),
        width: 260,
        height: 156,
      ));
      expect(find.text('••••'), findsOneWidget);
      await golden(tester, 'smart_text_masked_multiline');
    });

    testWidgets('mandatory missing state', (WidgetTester tester) async {
      final SmartBindingController binding =
          SmartBindingController(const SmartBinding(error: 'Name is required'));
      await tester.pumpWidget(harness(
        SmartText(label: 'Name', mandatory: true, binding: binding),
        width: 260,
        height: 48,
      ));
      expect(find.text('*'), findsOneWidget);
      await golden(tester, 'smart_text_mandatory_missing');
    });

    testWidgets('typing fires bound and saved change',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      final SmartBindingController binding = SmartBindingController(
        SmartBinding(
            onChange: (Object? value) async => events.add('bound:$value')),
      );
      await tester.pumpWidget(harness(
        SmartText(
          label: 'Name',
          binding: binding,
          onChange: (Object? value) => events.add('saved:$value'),
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(EditableText));
      await tester.pump();
      // ignore: avoid_print
      print(
          'DEBUG focus=${tester.widget<EditableText>(find.byType(EditableText)).focusNode.hasFocus} size=${tester.getSize(find.byType(EditableText))}');
      await tester.enterText(find.byType(EditableText), 'Jane');
      // ignore: avoid_print
      print(
          'DEBUG events=$events controller=${tester.widget<EditableText>(find.byType(EditableText)).controller.text}');
      expect(events, contains('bound:Jane'));
      expect(events, contains('saved:Jane'));
    });

    testWidgets('readonly binding is not editable',
        (WidgetTester tester) async {
      final SmartBindingController binding = SmartBindingController(
        SmartBinding(
          value: 'Jane',
          readonly: true,
          onChange: (Object? value) async {},
        ),
      );
      await tester.pumpWidget(harness(
        SmartText(label: 'Name', binding: binding),
        width: 260,
        height: 48,
      ));
      expect(find.byType(EditableText), findsNothing);
      expect(find.text('Jane'), findsOneWidget);
    });
  });

  group('smart_image', () {
    testWidgets('no image stripes, caption and badge',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartImage(textSource: 'Product Name', badgeText: 'New'),
        width: 320,
        height: 300,
      ));
      expect(find.text('Product Name'), findsOneWidget);
      expect(find.text('New'), findsOneWidget);
      await golden(tester, 'smart_image_empty');
    });

    testWidgets('data image cover, caption below', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartImage(
          imageSource: testImage,
          textSource: 'Photo',
          badgeText: '£12',
          badgeAlignment: 'image-bottom-right',
          radius: 16,
          shadow: 'medium',
        ),
        width: 320,
        height: 300,
      ));
      await precacheTestImage(tester, find.byType(SmartImage));
      await golden(tester, 'smart_image_photo');
    });

    testWidgets('image left, caption beside', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartImage(
          imageSource: testImage,
          textSource: 'Side photo',
          imagePlacement: 'left',
          imageWidth: 120,
          headerBold: true,
        ),
        width: 320,
        height: 160,
      ));
      await precacheTestImage(tester, find.byType(SmartImage));
      await golden(tester, 'smart_image_left');
    });

    testWidgets('upload buttons, remove fires change, tap fires',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      final SmartBindingController binding = SmartBindingController(
        SmartBinding(onTap: (Object? value) async => events.add('tap')),
      );
      await tester.pumpWidget(harness(
        SmartImage(
          imageSource: testImage,
          textSource: 'Photo',
          allowImageUpload: true,
          binding: binding,
          onChange: (Object? value) => events.add('change:$value'),
        ),
        width: 320,
        height: 300,
      ));
      expect(find.bySemanticsLabel('Change photo'), findsOneWidget);
      expect(find.bySemanticsLabel('Remove photo'), findsOneWidget);
      await tester.tap(find.bySemanticsLabel('Remove photo'));
      expect(events, contains('change:'));
    });

    testWidgets(
        'short frame: typed imageHeight shrinks, no overflow '
        '(customer_display Custom variant)', (WidgetTester tester) async {
      // Web flex 0 1 <imageHeight>px minHeight 0 + caption: a 180px
      // frame with imageHeight 220 + 44px caption must shrink the
      // picture, never RenderFlex-overflow.
      await tester.pumpWidget(harness(
        const SmartImage(
          imageSource: testImage,
          textSource: 'Customer display photo',
          imageHeight: 220,
        ),
        width: 320,
        height: 180,
      ));
      await precacheTestImage(tester, find.byType(SmartImage));
      expect(tester.takeException(), isNull);
      expect(find.text('Customer display photo'), findsOneWidget);
      await golden(tester, 'smart_image_short_frame');
    });

    testWidgets('bound record field image and caption',
        (WidgetTester tester) async {
      final SmartBindingController binding = SmartBindingController(
        const SmartBinding(record: <String, Object?>{
          'Name': 'Record photo',
          'Photo': testImage,
        }),
      );
      await tester.pumpWidget(harness(
        SmartImage(
          imageSource: '@Photo',
          textSource: '@Name',
          binding: binding,
        ),
        width: 320,
        height: 300,
      ));
      await tester.pump();
      expect(find.text('Record photo'), findsOneWidget);
    });
  });

  group('smart_qr', () {
    test('encoder matches the web qrEncode matrix for HELLO', () {
      final List<String> rows = smartQrMatrix('HELLO')
          .map((List<bool> row) =>
              row.map((bool cell) => cell ? '#' : '.').join())
          .toList();
      expect(rows, <String>[
        '#######.#..#..#######',
        '#.....#.####..#.....#',
        '#.###.#...#.#.#.###.#',
        '#.###.#.#.#.#.#.###.#',
        '#.###.#....#..#.###.#',
        '#.....#....##.#.....#',
        '#######.#.#.#.#######',
        '........#..##........',
        '#.##.###.#.##.#..#.##',
        '.##.##.#.######..##..',
        '#...#.#..#.#.......##',
        '#.##...#...#..####.#.',
        '.#.######...#..#..#.#',
        '........####..#...#.#',
        '#######.#..##..#.....',
        '#.....#.#.#....#####.',
        '#.###.#.....######.##',
        '#.###.#.#.##..#.####.',
        '#.###.#.##..#.##..#..',
        '#.....#...#..#.##...#',
        '#######.#.#..#.#.....',
      ]);
    });

    test('encoder versions and too-long text', () {
      expect(smartQrMatrix('https://example.com/pay/123'), hasLength(29));
      expect(() => smartQrMatrix('x' * 3000), throwsArgumentError);
    });

    testWidgets('default with caption', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartQr(
          textSource: 'https://example.com/pay/123',
          label: 'Pay here',
        ),
        width: 220,
        height: 250,
      ));
      expect(find.bySemanticsLabel('Pay here'), findsOneWidget);
      await golden(tester, 'smart_qr_default');
    });

    testWidgets('styled colours, border, radius', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartQr(
          textSource: 'HELLO',
          labelColor: '#007aff',
          backgroundColor: '#eef4ff',
          borderColor: '#007aff',
          radius: 16,
          shadow: 'small',
        ),
        width: 220,
        height: 220,
      ));
      await golden(tester, 'smart_qr_styled');
    });

    testWidgets('empty is hidden, bound value encodes',
        (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartQr(), width: 220, height: 250));
      expect(find.byType(CustomPaint), findsNothing);
      final SmartBindingController binding = SmartBindingController(
          const SmartBinding(value: 'HELLO', displayText: null));
      await tester.pumpWidget(harness(
        SmartQr(label: 'Code', binding: binding),
        width: 220,
        height: 250,
      ));
      expect(find.bySemanticsLabel('Code'), findsOneWidget);
    });
  });

  group('smart_video', () {
    test('video list parsing matches web videoList', () {
      expect(
        smartVideoList(
            'https://example.com/a.mp4; /media/b.mp4\nnot a url; ftp://x/y'),
        <String>['https://example.com/a.mp4', '/media/b.mp4'],
      );
      expect(smartVideoList(''), isEmpty);
      expect(smartVideoList(null), isEmpty);
    });

    testWidgets('source surface', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartVideo(
          imageSource: 'https://example.com/promo.mp4',
          radius: 16,
          shadow: 'medium',
        ),
        width: 480,
        height: 270,
      ));
      await golden(tester, 'smart_video_default');
    });

    testWidgets('empty is hidden, tap fires current video',
        (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartVideo(), width: 480, height: 270));
      expect(find.bySemanticsLabel('Video'), findsNothing);
      final List<Object?> taps = <Object?>[];
      final SmartBindingController binding = SmartBindingController(
        SmartBinding(onTap: (Object? value) async => taps.add(value)),
      );
      await tester.pumpWidget(harness(
        SmartVideo(
          imageSource: 'https://example.com/a.mp4;https://example.com/b.mp4',
          binding: binding,
        ),
        width: 480,
        height: 270,
      ));
      await tester.tap(find.byType(SmartVideo));
      expect(taps, <Object?>['https://example.com/a.mp4']);
    });
  });

  group('smart_id_card', () {
    SmartBindingController rowsBinding() => SmartBindingController(
          const SmartBinding(rows: <Map<String, Object?>?>[
            <String, Object?>{
              'Id': 1,
              'Name': 'Jane Smith',
              'Phone': '07123 456789',
              'Email': 'jane@example.com',
              'City': 'London',
            },
            <String, Object?>{
              'Id': 2,
              'Name': 'Tom Brown',
              'Phone': '07987 654321',
              'Email': 'tom@example.com',
              'City': 'Leeds',
            },
            <String, Object?>{
              'Id': 3,
              'Name': 'Aisha Khan',
              'Phone': '07000 111222',
              'Email': 'aisha@example.com',
              'City': 'Bristol',
            },
          ]),
        );

    testWidgets('cards with initials and fields', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartIdCard(
          binding: rowsBinding(),
          textSource: '@Name',
          field1Label: 'Phone',
          field1Source: '@Phone',
          field2Label: 'Email',
          field2Source: '@Email',
          field3Label: 'City',
          field3Source: '@City',
          headerBold: true,
        ),
        width: 720,
        height: 420,
      ));
      expect(find.text('Jane Smith'), findsOneWidget);
      expect(find.text('JS'), findsOneWidget);
      expect(find.text('07123 456789'), findsOneWidget);
      await golden(tester, 'smart_id_card_default');
    });

    testWidgets('long role value wraps instead of clipping to one line',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartIdCard(
          binding: SmartBindingController(
              const SmartBinding(rows: <Map<String, Object?>?>[
            <String, Object?>{
              'Id': 1,
              'Name': 'Jane Smith',
              'Role': 'Senior Manager and Duty Supervisor',
            },
          ])),
          textSource: '@Name',
          cardsPerRow: 1,
          cardsPerColumn: 1,
          field1Label: 'Role',
          field1Source: '@Role',
        ),
        width: 360,
        height: 200,
      ));
      final Text role =
          tester.widget<Text>(find.text('Senior Manager and Duty Supervisor'));
      expect(role.softWrap, isTrue);
      expect(role.maxLines, isNull);
      expect(
          tester
              .getSize(find.text('Senior Manager and Duty Supervisor'))
              .height,
          greaterThan(30));
    });

    testWidgets('empty grid', (WidgetTester tester) async {
      await tester
          .pumpWidget(harness(const SmartIdCard(), width: 720, height: 420));
      expect(find.text('Nothing to show yet'), findsOneWidget);
      await golden(tester, 'smart_id_card_empty');
    });

    testWidgets('stacked fields, two columns, photo',
        (WidgetTester tester) async {
      final SmartBindingController binding = SmartBindingController(
        const SmartBinding(rows: <Map<String, Object?>?>[
          <String, Object?>{
            'Id': 1,
            'Name': 'Jane Smith',
            'Phone': '07123 456789',
            'Email': 'jane@example.com',
            'Photo': testImage,
          },
        ]),
      );
      await tester.pumpWidget(harness(
        SmartIdCard(
          binding: binding,
          textSource: '@Name',
          imageSource: '@Photo',
          cardsPerRow: 1,
          cardsPerColumn: 1,
          idCardFieldLayout: 'stacked',
          idCardFieldColumns: 2,
          field1Label: 'Phone',
          field1Source: '@Phone',
          field2Label: 'Email',
          field2Source: '@Email',
          headerBold: true,
        ),
        width: 720,
        height: 420,
      ));
      await precacheTestImage(tester, find.byType(SmartIdCard));
      await golden(tester, 'smart_id_card_stacked');
    });

    testWidgets('selection fires change and click, empty field skipped',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      await tester.pumpWidget(harness(
        SmartIdCard(
          binding: rowsBinding(),
          textSource: '@Name',
          selectionMode: 'single',
          selectedCardColor: '#e7f1ff',
          field1Label: 'Phone',
          field1Source: '@Phone',
          field2Label: 'Missing',
          field2Source: '@Missing',
          onChange: (Object? value) => events.add('change'),
          onClick: (Object? value) => events.add('click'),
        ),
        width: 720,
        height: 420,
      ));
      expect(find.text('Missing'), findsNothing);
      await tester.tap(find.text('Tom Brown'));
      await tester.pump();
      expect(events, <Object?>['change', 'click']);
    });
  });
}
