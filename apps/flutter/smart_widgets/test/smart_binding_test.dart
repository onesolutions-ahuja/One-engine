// Binding interface tests, incl. the owner rebuild-isolation rule:
// a component rebuilds ONLY when its own binding changes, never the
// whole page - a tap must not refresh other components.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

class _Page extends StatelessWidget {
  const _Page({
    required this.labelBinding,
    required this.textboxBinding,
    required this.toggleBinding,
    required this.buttonBinding,
  });

  final SmartBindingController labelBinding;
  final SmartBindingController textboxBinding;
  final SmartBindingController toggleBinding;
  final SmartBindingController buttonBinding;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: Scaffold(
        body: Column(
          children: [
            SizedBox(
              height: 40,
              child: SmartLabel(
                key: const ValueKey<String>('label'),
                id: 'label',
                binding: labelBinding,
                textSource: 'Old title',
              ),
            ),
            SizedBox(
              height: 56,
              child: SmartTextbox(
                key: const ValueKey<String>('textbox'),
                id: 'textbox',
                binding: textboxBinding,
                label: 'Name',
                textSource: 'Jane',
              ),
            ),
            SizedBox(
              height: 40,
              width: 80,
              child: SmartToggle(
                key: const ValueKey<String>('toggle'),
                id: 'toggle',
                binding: toggleBinding,
              ),
            ),
            SizedBox(
              height: 48,
              width: 160,
              child: SmartButton(
                key: const ValueKey<String>('button'),
                id: 'button',
                binding: buttonBinding,
                label: 'Pay',
              ),
            ),
          ],
        ),
      ),
    );
  }
}

void main() {
  testWidgets(
      'isolation: changing one binding rebuilds only that component; '
      'a tap rebuilds no siblings', (WidgetTester tester) async {
    final SmartBindingController labelBinding = SmartBindingController();
    final SmartBindingController textboxBinding = SmartBindingController(
      SmartBinding(onChange: (Object? value) async {}),
    );
    final SmartBindingController toggleBinding = SmartBindingController(
      SmartBinding(onChange: (Object? value) async {}),
    );
    int taps = 0;
    final SmartBindingController buttonBinding = SmartBindingController(
      SmartBinding(onTap: (Object? value) async => taps += 1),
    );
    await tester.pumpWidget(_Page(
      labelBinding: labelBinding,
      textboxBinding: textboxBinding,
      toggleBinding: toggleBinding,
      buttonBinding: buttonBinding,
    ));
    expect(find.text('Old title'), findsOneWidget);

    // Genuine build measurement: the framework reports every dirty
    // widget it rebuilds. Record type + key for each.
    final List<String> rebuilt = <String>[];
    debugOnRebuildDirtyWidget = (Element element, bool builtOnce) {
      rebuilt.add('${element.widget.runtimeType}:${element.widget.key}');
    };
    addTearDown(() => debugOnRebuildDirtyWidget = null);

    // Change ONLY the label binding.
    rebuilt.clear();
    labelBinding.setValue('New title');
    await tester.pump();
    expect(find.text('New title'), findsOneWidget);
    expect(rebuilt.any((String entry) => entry.startsWith('Text:')), isTrue,
        reason: 'label text rebuilt: $rebuilt');
    for (final String sibling in <String>[
      '_Page',
      'SmartTextbox',
      'SmartToggle',
      'SmartButton',
      'EditableText',
    ]) {
      expect(
        rebuilt.any((String entry) => entry.startsWith('$sibling:')),
        isFalse,
        reason: '$sibling must not rebuild when label binding changes: '
            '$rebuilt',
      );
    }
    for (final String key in <String>['textbox', 'toggle', 'button']) {
      expect(
        rebuilt.any((String entry) => entry.contains("'$key'")),
        isFalse,
        reason: 'sibling $key must not rebuild: $rebuilt',
      );
    }

    // Tap the button: no sibling component rebuilds.
    rebuilt.clear();
    await tester.tap(find.byType(SmartButton));
    await tester.pump();
    expect(taps, 1);
    for (final String sibling in <String>[
      '_Page',
      'SmartLabel',
      'SmartTextbox',
      'SmartToggle',
      'EditableText',
    ]) {
      expect(
        rebuilt.any((String entry) => entry.startsWith('$sibling:')),
        isFalse,
        reason: '$sibling must not rebuild on button tap: $rebuilt',
      );
    }
    debugOnRebuildDirtyWidget = null;
  });

  testWidgets('toggle controlled: flips only on host rebuild',
      (WidgetTester tester) async {
    final List<Object?> changes = <Object?>[];
    final SmartBindingController toggleBinding = SmartBindingController(
      SmartBinding(
        value: false,
        onChange: (Object? value) async => changes.add(value),
      ),
    );
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SizedBox(
          height: 40,
          width: 80,
          child: SmartToggle(binding: toggleBinding),
        ),
      ),
    ));
    await tester.tap(find.byType(SmartToggle));
    await tester.pump();
    expect(changes, <Object?>[true]);
    // Still off: host has not rebuilt with the new value.
    expect(
      // A bool or a Tristate, by Flutter version.
      '${tester.getSemantics(find.byType(SmartToggle)).flagsCollection.isToggled}'
          .endsWith('rue'),
      isFalse,
    );
    toggleBinding.setValue(true);
    await tester.pump();
    expect(
      // A bool or a Tristate, by Flutter version.
      '${tester.getSemantics(find.byType(SmartToggle)).flagsCollection.isToggled}'
          .endsWith('rue'),
      isTrue,
    );
  });

  testWidgets('textbox editable: typing calls onChange debounced',
      (WidgetTester tester) async {
    final List<Object?> changes = <Object?>[];
    final SmartBindingController textboxBinding = SmartBindingController(
      SmartBinding(
        value: 'Jane',
        onChange: (Object? value) async => changes.add(value),
      ),
    );
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SizedBox(
          height: 56,
          child: SmartTextbox(
            binding: textboxBinding,
            label: 'Name',
            textSource: 'Jane',
          ),
        ),
      ),
    ));
    await tester.enterText(find.byType(EditableText), 'Janet');
    await tester.pump(const Duration(milliseconds: 100));
    expect(changes, isEmpty, reason: 'debounced, not yet sent');
    await tester.pump(const Duration(milliseconds: 250));
    expect(changes, <Object?>['Janet']);
  });

  testWidgets('visible false keeps layout box; error is semantics',
      (WidgetTester tester) async {
    final SmartBindingController labelBinding = SmartBindingController(
      const SmartBinding(visible: false, error: 'Formula error: bad'),
    );
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SizedBox(
          height: 40,
          width: 200,
          child: SmartLabel(binding: labelBinding, textSource: 'Title'),
        ),
      ),
    ));
    expect(tester.getSize(find.byType(SmartLabel)), const Size(200, 40));
    labelBinding
        .update((SmartBinding current) => current.copyWith(visible: true));
    await tester.pump();
    expect(find.bySemanticsLabel(RegExp('Formula error: bad')), findsOneWidget);
  });

  testWidgets('button working blocks tap; record passes as tap value',
      (WidgetTester tester) async {
    final List<Object?> taps = <Object?>[];
    final SmartBindingController buttonBinding = SmartBindingController(
      SmartBinding(
        working: true,
        record: const <String, Object?>{'id': 7},
        onTap: (Object? value) async => taps.add(value),
      ),
    );
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SizedBox(
          height: 48,
          width: 160,
          child: SmartButton(binding: buttonBinding, label: 'Pay'),
        ),
      ),
    ));
    await tester.tap(find.byType(SmartButton));
    await tester.pump();
    expect(taps, isEmpty, reason: 'working = re-tap guard');
    buttonBinding
        .update((SmartBinding current) => current.copyWith(working: false));
    await tester.pump();
    await tester.tap(find.byType(SmartButton));
    await tester.pump();
    expect(taps, <Object?>[
      <String, Object?>{'id': 7}
    ]);
  });

  testWidgets('headerBold null renders 600, false 400, true 700',
      (WidgetTester tester) async {
    Future<FontWeight?> weightFor(bool? headerBold) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SizedBox(
            height: 48,
            width: 160,
            child: SmartButton(label: 'Pay', headerBold: headerBold),
          ),
        ),
      ));
      return tester.widget<Text>(find.text('Pay')).style?.fontWeight;
    }

    expect(await weightFor(null), FontWeight.w600);
    expect(await weightFor(false), FontWeight.w400);
    expect(await weightFor(true), FontWeight.w700);
  });
}
