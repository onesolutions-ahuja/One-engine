// Golden + behaviour tests for batch B input components:
// smart_selector, smart_lookup, smart_search, smart_keyboard,
// smart_numpad. Sizes are the component.json default footprints.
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

/// For open dropdown/menu goldens: the panel lives in the overlay,
/// so capture the whole scaffold with the control near the top.
Widget overlayHarness(Widget child,
    {required double width, required double height}) {
  // Boundary outside MaterialApp: dropdown/menu panels live in the
  // Navigator overlay, above the Scaffold.
  return RepaintBoundary(
    key: const ValueKey<String>('golden'),
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Scaffold(
        backgroundColor: Colors.white,
        body: Padding(
          padding: const EdgeInsets.all(16),
          child: SizedBox(width: width, height: height, child: child),
        ),
      ),
    ),
  );
}

Future<void> golden(WidgetTester tester, String name) async {
  await expectGolden(
      find.byKey(const ValueKey<String>('golden')), 'goldens/$name.png');
}

Future<void> scaffoldGolden(WidgetTester tester, String name) =>
    golden(tester, name);

/// Tap the field first so focus + text input settle, then type.
Future<void> typeText(WidgetTester tester, String text) async {
  await tester.tap(find.byType(EditableText));
  await tester.pump();
  await tester.enterText(find.byType(EditableText), text);
  await tester.pump();
}

const List<SmartOption> categories = <SmartOption>[
  SmartOption(value: 'food', label: 'Food'),
  SmartOption(value: 'drink', label: 'Drink'),
  SmartOption(value: 'snacks', label: 'Snacks'),
];

const List<SmartOption> fruits = <SmartOption>[
  SmartOption(value: 1, label: 'Apple'),
  SmartOption(value: 2, label: 'Apricot'),
  SmartOption(value: 3, label: 'Banana'),
];

void main() {
  group('smart_selector goldens', () {
    testWidgets('default placeholder, nothing pre-selected',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Category',
          binding:
              SmartBindingController(const SmartBinding(options: categories)),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Category'), findsOneWidget);
      await golden(tester, 'smart_selector_default');
    });

    testWidgets('choices typed on the component', (WidgetTester tester) async {
      Object? picked;
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Pay by',
          options: const <Object?>['Cash', 'Card'],
          onChange: (Object? value) => picked = value,
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Pay by'), findsOneWidget);
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Cash'), findsOneWidget);
      await tester.tap(find.text('Card'));
      await tester.pump();
      expect((picked as Map)['value'], 'Card');
      expect(find.text('Card'), findsOneWidget);
    });

    testWidgets('selected value', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Category',
          binding: SmartBindingController(
              const SmartBinding(options: categories, value: 'drink')),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Drink'), findsOneWidget);
      await golden(tester, 'smart_selector_selected');
    });

    testWidgets('open dropdown', (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Category',
          binding: SmartBindingController(
              const SmartBinding(options: categories, value: 'drink')),
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Food'), findsOneWidget);
      expect(find.text('Snacks'), findsOneWidget);
      await scaffoldGolden(tester, 'smart_selector_open');
    });

    testWidgets('multi closed with count', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Categories',
          selectorMultiSelect: true,
          binding: SmartBindingController(
              const SmartBinding(options: categories, value: 'food;snacks')),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Categories (2)'), findsOneWidget);
      await golden(tester, 'smart_selector_multi');
    });

    testWidgets('multi open panel', (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Categories',
          selectorMultiSelect: true,
          binding: SmartBindingController(
              const SmartBinding(options: categories, value: 'food;snacks')),
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Select all'), findsOneWidget);
      expect(find.text('Clear'), findsOneWidget);
      await scaffoldGolden(tester, 'smart_selector_multi_open');
    });

    testWidgets('empty options disabled', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartSelector(label: 'Category'),
        width: 260,
        height: 48,
      ));
      expect(find.text('No options'), findsOneWidget);
      await golden(tester, 'smart_selector_empty');
    });

    testWidgets('disabled and error', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Category',
          binding: SmartBindingController(const SmartBinding(
              options: categories, disabled: true, error: 'Required')),
        ),
        width: 260,
        height: 48,
      ));
      await golden(tester, 'smart_selector_disabled_error');
    });
  });

  group('smart_selector behaviour', () {
    testWidgets('controlled pick fires binding + web payload, host echoes',
        (WidgetTester tester) async {
      final List<Object?> boundChanges = <Object?>[];
      final List<Object?> payloads = <Object?>[];
      late final SmartBindingController binding;
      binding = SmartBindingController(SmartBinding(
        options: categories,
        onChange: (Object? value) async {
          boundChanges.add(value);
          binding.setValue(value);
        },
      ));
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
            label: 'Category', binding: binding, onChange: payloads.add),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.tap(find.text('Snacks'));
      await tester.pump();
      expect(boundChanges, <Object?>['snacks']);
      expect(payloads.single, <String, Object?>{
        'index': 2,
        'value': 'snacks',
        'label': 'Snacks',
        'record': null,
      });
      expect(find.text('Snacks'), findsOneWidget);
      expect(find.text('Food'), findsNothing, reason: 'panel closed');
    });

    testWidgets('controlled without host echo keeps placeholder',
        (WidgetTester tester) async {
      final List<Object?> boundChanges = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Category',
          binding: SmartBindingController(SmartBinding(
            options: categories,
            onChange: (Object? value) async => boundChanges.add(value),
          )),
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.tap(find.text('Food'));
      await tester.pump();
      expect(boundChanges, <Object?>['food']);
      expect(find.text('Category'), findsOneWidget);
      expect(find.text('Food'), findsNothing);
    });

    testWidgets('uncontrolled options-only binding selects locally',
        (WidgetTester tester) async {
      final List<Object?> payloads = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Category',
          binding:
              SmartBindingController(const SmartBinding(options: categories)),
          onChange: payloads.add,
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.tap(find.text('Drink'));
      await tester.pump();
      expect(find.text('Drink'), findsOneWidget);
      expect(payloads.length, 1);
    });

    testWidgets('defaultValue preset matches by label',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSelector(
          label: 'Category',
          defaultValue: 'Drink',
          binding:
              SmartBindingController(const SmartBinding(options: categories)),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Drink'), findsOneWidget);
    });

    testWidgets('keyboard: arrows + enter pick, escape closes',
        (WidgetTester tester) async {
      final List<Object?> payloads = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Category',
          binding:
              SmartBindingController(const SmartBinding(options: categories)),
          onChange: payloads.add,
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(find.text('Drink'), findsOneWidget);
      expect(payloads.length, 1);
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Food'), findsOneWidget);
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pump();
      expect(find.text('Food'), findsNothing);
    });

    testWidgets('multi toggle, search filter, select all, clear',
        (WidgetTester tester) async {
      final List<Object?> payloads = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Categories',
          selectorMultiSelect: true,
          binding:
              SmartBindingController(const SmartBinding(options: categories)),
          onChange: payloads.add,
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      await tester.tap(find.text('Food'));
      await tester.pump();
      await tester.tap(find.text('Snacks'));
      await tester.pump();
      expect(find.text('Categories (2)'), findsOneWidget);
      expect(payloads.last,
          <String, Object?>{'value': 'food;snacks', 'label': 'Food, Snacks'});
      await typeText(tester, 'dri');
      await tester.pump();
      expect(find.text('Drink'), findsOneWidget);
      expect(find.text('Food'), findsNothing);
      await typeText(tester, 'zzz');
      await tester.pump();
      expect(find.text('No matches'), findsOneWidget);
      await typeText(tester, '');
      await tester.pump();
      await tester.tap(find.text('Select all'));
      await tester.pump();
      expect(find.text('Categories (3)'), findsOneWidget);
      await tester.tap(find.text('Clear'));
      await tester.pump();
      expect(find.text('Categories'), findsOneWidget);
      expect(payloads.last, <String, Object?>{'value': '', 'label': ''});
      await tester.tapAt(const Offset(700, 500));
      await tester.pump();
      expect(find.text('Select all'), findsNothing,
          reason: 'outside tap closes');
    });

    testWidgets('lazy list caps at 200 with cut message',
        (WidgetTester tester) async {
      final List<SmartOption> many = List<SmartOption>.generate(500,
          (int index) => SmartOption(value: index, label: 'Option $index'));
      await tester.pumpWidget(overlayHarness(
        SmartSelector(
          label: 'Pick',
          binding: SmartBindingController(SmartBinding(options: many)),
        ),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Only the first 200 of 500 are listed: narrow the list'),
          findsOneWidget);
      expect(find.text('Option 499'), findsNothing,
          reason: 'lazy list does not build far rows');
      expect(find.byType(ListView), findsOneWidget);
    });

    testWidgets('working blocks opening; visible false keeps box',
        (WidgetTester tester) async {
      final SmartBindingController binding = SmartBindingController(
          const SmartBinding(options: categories, working: true));
      await tester.pumpWidget(harness(
        SmartSelector(label: 'Category', binding: binding),
        width: 260,
        height: 48,
      ));
      await tester.tap(find.byType(SmartSelector));
      await tester.pump();
      expect(find.text('Food'), findsNothing);
      binding.update((SmartBinding current) =>
          current.copyWith(working: false, visible: false));
      await tester.pump();
      expect(tester.getSize(find.byType(SmartSelector)), const Size(260, 48));
    });
  });

  group('smart_lookup goldens', () {
    testWidgets('default placeholder', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartLookup(
          label: 'Customer',
          binding: SmartBindingController(const SmartBinding(options: fruits)),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Customer'), findsOneWidget);
      await golden(tester, 'smart_lookup_default');
    });

    testWidgets('given selection shows record name',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartLookup(
          label: 'Customer',
          binding: SmartBindingController(
              const SmartBinding(options: fruits, value: 2)),
        ),
        width: 260,
        height: 48,
      ));
      expect(find.text('Apricot'), findsOneWidget);
      await golden(tester, 'smart_lookup_value');
    });

    testWidgets('open menu with matches', (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(const SmartBinding(options: fruits)),
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      expect(find.text('Apple'), findsOneWidget);
      expect(find.text('Apricot'), findsOneWidget);
      expect(find.text('Banana'), findsNothing);
      await scaffoldGolden(tester, 'smart_lookup_open');
      await tester.pump(const Duration(milliseconds: 400));
    });

    testWidgets('searching feedback', (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(
              const SmartBinding(options: fruits, working: true)),
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      expect(find.text('Searching…'), findsOneWidget);
      await scaffoldGolden(tester, 'smart_lookup_searching');
      await tester.pump(const Duration(milliseconds: 400));
    });

    testWidgets('no matches and error feedback', (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(const SmartBinding(options: fruits)),
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'zz');
      await tester.pump();
      expect(find.text('No matches found'), findsOneWidget);
      await scaffoldGolden(tester, 'smart_lookup_no_matches');
      await tester.pump(const Duration(milliseconds: 400));

      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(const SmartBinding(
              options: fruits, error: 'Record search failed')),
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      expect(find.text('Record search failed'), findsOneWidget);
      await scaffoldGolden(tester, 'smart_lookup_error');
      await tester.pump(const Duration(milliseconds: 400));
    });

    testWidgets('disabled', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartLookup(
          label: 'Customer',
          binding: SmartBindingController(
              const SmartBinding(options: fruits, disabled: true)),
        ),
        width: 260,
        height: 48,
      ));
      await golden(tester, 'smart_lookup_disabled');
    });
  });

  group('smart_lookup behaviour', () {
    testWidgets(
        'typing fires change at once, binding search debounced, '
        'pick fires select', (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      final List<Object?> boundChanges = <Object?>[];
      final List<Object?> selects = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(SmartBinding(
            options: fruits,
            onChange: (Object? value) async => boundChanges.add(value),
          )),
          onChange: changes.add,
          onSelect: selects.add,
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      expect(changes, <Object?>['ap']);
      expect(boundChanges, isEmpty, reason: '300ms debounce');
      await tester.pump(const Duration(milliseconds: 350));
      expect(boundChanges, <Object?>['ap']);
      await tester.tap(find.text('Apricot'));
      await tester.pump();
      expect(boundChanges, <Object?>['ap', 2]);
      expect(selects.single, <String, Object?>{
        'record': null,
        'value': 2,
        'label': 'Apricot',
      });
      expect(find.text('Apple'), findsNothing, reason: 'menu closed');
    });

    testWidgets('arrow keys + enter pick; escape closes',
        (WidgetTester tester) async {
      final List<Object?> selects = <Object?>[];
      await tester.pumpWidget(overlayHarness(
        SmartLookup(
          label: 'Fruit',
          binding: SmartBindingController(const SmartBinding(options: fruits)),
          onSelect: selects.add,
        ),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(selects.length, 1);
      expect((selects.single as Map<String, Object?>)['value'], 2);
      await tester.pump(const Duration(milliseconds: 400));
    });

    testWidgets('no options supplied shows source error',
        (WidgetTester tester) async {
      await tester.pumpWidget(overlayHarness(
        const SmartLookup(label: 'Fruit'),
        width: 260,
        height: 48,
      ));
      await typeText(tester, 'ap');
      await tester.pump();
      expect(find.text('Search Box requires an Object search source'),
          findsOneWidget);
      await tester.pump(const Duration(milliseconds: 400));
    });

    testWidgets('external value follows, typing not overwritten by echo',
        (WidgetTester tester) async {
      final SmartBindingController binding =
          SmartBindingController(const SmartBinding(options: fruits));
      await tester.pumpWidget(overlayHarness(
        SmartLookup(label: 'Fruit', binding: binding),
        width: 260,
        height: 48,
      ));
      binding.setValue(3);
      await tester.pump();
      expect(find.text('Banana'), findsOneWidget);
      binding.setValue(null);
      await tester.pump();
      expect(find.text('Banana'), findsNothing);
      expect(find.text('Fruit'), findsOneWidget);
    });
  });

  group('smart_search goldens', () {
    testWidgets('default', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartSearch(label: 'Search products'),
        width: 320,
        height: 44,
      ));
      expect(find.text('Search products'), findsOneWidget);
      await golden(tester, 'smart_search_default');
    });

    testWidgets('type-name label falls back to Search placeholder',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartSearch(label: 'smart_search'),
        width: 320,
        height: 44,
      ));
      expect(find.text('Search'), findsOneWidget);
      expect(find.text('smart_search'), findsNothing);
    });

    testWidgets('with text and clear button', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSearch(
          label: 'Search products',
          binding:
              SmartBindingController(const SmartBinding(value: 'coca cola')),
        ),
        width: 320,
        height: 44,
      ));
      expect(find.text('coca cola'), findsOneWidget);
      expect(find.text('✕'), findsOneWidget);
      await golden(tester, 'smart_search_text');
    });

    testWidgets('disabled and working', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartSearch(
          label: 'Search products',
          binding: SmartBindingController(
              const SmartBinding(value: 'coca', disabled: true, working: true)),
        ),
        width: 320,
        height: 44,
      ));
      await golden(tester, 'smart_search_disabled_working');
    });
  });

  group('smart_search behaviour', () {
    testWidgets('debounced publish from min chars, drops to empty',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      final List<Object?> boundChanges = <Object?>[];
      await tester.pumpWidget(harness(
        SmartSearch(
          label: 'Search',
          binding: SmartBindingController(SmartBinding(
              onChange: (Object? value) async => boundChanges.add(value))),
          onChange: changes.add,
        ),
        width: 320,
        height: 44,
      ));
      await typeText(tester, 'co');
      await tester.pump(const Duration(milliseconds: 300));
      expect(changes, isEmpty, reason: 'below 3 letters, still initial ""');
      await typeText(tester, 'coca');
      await tester.pump(const Duration(milliseconds: 100));
      expect(changes, isEmpty, reason: 'debounced');
      await tester.pump(const Duration(milliseconds: 200));
      expect(changes, <Object?>['coca']);
      expect(boundChanges, <Object?>['coca']);
      await typeText(tester, 'co');
      await tester.pump(const Duration(milliseconds: 300));
      expect(changes, <Object?>['coca', '']);
    });

    testWidgets('enter: scanned code clears, words stay',
        (WidgetTester tester) async {
      final List<Object?> enters = <Object?>[];
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartSearch(
            label: 'Search', onEnter: enters.add, onChange: changes.add),
        width: 320,
        height: 44,
      ));
      await typeText(tester, '5012345678900');
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(enters, <Object?>['5012345678900']);
      expect(find.text('5012345678900'), findsNothing,
          reason: 'scanned code cleared');
      await typeText(tester, 'coca cola');
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(enters, <Object?>['5012345678900', 'coca cola']);
      expect(find.text('coca cola'), findsOneWidget);
      expect(changes, <Object?>['coca cola']);
    });

    testWidgets('clear button and escape publish empty',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartSearch(label: 'Search', onChange: changes.add),
        width: 320,
        height: 44,
      ));
      await typeText(tester, 'coca');
      await tester.pump(const Duration(milliseconds: 300));
      expect(changes, <Object?>['coca']);
      await tester.tap(find.text('✕'));
      await tester.pump();
      expect(changes, <Object?>['coca', '']);
      await typeText(tester, 'pepsi');
      await tester.pump(const Duration(milliseconds: 300));
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pump();
      expect(changes, <Object?>['coca', '', 'pepsi', '']);
      expect(find.text('pepsi'), findsNothing);
    });

    testWidgets('custom min chars and external clear',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      final SmartBindingController binding =
          SmartBindingController(const SmartBinding());
      await tester.pumpWidget(harness(
        SmartSearch(
            label: 'Search',
            searchMinChars: 2,
            binding: binding,
            onChange: changes.add),
        width: 320,
        height: 44,
      ));
      await typeText(tester, 'co');
      await tester.pump(const Duration(milliseconds: 300));
      expect(changes, <Object?>['co']);
      binding.setValue('');
      await tester.pump();
      expect(find.text('co'), findsNothing, reason: 'host cleared the box');
    });
  });

  group('smart_keyboard goldens', () {
    testWidgets('default letters', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartKeyboard(),
        width: 390,
        height: 216,
      ));
      expect(find.text('q'), findsOneWidget);
      expect(find.text('space'), findsOneWidget);
      expect(find.text('return'), findsOneWidget);
      await golden(tester, 'smart_keyboard_default');
    });

    testWidgets('numbers page', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartKeyboard(),
        width: 390,
        height: 216,
      ));
      await tester.tap(find.text('123'));
      await tester.pump();
      expect(find.text('£'), findsOneWidget);
      expect(find.text('ABC'), findsOneWidget);
      await golden(tester, 'smart_keyboard_numbers');
    });

    testWidgets('email layout, done return', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartKeyboard(
            keyboardLayout: 'email', keyboardReturnLabel: 'done'),
        width: 390,
        height: 216,
      ));
      expect(find.text('@'), findsOneWidget);
      expect(find.text('done'), findsOneWidget);
      await golden(tester, 'smart_keyboard_email');
    });

    testWidgets('disabled', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartKeyboard(
          binding: SmartBindingController(const SmartBinding(disabled: true)),
        ),
        width: 390,
        height: 216,
      ));
      await golden(tester, 'smart_keyboard_disabled');
    });

    testWidgets('pressed letter callout', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartKeyboard(),
        width: 390,
        height: 216,
      ));
      final TestGesture gesture =
          await tester.startGesture(tester.getCenter(find.text('g')));
      await tester.pump(const Duration(milliseconds: 250));
      await golden(tester, 'smart_keyboard_callout');
      await gesture.up();
      await tester.pump();
    });
  });

  group('smart_keyboard behaviour', () {
    testWidgets('types own value: letters, space, backspace, return',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      final List<Object?> clicks = <Object?>[];
      await tester.pumpWidget(harness(
        SmartKeyboard(onChange: changes.add, onClick: clicks.add),
        width: 390,
        height: 216,
      ));
      await tester.tap(find.text('h'));
      await tester.tap(find.text('i'));
      await tester.tap(find.text('space'));
      await tester.tap(find.text('⌫'));
      await tester.pump();
      expect(changes, <Object?>['h', 'hi', 'hi ', 'hi']);
      await tester.tap(find.text('return'));
      await tester.pump();
      expect(clicks, <Object?>['hi']);
    });

    testWidgets('shift once, double-tap caps lock, page switch',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartKeyboard(onChange: changes.add),
        width: 390,
        height: 216,
      ));
      await tester.tap(find.text('⇧'));
      await tester.pump();
      expect(find.text('Q'), findsOneWidget);
      await tester.tap(find.text('A'));
      await tester.pump();
      expect(find.text('q'), findsOneWidget, reason: 'shift once spent');
      await tester.tap(find.text('⇧'));
      await tester.tap(find.text('⇧'));
      await tester.pump();
      expect(find.text('⇪'), findsOneWidget);
      await tester.tap(find.text('B'));
      await tester.tap(find.text('C'));
      await tester.pump();
      expect(changes, <Object?>['A', 'AB', 'ABC']);
      await tester.tap(find.text('⇪'));
      await tester.pump();
      expect(find.text('q'), findsOneWidget);
      await tester.tap(find.text('123'));
      await tester.pump();
      await tester.tap(find.text('#+='));
      await tester.pump();
      expect(find.text('€'), findsOneWidget);
      await tester.tap(find.text('space'));
      await tester.pump();
      expect(find.text('q'), findsOneWidget,
          reason: 'space from symbols returns to letters');
    });

    testWidgets('auto capitalize starts shifted, sentence capitals',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartKeyboard(keyboardAutoCapitalize: true, onChange: changes.add),
        width: 390,
        height: 216,
      ));
      expect(find.text('Q'), findsOneWidget);
      await tester.tap(find.text('H'));
      await tester.pump();
      await tester.tap(find.text('i'));
      await tester.pump();
      await tester.tap(find.text('123'));
      await tester.pump();
      await tester.tap(find.text('.'));
      await tester.tap(find.text('space'));
      await tester.pump();
      expect(find.text('Q'), findsOneWidget,
          reason: 'capital after full stop + space');
      await tester.tap(find.text('B'));
      await tester.pump();
      expect(changes.last, 'Hi. B');
    });

    testWidgets('types into focused field, show on focus, hide dismisses',
        (WidgetTester tester) async {
      final List<Object?> dismissals = <Object?>[];
      final List<Object?> searchChanges = <Object?>[];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Column(
            children: <Widget>[
              SizedBox(
                height: 44,
                child:
                    SmartSearch(label: 'Search', onChange: searchChanges.add),
              ),
              SizedBox(
                height: 216,
                child: SmartKeyboard(
                  keyboardShowOnFocus: true,
                  onDismiss: dismissals.add,
                ),
              ),
            ],
          ),
        ),
      ));
      expect(find.text('q'), findsNothing, reason: 'hidden until focus');
      await tester.tap(find.byType(EditableText));
      await tester.pump();
      expect(find.text('q'), findsOneWidget);
      expect(find.text('⌄'), findsOneWidget);
      await tester.tap(find.text('c'));
      await tester.pump();
      await tester.tap(find.text('o'));
      await tester.pump();
      await tester.tap(find.text('c'));
      await tester.pump();
      await tester.tap(find.text('a'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('coca'), findsOneWidget);
      expect(searchChanges, <Object?>['coca']);
      await tester.tap(find.text('⌄'));
      await tester.pump();
      expect(find.text('q'), findsNothing);
      expect(dismissals.length, 1);
    });

    testWidgets('return next moves focus; disabled keys inert',
        (WidgetTester tester) async {
      final TextEditingController first = TextEditingController();
      final TextEditingController second = TextEditingController();
      final FocusNode secondFocus = FocusNode();
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Column(
            children: <Widget>[
              TextField(controller: first),
              TextField(controller: second, focusNode: secondFocus),
              const SizedBox(
                height: 216,
                child: SmartKeyboard(keyboardReturnLabel: 'next'),
              ),
            ],
          ),
        ),
      ));
      await tester.tap(find.byType(TextField).first);
      await tester.pump();
      await tester.tap(find.text('x'));
      await tester.pump();
      expect(first.text, 'x');
      await tester.tap(find.text('next'));
      await tester.pump();
      expect(secondFocus.hasFocus, isTrue);

      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartKeyboard(
          binding: SmartBindingController(const SmartBinding(disabled: true)),
          onChange: changes.add,
        ),
        width: 390,
        height: 216,
      ));
      await tester.tap(find.text('q'));
      await tester.pump();
      expect(changes, isEmpty);
    });
  });

  group('smart_numpad goldens', () {
    testWidgets('default', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartNumpad(),
        width: 320,
        height: 420,
      ));
      expect(find.text('Enter number'), findsOneWidget);
      expect(find.text('Custom 1'), findsOneWidget);
      expect(find.text('Submit'), findsOneWidget);
      await golden(tester, 'smart_numpad_default');
    });

    testWidgets('pin masked, phone order', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNumpad(
          numpadInputMode: 'pin',
          binding: SmartBindingController(const SmartBinding(value: '1234')),
        ),
        width: 320,
        height: 420,
      ));
      await golden(tester, 'smart_numpad_pin');
    });

    testWidgets('decimal with prefix and custom labels',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNumpad(
          numpadInputMode: 'decimal',
          numpadPrefix: '£',
          customButton1Label: 'Exact',
          customButton2Label: 'Card',
          customButton3Label: 'Cash',
          binding: SmartBindingController(const SmartBinding(value: '12.50')),
        ),
        width: 320,
        height: 420,
      ));
      expect(find.text('12.50'), findsOneWidget);
      expect(find.text('.'), findsOneWidget);
      await golden(tester, 'smart_numpad_decimal');
    });

    testWidgets('date mode', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        SmartNumpad(
          numpadInputMode: 'date',
          binding:
              SmartBindingController(const SmartBinding(value: '2026-12-20')),
        ),
        width: 320,
        height: 420,
      ));
      expect(find.text('20/12/2026'), findsOneWidget);
      await golden(tester, 'smart_numpad_date');
    });

    testWidgets('focused key after tap, selected header',
        (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartNumpad(),
        width: 320,
        height: 420,
      ));
      await tester.tap(find.text('5'));
      await tester.pump();
      expect(find.text('5'), findsNWidgets(2));
      await golden(tester, 'smart_numpad_focused');
    });

    testWidgets('round keys and disabled', (WidgetTester tester) async {
      await tester.pumpWidget(harness(
        const SmartNumpad(numpadKeyShape: 'shape:oval'),
        width: 320,
        height: 420,
      ));
      await golden(tester, 'smart_numpad_round');
      await tester.pumpWidget(harness(
        SmartNumpad(
          binding: SmartBindingController(
              const SmartBinding(value: '42', disabled: true)),
        ),
        width: 320,
        height: 420,
      ));
      await golden(tester, 'smart_numpad_disabled');
    });
  });

  group('smart_numpad behaviour', () {
    testWidgets('digits, clear and backspace events, binding value',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      final List<Object?> boundChanges = <Object?>[];
      final List<Object?> clears = <Object?>[];
      final List<Object?> backspaces = <Object?>[];
      await tester.pumpWidget(harness(
        SmartNumpad(
          binding: SmartBindingController(SmartBinding(
              onChange: (Object? value) async => boundChanges.add(value))),
          onChange: changes.add,
          onClear: clears.add,
          onBackspace: backspaces.add,
        ),
        width: 320,
        height: 420,
      ));
      await tester.tap(find.text('1'));
      await tester.tap(find.text('2'));
      await tester.tap(find.text('⌫'));
      await tester.pump();
      expect(changes, <Object?>['1', '12', '1']);
      expect(backspaces, <Object?>['1']);
      await tester.tap(find.text('C'));
      await tester.pump();
      expect(changes.last, '');
      expect(clears, <Object?>['']);
      expect(boundChanges, changes);
    });

    testWidgets('decimal rules: one dot, two places, hold backspace clears',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartNumpad(numpadInputMode: 'decimal', onChange: changes.add),
        width: 320,
        height: 420,
      ));
      for (final String key in <String>['1', '.', '.', '2', '3', '4']) {
        await tester.tap(find.text(key).last);
        await tester.pump();
      }
      expect(changes.last, '1.23');
      final TestGesture gesture =
          await tester.startGesture(tester.getCenter(find.text('⌫')));
      await tester.pump(const Duration(milliseconds: 700));
      await gesture.up();
      await tester.pump();
      expect(changes.last, '', reason: 'hold ⌫ clears');
    });

    testWidgets('date digits, max digits, header typing normalised',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartNumpad(numpadInputMode: 'date', onChange: changes.add),
        width: 320,
        height: 420,
      ));
      for (final String key in <String>[
        '2',
        '0',
        '1',
        '2',
        '2',
        '0',
        '2',
        '6'
      ]) {
        await tester.tap(find.text(key).last);
        await tester.pump();
      }
      expect(changes.last, '20/12/2026');

      await tester.pumpWidget(harness(
        SmartNumpad(numpadMaxDigits: 3, onChange: changes.add),
        width: 320,
        height: 420,
      ));
      await typeText(tester, 'a1b2c3d4');
      await tester.pump();
      expect(changes.last, '123');
    });

    testWidgets('custom buttons and enter submit with value',
        (WidgetTester tester) async {
      final List<Object?> events = <Object?>[];
      await tester.pumpWidget(harness(
        SmartNumpad(
          customButton3Label: 'Cash',
          binding: SmartBindingController(const SmartBinding(value: '25')),
          onClick: (Object? value) => events.add('click:$value'),
          onCustomButton1: (Object? value) => events.add('one:$value'),
          onCustomButton3: (Object? value) => events.add('cash:$value'),
        ),
        width: 320,
        height: 420,
      ));
      await tester.tap(find.text('Custom 1'));
      await tester.tap(find.text('Cash'));
      await tester.pump();
      await tester.tap(find.byType(EditableText));
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(events, <Object?>['one:25', 'cash:25', 'click:25']);
    });

    testWidgets('physical keyboard: always, selected, typing elsewhere',
        (WidgetTester tester) async {
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: Column(
            children: <Widget>[
              const SizedBox(height: 44, child: SmartSearch(label: 'Search')),
              SizedBox(
                height: 420,
                child: SmartNumpad(
                    numpadKeyboardAlways: true, onChange: changes.add),
              ),
            ],
          ),
        ),
      ));
      await tester.sendKeyEvent(LogicalKeyboardKey.digit4);
      await tester.sendKeyEvent(LogicalKeyboardKey.digit2);
      await tester.pump();
      expect(changes, <Object?>['4', '42'],
          reason: 'keyboard-always numpad takes keys untapped');
      await tester.tap(find.byType(SmartSearch));
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.digit9);
      await tester.pump();
      expect(changes, <Object?>['4', '42'],
          reason: 'typing in search keeps its keys');
      await tester.tap(find.text('7'));
      await tester.pump();
      await tester.sendKeyEvent(LogicalKeyboardKey.digit1);
      await tester.sendKeyEvent(LogicalKeyboardKey.backspace);
      await tester.pump();
      expect(changes.last, '427');
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await tester.pump();
      expect(changes.last, '', reason: 'escape clears selected numpad');
    });

    testWidgets('external value follows; disabled blocks keys',
        (WidgetTester tester) async {
      final SmartBindingController binding =
          SmartBindingController(const SmartBinding(value: '10'));
      final List<Object?> changes = <Object?>[];
      await tester.pumpWidget(harness(
        SmartNumpad(binding: binding, onChange: changes.add),
        width: 320,
        height: 420,
      ));
      expect(find.text('10'), findsOneWidget);
      binding.setValue('');
      await tester.pump();
      expect(find.text('Enter number'), findsOneWidget);
      binding
          .update((SmartBinding current) => current.copyWith(disabled: true));
      await tester.pump();
      await tester.tap(find.text('5'));
      await tester.pump();
      expect(changes, isEmpty);
    });
  });
}
