// Shell integration test on Agent 1's sample ui.json
// (docs/go-publish/sample/ui.json on go-publish/converter, copied to
// test/fixtures/sample_ui.json): container + label + button render for
// real, card grid and dock are placeholders, Pay tap routes an action.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/ui_page_renderer.dart';
import 'package:smart_widgets/smart_widgets.dart';

void main() {
  testWidgets('renders sample ui.json page', (WidgetTester tester) async {
    final Map<String, dynamic> uiPackage = jsonDecode(
      File('test/fixtures/sample_ui.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    final List<String> actions = <String>[];

    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: UiPageRenderer(
          uiPackage: uiPackage,
          onAction: (String componentId, String event, Object? value) =>
              actions.add('$componentId:$event'),
        ),
      ),
    ));

    expect(find.byType(SmartContainer), findsOneWidget);
    expect(find.byType(SmartLabel), findsOneWidget);
    expect(find.byType(SmartButton), findsOneWidget);
    // Bound label text is unresolved (no data engine yet): component
    // label shows as the placeholder.
    expect(find.text('Title'), findsOneWidget);
    expect(find.text('Pay'), findsOneWidget);
    // Not-yet-rendered components are clear placeholders.
    expect(find.textContaining('smart_card_grid'), findsOneWidget);
    expect(find.textContaining('smart_dock'), findsOneWidget);

    await tester.tap(find.byType(SmartButton));
    expect(actions, <String>['pay:click']);
  });

  testWidgets('textbox and toggle render, toggle fires change',
      (WidgetTester tester) async {
    final List<String> actions = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: UiPageRenderer(
          uiPackage: const {
            'homePageApiName': 'home',
            'pages': [
              {
                'apiName': 'home',
                'components': [
                  {
                    'id': 'name',
                    'type': 'smart_textbox',
                    'label': 'Name',
                    'visible': true,
                    'properties': {'textSource': 'Jane Smith'},
                    'children': [],
                  },
                  {
                    'id': 'vat',
                    'type': 'smart_toggle',
                    'label': 'VAT',
                    'visible': true,
                    'properties': {'defaultCheck': true},
                    'children': [],
                  },
                ],
              },
            ],
          },
          onAction: (String componentId, String event, Object? value) =>
              actions.add('$componentId:$event:$value'),
        ),
      ),
    ));

    expect(find.text('Name'), findsOneWidget);
    expect(find.text('Jane Smith'), findsOneWidget);
    await tester.tap(find.byType(SmartToggle));
    await tester.pump(const Duration(milliseconds: 250));
    expect(actions, <String>['vat:change:false', 'vat:click:false']);
  });

  testWidgets(
      'binding: host update rebuilds title only; tap routes '
      'componentId + functionsKey', (WidgetTester tester) async {
    final Map<String, dynamic> uiPackage = jsonDecode(
      File('test/fixtures/sample_ui.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    final Map<String, SmartBindingController> bindings =
        <String, SmartBindingController>{};
    final List<String> bindingActions = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: UiPageRenderer(
          uiPackage: uiPackage,
          bindings: bindings,
          onBindingAction: (String componentId, String? functionsKey,
                  String event, Object? value) =>
              bindingActions.add('$componentId:$functionsKey:$event'),
        ),
      ),
    ));
    // One stable controller per component id, created by the shell in
    // the host map.
    expect(bindings.keys, containsAll(<String>['root', 'title', 'pay']));
    final SmartBindingController titleBinding = bindings['title']!;
    bindings['title']!.setValue('Resolved title');
    await tester.pump();
    expect(find.text('Resolved title'), findsOneWidget);
    expect(identical(bindings['title'], titleBinding), isTrue);
    expect(find.text('Pay'), findsOneWidget);

    await tester.tap(find.byType(SmartButton));
    await tester.pump();
    expect(bindingActions, <String>['pay:home/pay/actionFlows:tap']);
  });
}
