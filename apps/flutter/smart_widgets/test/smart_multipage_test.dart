// Which page of a MultiPage is open: the Active tab setting, a tab asked
// for by SCREEN, and the tab numbers SCREEN uses.
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

void main() {
  testWidgets('the Active tab setting opens its page; a newer value wins',
      (WidgetTester tester) async {
    final SmartBindingController binding = SmartBindingController();
    Future<void> show(String active) => tester.pumpWidget(Directionality(
          textDirection: TextDirection.ltr,
          child: SmartMultipage(
            binding: binding,
            multiPageTabBar: false,
            multiPageActive: active,
            pages: const <SmartMultipagePage>[
              SmartMultipagePage(
                  pageKey: 'Vendors', child: SizedBox(key: Key('vendors'))),
              SmartMultipagePage(
                  pageKey: 'Orders', child: SizedBox(key: Key('orders'))),
              SmartMultipagePage(
                  pageKey: 'Bills', child: SizedBox(key: Key('bills'))),
            ],
          ),
        ));
    await show('');
    expect(find.byKey(const Key('vendors')), findsOneWidget);
    await show('orders');
    expect(find.byKey(const Key('orders')), findsOneWidget);
    // SCREEN(page, MultiPage, 2) wins over the setting ...
    binding.setValue('Bills');
    await tester.pump();
    expect(find.byKey(const Key('bills')), findsOneWidget);
    // ... until the setting gives another page.
    await show('Vendors');
    expect(find.byKey(const Key('vendors')), findsOneWidget);
    binding.setValue('Orders');
    await tester.pump();
    expect(find.byKey(const Key('orders')), findsOneWidget);
  });

  test('a tab keeps its own number', () {
    expect(
        smartPageTabs(<Object?>[
          <String, Object?>{
            'label': 'Till',
            'properties': <String, Object?>{'pageKey': 'Sale'},
            'builder': <String, Object?>{'pageIndex': 0},
          },
          <String, Object?>{
            'label': 'Online',
            'builder': <String, Object?>{'pageIndex': 3},
          },
        ]),
        <String>['Sale', '', '', 'Online']);
  });
}
