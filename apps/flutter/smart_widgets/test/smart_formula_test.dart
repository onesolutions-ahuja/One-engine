import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

class _Values implements SmartFormulaSource {
  _Values(this.values);
  final Object? values;

  @override
  int get offsetMinutes => 0;

  @override
  Object? reference(String scope, List<String> path) =>
      smartWalkPath(values, <String>[scope, ...path]);

  @override
  num aggregate(String function, String object, String field,
          List<(String, Object?)> criteria) =>
      throw const SmartNotHeld('rows');
}

void main() {
  // The GO server runs the same file (formulacases_test.go).
  final Map<String, Object?> file = jsonDecode(
          File('test/fixtures/formula_cases.json').readAsStringSync())
      as Map<String, Object?>;
  for (final Object? item in file['cases']! as List<Object?>) {
    final Map<String, Object?> one = item! as Map<String, Object?>;
    test('formula: ${one['name']}', () {
      expect(smartEvaluate(one['node'], _Values(file['values'])), one['want']);
    });
  }

  test('what only the server knows is never guessed', () {
    expect(
      () => smartEvaluate(<String, Object?>{
        'kind': 'call',
        'name': 'IFERROR',
        'args': <Object?>[
          <String, Object?>{'kind': 'call', 'name': 'VERIFYPIN'},
          <String, Object?>{'kind': 'literal', 'value': 'no'},
        ],
      }, _Values(null)),
      throwsA(isA<SmartNotHeld>()),
    );
  });
}
