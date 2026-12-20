// Every smart component type renders in the shell (no placeholders);
// only an unknown type gets the placeholder.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/ui_page_renderer.dart';
import 'package:smart_widgets/smart_widgets.dart';

void main() {
  testWidgets('all 32 smart types render, unknown is placeholder',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1600, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    const List<String> types = <String>[
      'smart_button', 'smart_calendar', 'smart_card_grid', 'smart_cart',
      'smart_chart', 'smart_container', 'smart_dock', 'smart_icon',
      'smart_id_card', 'smart_image', 'smart_keyboard', 'smart_label',
      'smart_line_items', 'smart_lookup', 'smart_multipage',
      'smart_navigation', 'smart_numpad', 'smart_paired_screens',
      'smart_profile_grid', 'smart_qr', 'smart_report_builder',
      'smart_scanner', 'smart_search', 'smart_selector', 'smart_spacemap',
      'smart_table', 'smart_tabs', 'smart_text', 'smart_textbox',
      'smart_ticket_board', 'smart_toggle', 'smart_video',
    ];
    expect(types.length, 32);

    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: UiPageRenderer(uiPackage: <String, dynamic>{
          'homePageApiName': 'home',
          'pages': <Map<String, dynamic>>[
            <String, dynamic>{
              'apiName': 'home',
              'layout': const <String, dynamic>{
                'mode': 'free-canvas',
                'canvasWidth': 1600,
                'canvasHeight': 2400,
              },
              'components': <Map<String, dynamic>>[
                for (int index = 0; index < types.length; index++)
                  <String, dynamic>{
                    'id': 'component$index',
                    'type': types[index],
                    'label': types[index],
                    'visible': true,
                    'position': <String, dynamic>{
                      'x': (index % 4) * 400,
                      'y': (index ~/ 4) * 260,
                      'width': 380,
                      'height': 240,
                    },
                    'properties': const <String, dynamic>{},
                    'children': const <dynamic>[],
                  },
                <String, dynamic>{
                  'id': 'mystery',
                  'type': 'not_a_smart_type',
                  'label': 'Mystery',
                  'visible': true,
                  'position': const <String, dynamic>{
                    'x': 0,
                    'y': 2200,
                    'width': 380,
                    'height': 100,
                  },
                  'properties': const <String, dynamic>{},
                  'children': const <dynamic>[],
                },
              ],
            },
          ],
        }),
      ),
    ));
    await tester.pump();

    final List<Type> widgetTypes = <Type>[
      SmartButton, SmartCalendar, SmartCardGrid, SmartCart, SmartChart,
      SmartContainer, SmartDock, SmartIcon, SmartIdCard, SmartImage,
      SmartKeyboard, SmartLabel, SmartLineItems, SmartLookup,
      SmartMultipage, SmartNavigation, SmartNumpad, SmartPairedScreens,
      SmartProfileGrid, SmartQr, SmartReportBuilder, SmartScanner,
      SmartSearch, SmartSelector, SmartSpacemap, SmartTable, SmartTabs,
      SmartText, SmartTextbox, SmartTicketBoard, SmartToggle, SmartVideo,
    ];
    for (final Type widgetType in widgetTypes) {
      expect(find.byType(widgetType), findsOneWidget, reason: '$widgetType');
    }
    expect(find.textContaining('not_a_smart_type'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
