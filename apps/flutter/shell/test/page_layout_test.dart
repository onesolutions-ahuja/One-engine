// Layout rules copied from the web runtime: form factor, variant pick,
// free-canvas scaling/frames, template regions, container children.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/page_layout.dart';
import 'package:go_publish_shell/ui_page_renderer.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'golden_helper.dart';

Map<String, dynamic> page({
  String? variant,
  Map<String, dynamic> layout = const {},
  List<Map<String, dynamic>> components = const [],
  Map<String, dynamic> meta = const {},
}) =>
    {
      'apiName': 'home',
      'variant': variant,
      'layout': layout,
      'meta': meta,
      'components': components,
    };

Map<String, dynamic> component(
  String id,
  String type, {
  String? region,
  Map<String, dynamic>? position,
  Map<String, dynamic> properties = const {},
  List<Map<String, dynamic>> children = const [],
}) =>
    {
      'id': id,
      'type': type,
      'label': id,
      'visible': true,
      if (region != null) 'region': region,
      if (position != null) 'position': position,
      'properties': properties,
      'children': children,
    };

Widget app(Map<String, dynamic> uiPackage, Size size) {
  return MaterialApp(
    home: Scaffold(
      body: SizedBox(
        width: size.width,
        height: size.height,
        child: UiPageRenderer(uiPackage: uiPackage),
      ),
    ),
  );
}

void main() {
  group('form factor and variant', () {
    test('web breakpoints', () {
      expect(formFactor(390, 844), 'Phone');
      expect(formFactor(800, 400), 'Phone');
      expect(formFactor(800, 1000), 'Tablet');
      expect(formFactor(1280, 800), 'Desktop');
    });

    test('variant pick with Desktop fallback and Custom range', () {
      final List<Map<String, dynamic>> pages = [
        page(variant: 'Desktop'),
        page(variant: 'Mobile'),
      ];
      expect(pickPageVariant(pages, width: 390, height: 844)!['variant'],
          'Mobile');
      expect(pickPageVariant(pages, width: 800, height: 1000)!['variant'],
          'Desktop');
      final List<Map<String, dynamic>> custom = [
        page(variant: 'Desktop'),
        page(variant: 'Custom', meta: const {
          'customTargetEnabled': true,
          'customTargetMinWidth': 1000,
          'customTargetMaxWidth': 1400,
        }),
      ];
      expect(pickPageVariant(custom, width: 1280, height: 800)!['variant'],
          'Custom');
      expect(pickPageVariant(custom, width: 1600, height: 900)!['variant'],
          'Desktop');
    });
  });

  group('free-canvas', () {
    test('app-screen scale: fit, and long page scrolls', () {
      final fit = canvasScale(
          canvasWidth: 1280,
          canvasHeight: 800,
          availableWidth: 640,
          availableHeight: 400);
      expect(fit.scale, 0.5);
      expect(fit.scrolls, isFalse);
      final long = canvasScale(
          canvasWidth: 390,
          canvasHeight: 2400,
          availableWidth: 390,
          availableHeight: 844);
      expect(long.scale, 1);
      expect(long.scrolls, isTrue);
    });

    test('frame fallbacks 0/0/320/180, layoutStyle overrides', () {
      expect(canvasFrame(component('a', 'smart_button')),
          (left: 0.0, top: 0.0, width: 320.0, height: 180.0));
      final frame = canvasFrame(component('a', 'smart_button', position: const {
        'x': 10,
        'y': 20,
        'width': 100,
        'height': 50
      }, properties: const {
        'layoutStyle': {'width': 140, 'left': 30}
      }));
      expect(frame, (left: 30.0, top: 20.0, width: 140.0, height: 50.0));
    });

    testWidgets('absolute positions scaled, container children absolute',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(640, 400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app({
        'homePageApiName': 'home',
        'pages': [
          page(
            layout: const {
              'mode': 'free-canvas',
              'canvasWidth': 1280,
              'canvasHeight': 800,
            },
            components: [
              component('pay', 'smart_button', position: const {
                'x': 100,
                'y': 50,
                'width': 200,
                'height': 60
              }, properties: const {
                'label': 'Pay'
              }),
              component('box', 'smart_container', position: const {
                'x': 400,
                'y': 100,
                'width': 400,
                'height': 300
              }, children: [
                component('inner', 'smart_label', position: const {
                  'x': 20,
                  'y': 30,
                  'width': 200,
                  'height': 40
                }, properties: const {
                  'textSource': 'Inner'
                }),
              ]),
            ],
          ),
        ],
      }, const Size(640, 400)));
      // Scale 0.5: button at (50,25) size 100x30; inner label inside
      // container at ((400+20)/2, (100+30)/2).
      final Rect button = tester.getRect(find.byType(SmartButton));
      expect(button.left, closeTo(50, 1));
      expect(button.top, closeTo(25, 1));
      expect(button.width, closeTo(100, 1));
      expect(button.height, closeTo(30, 1));
      final Rect inner = tester.getRect(find.byType(SmartLabel));
      expect(inner.left, closeTo(210, 1));
      expect(inner.top, closeTo(65, 1));
    });
  });

  group('template', () {
    testWidgets(
        'regions, sidebar column, gap 14, sidebar dropped in one-region',
        (WidgetTester tester) async {
      tester.view.physicalSize = const Size(900, 600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      Map<String, dynamic> package(String template) => {
            'homePageApiName': 'home',
            'pages': [
              page(
                layout: {'mode': 'template', 'template': template},
                components: [
                  component('head', 'smart_label',
                      region: 'header',
                      properties: const {'textSource': 'Head'}),
                  component('main1', 'smart_label',
                      region: 'main', properties: const {'textSource': 'Main'}),
                  component('side', 'smart_label',
                      region: 'sidebar',
                      properties: const {'textSource': 'Side'}),
                ],
              ),
            ],
          };
      await tester.pumpWidget(
          app(package('header-main-sidebar'), const Size(900, 600)));
      expect(find.text('Head'), findsOneWidget);
      expect(find.text('Side'), findsOneWidget);
      final Rect main = tester.getRect(find.text('Main'));
      final Rect side = tester.getRect(find.text('Side'));
      expect(side.left, greaterThan(main.left));
      // Sidebar width max(220, (900-14)/3) = 295.33, gap 14.
      expect(900 - side.left, greaterThan(220));

      await tester.pumpWidget(app(package('one-region'), const Size(900, 600)));
      expect(find.text('Side'), findsNothing);
    });

    testWidgets('composed page golden', (WidgetTester tester) async {
      tester.view.physicalSize = const Size(800, 600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(
          backgroundColor: Colors.white,
          body: RepaintBoundary(
            key: const ValueKey<String>('golden'),
            child: UiPageRenderer(uiPackage: {
              'homePageApiName': 'home',
              'pages': [
                page(
                  layout: const {
                    'mode': 'free-canvas',
                    'canvasWidth': 800,
                    'canvasHeight': 600,
                    'canvasFillColor': '#f5f5f7',
                  },
                  components: [
                    component('title', 'smart_label', position: const {
                      'x': 24,
                      'y': 24,
                      'width': 320,
                      'height': 44
                    }, properties: const {
                      'textSource': 'Till',
                      'headerBold': true,
                      'textSize': 24,
                    }),
                    component('pay', 'smart_button', position: const {
                      'x': 24,
                      'y': 100,
                      'width': 220,
                      'height': 60
                    }, properties: const {
                      'label': 'Pay',
                      'shapeId': 'credit-card',
                    }),
                    component('shape', 'smart_button', position: const {
                      'x': 300,
                      'y': 100,
                      'width': 200,
                      'height': 100
                    }, properties: const {
                      'label': 'Go',
                      'shapeId': 'shape:arrow-right',
                      'labelAlignment': 'center',
                    }),
                    component('tabs', 'smart_multipage', position: const {
                      'x': 24,
                      'y': 240,
                      'width': 520,
                      'height': 320
                    }, children: [
                      component('one', 'smart_container', properties: const {
                        'pageKey': 'one'
                      }, children: [
                        component('a', 'smart_label', position: const {
                          'x': 16,
                          'y': 16,
                          'width': 240,
                          'height': 40
                        }, properties: const {
                          'textSource': 'First page'
                        }),
                      ]),
                      component('two', 'smart_container', properties: const {
                        'pageKey': 'two'
                      }, children: [
                        component('b', 'smart_label',
                            properties: const {'textSource': 'Second page'}),
                      ]),
                    ]),
                  ],
                ),
              ],
            }),
          ),
        ),
      ));
      await expectGolden(find.byKey(const ValueKey<String>('golden')),
          'goldens/composed_page.png');
    });
  });
}
