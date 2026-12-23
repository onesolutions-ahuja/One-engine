// Step 2: fullscreen / rail-checkout / fillRegion /
// templatePlacement / extra-width canvas, copying
// TemplatePageRuntimeLayout.tsx, pageRuntimePresentation.ts,
// pageComponentLayout.ts and runtimeCanvasSizing.ts.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/page_layout.dart';
import 'package:go_publish_shell/ui_page_renderer.dart';
import 'package:smart_widgets/smart_widgets.dart';
import 'golden_helper.dart';

Map<String, dynamic> component(
  String id,
  String type, {
  String region = 'main',
  Map<String, dynamic> properties = const {},
  Map<String, dynamic>? position,
}) =>
    {
      'id': id,
      'type': type,
      'label': id,
      'visible': true,
      'region': region,
      if (position != null) 'position': position,
      'properties': properties,
      'children': <dynamic>[],
    };

Map<String, dynamic> templatePackage({
  required List<Map<String, dynamic>> components,
  String template = 'header-main-sidebar',
  bool standalone = true,
  String? presentationLayout,
}) =>
    {
      'homePageApiName': 'till',
      'pages': [
        {
          'apiName': 'till',
          'variantKey': 'till',
          if (standalone) 'standalonePresentation': true,
          if (presentationLayout != null)
            'presentationLayout': presentationLayout,
          'layout': {
            'mode': 'template',
            'template': template,
            'canvasFillColor': '#f8f8f8',
          },
          'components': components,
        },
      ],
    };

Future<void> pumpPage(
  WidgetTester tester,
  Map<String, dynamic> uiPackage, {
  Size size = const Size(1280, 800),
  bool overlayOpen = false,
  ShellCanvasFit canvasFit = ShellCanvasFit.appScreen,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    home: Scaffold(
      body: RepaintBoundary(
        key: const Key('page'),
        child: UiPageRenderer(
            uiPackage: uiPackage,
            overlayOpen: overlayOpen,
            canvasFit: canvasFit),
      ),
    ),
  ));
  await tester.pump();
}

void main() {
  test('standalone derivation: page lift, component flag, none', () {
    expect(
        pageStandalonePresentation(
            {'standalonePresentation': true, 'components': <dynamic>[]}),
        isTrue);
    expect(
        pageStandalonePresentation({
          'components': [
            component('root', 'smart_container',
                properties: {'standalonePresentation': true})
          ]
        }),
        isTrue);
    expect(pageStandalonePresentation({'components': <dynamic>[]}), isFalse);
    expect(
        pagePresentationLayout({
          'components': [
            component('root', 'smart_container', properties: {
              'standalonePresentation': true,
              'presentationLayout': 'rail-checkout'
            })
          ]
        }),
        'rail-checkout');
  });

  test('templatePlacement clamps like web, all-zero is none', () {
    expect(
        templatePlacement(component('a', 'smart_label', properties: {
          'templatePlacement': {'x': 99999, 'y': -5, 'rotation': 720}
        })),
        (x: 10000.0, y: -5.0, rotation: 360.0));
    expect(
        templatePlacement(component('a', 'smart_label', properties: {
          'templatePlacement': {'x': 0, 'y': 0, 'rotation': 0}
        })),
        isNull);
    expect(templatePlacement(component('a', 'smart_label')), isNull);
  });

  test('extra width: right side moves, covering widens, small stays', () {
    final Map<String, dynamic> cart = component('cart', 'smart_cart',
        position: {'x': 900, 'y': 0, 'width': 380, 'height': 700});
    final Map<String, dynamic> grid = component('grid', 'smart_card_grid',
        position: {'x': 0, 'y': 0, 'width': 880, 'height': 700});
    final Map<String, dynamic> small = component('icon', 'smart_icon',
        position: {'x': 100, 'y': 0, 'width': 64, 'height': 64});
    final double? column = rightColumnStart([cart, grid, small],
        canvasWidth: 1280, canvasHeight: 800);
    expect(column, 900);
    expect(
        extraWidthFrame(cart,
            canvasWidth: 1280, extraWidth: 320, rightColumn: column),
        (left: 1220.0, width: 380.0));
    expect(
        extraWidthFrame(grid,
            canvasWidth: 1280, extraWidth: 320, rightColumn: column),
        (left: 0.0, width: 1200.0));
    expect(
        extraWidthFrame(small,
            canvasWidth: 1280, extraWidth: 320, rightColumn: column),
        (left: 100.0, width: 64.0));
    // No extra width reproduces saved geometry exactly.
    expect(
        extraWidthFrame(cart,
            canvasWidth: 1280, extraWidth: 0, rightColumn: column),
        (left: 900.0, width: 380.0));
  });

  testWidgets('fullscreen template: sidebar minmax(300px,30%), golden',
      (WidgetTester tester) async {
    await pumpPage(
        tester,
        templatePackage(components: [
          component('head', 'smart_label',
              region: 'header', properties: {'textSource': 'Header'}),
          component('main', 'smart_label', properties: {'textSource': 'Main'}),
          component('side', 'smart_label',
              region: 'sidebar', properties: {'textSource': 'Sidebar'}),
        ]));
    final Rect sidebar = tester.getRect(find.text('Sidebar'));
    // 30% of 1280 = 384 wide column at the right edge.
    expect(sidebar.left, greaterThan(1280 - 384 - 40));
    expect(tester.getRect(find.text('Main')).top,
        greaterThan(tester.getRect(find.text('Header')).bottom));
    await expectGolden(
        find.byKey(const Key('page')), 'goldens/fullscreen_template.png');
  });

  testWidgets(
      'rail-checkout: header rail 224, main padded, bottom bar 84, golden',
      (WidgetTester tester) async {
    await pumpPage(
        tester,
        templatePackage(presentationLayout: 'rail-checkout', components: [
          component('nav', 'smart_label',
              region: 'header', properties: {'textSource': 'RailNav'}),
          component('main', 'smart_label',
              properties: {'textSource': 'Products'}),
          component('bar', 'smart_label',
              region: 'sidebar', properties: {'textSource': 'CheckoutBar'}),
        ]));
    expect(tester.getRect(find.text('RailNav')).left, lessThan(224));
    expect(tester.getRect(find.text('Products')).left,
        greaterThanOrEqualTo(224 + 24 - 1));
    final Rect bar = tester.getRect(find.text('CheckoutBar'));
    expect(bar.top, greaterThan(800 - 84 - 40));
    await expectGolden(
        find.byKey(const Key('page')), 'goldens/rail_checkout.png');
  });

  testWidgets('rail phone: 132 rail, 10 main padding; overlay covers grid',
      (WidgetTester tester) async {
    final Map<String, dynamic> uiPackage =
        templatePackage(presentationLayout: 'rail-checkout', components: [
      component('nav', 'smart_label',
          region: 'header', properties: {'textSource': 'RailNav'}),
      component('main', 'smart_label', properties: {'textSource': 'Products'}),
      component('bar', 'smart_label',
          region: 'sidebar', properties: {'textSource': 'CheckoutBar'}),
    ]);
    await pumpPage(tester, uiPackage, size: const Size(500, 800));
    expect(tester.getRect(find.text('Products')).left,
        greaterThanOrEqualTo(132 + 10 - 1));
    await pumpPage(tester, uiPackage,
        size: const Size(500, 800), overlayOpen: true);
    // Overlay sidebar covers the whole grid (basket open).
    expect(tester.getRect(find.text('CheckoutBar')).top, lessThan(100));
  });

  testWidgets('fillRegion expands to region height in fullscreen main',
      (WidgetTester tester) async {
    await pumpPage(
        tester,
        templatePackage(template: 'one-region', components: [
          component('top', 'smart_label', properties: {'textSource': 'Top'}),
          component('fill', 'smart_container',
              properties: {'fillRegion': true, 'backgroundColor': '#ddeeff'}),
        ]));
    final Rect fill = tester.getRect(find.byType(SmartContainer));
    expect(fill.height, greaterThan(600));
    expect(fill.bottom, closeTo(800 - 20, 2));
  });

  testWidgets('templatePlacement translates without changing flow',
      (WidgetTester tester) async {
    await pumpPage(
        tester,
        templatePackage(template: 'one-region', standalone: false, components: [
          component('moved', 'smart_label', properties: {
            'textSource': 'Moved',
            'templatePlacement': {'x': 30, 'y': 12, 'rotation': 0}
          }),
          component('next', 'smart_label', properties: {'textSource': 'Next'}),
        ]));
    expect(tester.getTopLeft(find.text('Moved')).dx, 72); // page edge 30 + 30 + label inset 12
    // Next keeps its flow place, unmoved by the placement above it.
    expect(tester.getTopLeft(find.text('Next')).dx, 42);
    expect(tester.getTopLeft(find.text('Next')).dy, 90.5);
  });

  testWidgets('standalone free-canvas component fills the screen, scale 1',
      (WidgetTester tester) async {
    await pumpPage(tester, {
      'homePageApiName': 'till',
      'pages': [
        {
          'apiName': 'till',
          'variantKey': 'till',
          'standalonePresentation': true,
          'layout': {
            'mode': 'free-canvas',
            'canvasWidth': 640,
            'canvasHeight': 400
          },
          'components': [
            component('root', 'smart_container', properties: {
              'standalonePresentation': true,
              'backgroundColor': '#ddeeff'
            }, position: {
              'x': 10,
              'y': 10,
              'width': 100,
              'height': 100
            }),
          ],
        },
      ],
    });
    final Rect root = tester.getRect(find.byType(SmartContainer));
    expect(root.width, 1280);
    expect(root.height, 800);
  });

  testWidgets('width-first canvas: extra width moves right column',
      (WidgetTester tester) async {
    await pumpPage(
        tester,
        {
          'homePageApiName': 'till',
          'pages': [
            {
              'apiName': 'till',
              'variantKey': 'till',
              'layout': {
                'mode': 'free-canvas',
                'canvasWidth': 1280,
                'canvasHeight': 800
              },
              'components': [
                component('grid', 'smart_label',
                    properties: {'textSource': 'Grid'},
                    position: {'x': 0, 'y': 0, 'width': 880, 'height': 700}),
                component('cart', 'smart_label',
                    properties: {'textSource': 'Cart'},
                    position: {'x': 900, 'y': 0, 'width': 380, 'height': 700}),
              ],
            },
          ],
        },
        size: const Size(1600, 800),
        canvasFit: ShellCanvasFit.widthFirst);
    // Extra 320: cart left 900+320, authored width kept.
    expect(
        tester.getRect(find.text('Cart')).left, greaterThanOrEqualTo(1220 - 1));
  });
}
