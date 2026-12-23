import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

typedef _Json = Map<String, Object?>;

_Json _lit(Object? value) => <String, Object?>{'kind': 'literal', 'value': value};
_Json _ref(String scope, String path) => <String, Object?>{
      'kind': 'reference',
      'scope': scope,
      'path': path.split('.'),
    };
_Json _bin(String operator, _Json left, _Json right) => <String, Object?>{
      'kind': 'binary',
      'operator': operator,
      'left': left,
      'right': right,
    };
_Json _call(String name, List<_Json> args) =>
    <String, Object?>{'kind': 'call', 'name': name, 'args': args};
_Json _step(String name, String object,
        {String alias = '',
        Map<String, _Json> fields = const <String, _Json>{},
        List<_Json> values = const <_Json>[],
        _Json? id,
        List<_Json> body = const <_Json>[],
        List<_Json> elseBody = const <_Json>[],
        _Json? screen}) =>
    <String, Object?>{
      'name': name,
      'object': object,
      'alias': alias,
      'values': values,
      if (id != null) 'id': id,
      if (screen != null) 'screen': screen,
      'fields': <_Json>[
        for (final MapEntry<String, _Json> field in fields.entries)
          <String, Object?>{'field': field.key, 'value': field.value},
      ],
      'body': body,
      'elseBody': elseBody,
    };

final _Json _session = _ref('ThisPage', 'ThisPage.Session.Id');

// A till: tapping a product adds a line to the open sale, or one more.
final List<_Json> _add = <_Json>[
  _step('GETRECORD', 'Cart', alias: 'cart', fields: <String, _Json>{
    'SessionKey': _session,
  }),
  _step('IF', '', values: <_Json>[
    _call('ISBLANK', <_Json>[_ref('object', 'cart.Id')]),
  ], body: <_Json>[
    _step('CREATERECORD', 'Cart', alias: 'cart', fields: <String, _Json>{
      'SessionKey': _session,
    }),
  ]),
  _step('GETRECORD', 'Product', alias: 'product', fields: <String, _Json>{
    'Id': _ref('event', 'event.recordId'),
  }),
  _step('GETRECORD', 'Line', alias: 'line', fields: <String, _Json>{
    'Cart': _ref('object', 'cart.Id'),
    'Product': _ref('event', 'event.recordId'),
  }),
  _step('IF', '', values: <_Json>[
    _call('ISBLANK', <_Json>[_ref('object', 'line.Id')]),
  ], body: <_Json>[
    _step('CREATERECORD', 'Line', fields: <String, _Json>{
      'Cart': _ref('object', 'cart.Id'),
      'SessionKey': _session,
      'Product': _ref('object', 'product.Id'),
      'Name': _ref('object', 'product.Name'),
      'Quantity': _lit(1),
      'Total': _ref('object', 'product.Price'),
    }),
  ], elseBody: <_Json>[
    _step('UPDATERECORD', 'Line',
        id: _ref('object', 'line.Id'),
        fields: <String, _Json>{
          'Quantity': _bin('+', _ref('object', 'line.Quantity'), _lit(1)),
          'Total': _bin('+', _ref('object', 'line.Total'),
              _ref('object', 'product.Price')),
        }),
  ]),
];

_Json _plan() => <String, Object?>{
      'plan': <String, Object?>{
        'actions': <String, Object?>{
          'till/grid/actionFlows': <String, Object?>{'click': _add},
          'till/open/actionFlows': <String, Object?>{
            'click': <_Json>[
              _step('SCREEN', 'Pay', screen: <String, Object?>{
                'page': 'Pay',
                'mode': 'popup',
              }),
              _step('VALUE', 'Note', values: <_Json>[_lit('Paying')]),
            ],
          },
          'till/count/actionFlows': <String, Object?>{
            'click': <_Json>[
              _step('GETRECORD', 'Stock', alias: 's', fields: <String, _Json>{
                'Product': _ref('event', 'event.recordId'),
              }),
            ],
          },
        },
        'formulas': <_Json>[
          <String, Object?>{
            'key': 'till/total/textSource',
            'component': 'total',
            'property': 'textSource',
            'scope': 'text',
            'node': _call('FORMAT', <_Json>[
              _call('SUMIFS', <_Json>[
                _ref('variable', 'Line'),
                _ref('variable', 'Total'),
                _ref('variable', 'SessionKey'),
                _session,
              ]),
              _lit('£0.00'),
            ]),
          },
          <String, Object?>{
            'key': 'till/cart/textSource',
            'component': 'cart',
            'property': 'textSource',
            'scope': 'row',
            'node': _bin('&', _ref('object', 'Line.Quantity'),
                _bin('&', _lit(' x '), _ref('object', 'Line.Product.Name'))),
          },
          <String, Object?>{
            'key': 'till/note/visibleFormula',
            'component': 'note',
            'property': 'visibleFormula',
            'node': _bin('<>', _ref('ThisPage', 'ThisPage.Note.Value'), _lit('')),
          },
        ],
        'queries': <String, Object?>{
          'till/grid': <String, Object?>{
            'object': 'Product',
            'fields': <String>['Name', 'Price'],
          },
          'till/cart': <String, Object?>{
            'object': 'Line',
            'allFields': true,
            'scoped': true,
          },
        },
      },
      'objects': <String, Object?>{
        'Line': <String, Object?>{
          'related': <String, Object?>{'Cart': 'Cart', 'Product': 'Product'},
        },
      },
      'person': <String, Object?>{'offsetMinutes': 0},
    };

_Json _held({List<_Json> carts = const <_Json>[], List<_Json> lines = const <_Json>[]}) =>
    <String, Object?>{
      'sets': <String, Object?>{
        'Cart': <String, Object?>{
          'object': 'Cart',
          'complete': true,
          'criteria': <String, Object?>{'SessionKey': 's1'},
          'rows': carts,
        },
        'Line': <String, Object?>{
          'object': 'Line',
          'complete': true,
          'criteria': <String, Object?>{},
          'parentField': 'Cart',
          'parents': <Object?>[for (final _Json cart in carts) cart['Id']],
          'rows': lines,
        },
        'Total': <String, Object?>{
          'object': 'Line',
          'complete': true,
          'criteria': <String, Object?>{'SessionKey': 's1'},
          'rows': lines,
        },
      },
      'scopes': <String, Object?>{
        'till/cart': carts.isEmpty
            ? <String, Object?>{}
            : <String, Object?>{'Cart': carts.first['Id']},
      },
      'page': <String, Object?>{
        'Session': <String, Object?>{'Id': 's1'},
      },
    };

const _Json _products = <String, Object?>{
  'Records': <Object?>[
    <String, Object?>{'Id': 'p1', 'Name': 'Tea', 'Price': 2.5},
    <String, Object?>{'Id': 'p2', 'Name': 'Cake', 'Price': 4},
  ],
  'Total': 2,
  'NextCursor': '',
};

_Json _lines(List<_Json> rows) => <String, Object?>{
      'Records': rows,
      'Total': rows.length,
      'NextCursor': '',
    };

class _Server implements SmartPageServer {
  final Map<String, Object?> posted = <String, Object?>{};

  @override
  Future<Map<String, Object?>> send(
      String path, Map<String, Object?> body) async {
    posted[path] = body;
    return <String, Object?>{};
  }

  final List<_Json> sent = <_Json>[];
  final List<Completer<_Json>> answers = <Completer<_Json>>[];
  final List<List<String>> asked = <List<String>>[];

  @override
  Future<SmartPageAnswer> pageData(
      String page, _Json values, List<String> changed,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]}) async {
    asked.add(changed);
    return SmartPageAnswer(changed.isEmpty
        ? <String, Object?>{
            'till/grid': _products,
            'till/cart': _lines(<_Json>[]),
            'till/total/textSource': '£0.00',
            'till/total/@text': '£0.00',
            'till/note/visibleFormula': false,
          }
        : <String, Object?>{});
  }

  @override
  Future<_Json> plan(String page) async => _plan();

  @override
  Future<_Json> held(
          String page, _Json values, Map<String, List<String>> shown) async =>
      <String, Object?>{'held': _held()};

  @override
  Future<_Json> action({
    required String page,
    required String bindingKey,
    required String event,
    required _Json values,
    required List<String> changed,
    required String requestId,
    Map<String, Object?> answers = const <String, Object?>{},
  }) {
    sent.add(values);
    final Completer<_Json> answer = Completer<_Json>();
    this.answers.add(answer);
    return answer.future;
  }
}

void main() {
  late _Server server;
  late Map<String, SmartBindingController> bindings;
  late GlobalKey<NavigatorState> navigator;
  late List<SmartScreenRequest> screens;
  late SmartPageSession page;

  SmartBindingController bindingFor(String id) =>
      bindings.putIfAbsent(id, SmartBindingController.new);
  List<String> cart() => <String>[
        for (final _Json? row in bindingFor('cart').value.rows ?? <_Json?>[])
          '${(row!['__props']! as Map<Object?, Object?>)['textSource']}',
      ];
  String? total() => bindingFor('total').value.displayText;
  Future<void> tapProduct(String id) => page.run('grid', 'till/grid/actionFlows',
      'click', <String, Object?>{'recordId': id});

  Future<void> open(WidgetTester tester) async {
    server = _Server();
    bindings = <String, SmartBindingController>{};
    navigator = GlobalKey<NavigatorState>();
    screens = <SmartScreenRequest>[];
    await tester.pumpWidget(MaterialApp(
        navigatorKey: navigator, home: const Scaffold(body: Text('till'))));
    page = SmartPageSession(
      page: 'till',
      server: server,
      bindingFor: bindingFor,
      context: () => navigator.currentContext,
      host: () => navigator.currentContext,
      onSetting: (_, __) {},
      onScreen: (_, SmartScreenRequest request) async {
        screens.add(request);
        return true;
      },
      names: const <String, String>{'note': 'Note'},
    )..start();
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pump(const Duration(milliseconds: 1));
  }

  testWidgets('a tap shows its line and total before the server answers',
      (WidgetTester tester) async {
    await open(tester);
    await tapProduct('p1');
    expect(cart(), <String>['1 x Tea']);
    expect(total(), '£2.50');
    // Fast taps add up, on the sale the first one opened.
    await tapProduct('p1');
    await tapProduct('p2');
    expect(cart(), <String>['2 x Tea', '1 x Cake']);
    expect(total(), '£9.00');
    await tester.pump();
    // They are sent one after the other.
    expect(server.sent.length, 1);

    // The answer of the first: the others stay on top of it.
    final _Json line = <String, Object?>{
      'Id': 'l1',
      'Cart': 'c1',
      'SessionKey': 's1',
      'Product': 'p1',
      'Name': 'Tea',
      'Quantity': 1,
      'Total': 2.5,
    };
    final List<_Json> carts = <_Json>[
      <String, Object?>{'Id': 'c1', 'SessionKey': 's1'},
    ];
    server.answers[0].complete(<String, Object?>{
      'Created': <Object?>[
        <String, Object?>{'Object': 'Cart', 'ID': 'c1'},
        <String, Object?>{'Object': 'Line', 'ID': 'l1'},
      ],
      'changedData': <String, Object?>{
        'till/cart': _lines(<_Json>[
          <String, Object?>{
            ...line,
            '__props': <String, Object?>{'textSource': '1 x Tea'},
          },
        ]),
        'till/total/textSource': '£2.50',
        'till/total/@text': '£2.50',
      },
      'held': _held(carts: carts, lines: <_Json>[line]),
    });
    await tester.pump();
    await tester.pump();
    expect(cart(), <String>['2 x Tea', '1 x Cake']);
    expect(total(), '£9.00');
    expect(server.sent.length, 2);
    page.close();
  });

  testWidgets('a tap that is refused is taken back',
      (WidgetTester tester) async {
    await open(tester);
    await tapProduct('p1');
    expect(cart(), <String>['1 x Tea']);
    await tester.pump();
    server.answers[0].completeError(const SmartPageError('Till is closed'));
    await tester.pump();
    await tester.pump();
    expect(cart(), isEmpty);
    expect(total(), '£0.00');
    expect(find.text('Till is closed'), findsOneWidget);
    page.close();
  });

  testWidgets('a tap that only changes the screen asks the server nothing',
      (WidgetTester tester) async {
    await open(tester);
    expect(bindingFor('note').value.visible, isFalse);
    await page.run('open', 'till/open/actionFlows', 'click', null);
    expect(screens.single.page, 'Pay');
    expect(bindingFor('note').value.value, 'Paying');
    expect(bindingFor('note').value.visible, isTrue);
    await tester.pump(const Duration(milliseconds: 1));
    expect(server.sent, isEmpty);
    page.close();
  });

  testWidgets('a tap that reads rows not held waits for the server',
      (WidgetTester tester) async {
    await open(tester);
    unawaited(page.run('count', 'till/count/actionFlows', 'click',
        <String, Object?>{'recordId': 'p1'}));
    await tester.pump();
    expect(server.sent.length, 1);
    expect(cart(), isEmpty);
    server.answers[0].complete(<String, Object?>{});
    await tester.pump();
    page.close();
  });
}
