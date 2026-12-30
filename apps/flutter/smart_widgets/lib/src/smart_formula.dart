// The app's formulas, worked out on the device: a copy of the GO server's
// evaluator (go-runtime/engine/expr.go), value rules included, so a tap
// can show its result before the server has answered. The same cases are
// tested on both sides (test/fixtures/formula_cases.json).

import 'dart:convert';
import 'dart:math' as math;

/// The device does not hold what is asked: only the server can answer.
class SmartNotHeld implements Exception {
  const SmartNotHeld(this.reason);
  final String reason;
  @override
  String toString() => 'not held: $reason';
}

/// A formula that is wrong for these values (division by zero).
class SmartFormulaError implements Exception {
  const SmartFormulaError(this.reason);
  final String reason;
  @override
  String toString() => reason;
}

/// What a formula reads from outside itself.
abstract class SmartFormulaSource {
  Object? reference(String scope, List<String> path);

  /// COUNTIFS, SUMIFS, AVERAGEIFS, MINIFS, MAXIFS.
  num aggregate(String function, String object, String field,
      List<(String, Object?)> criteria);

  /// The person's clock: minutes ahead of UTC.
  int get offsetMinutes;
}

bool smartIsBlank(Object? value) => value == null || value == '';

bool smartTruthy(Object? value) {
  if (value == null) return false;
  if (value is bool) return value;
  if (value is num) return value != 0 && !value.isNaN;
  if (value is String) {
    final String text = value.trim();
    return text.isNotEmpty && text != '0' && text.toUpperCase() != 'FALSE';
  }
  return true;
}

/// 2.0 is 2 everywhere, on phones too.
num _tidy(num value) =>
    value is double && value.isFinite && value == value.truncateToDouble() &&
            value.abs() < 1e15
        ? value.toInt()
        : value;

num smartCleanNumber(num value) {
  final double number = value.toDouble();
  if (!number.isFinite || number.abs() > 1e290) return number;
  return _tidy((number * 1e10).roundToDouble() / 1e10);
}

num smartToNumber(Object? value) {
  if (value == null) return 0;
  if (value is bool) return value ? 1 : 0;
  if (value is num) return value;
  if (value is String) {
    final String text = value.trim();
    if (text.isEmpty) return 0;
    final double? number = double.tryParse(text);
    if (number == null) throw SmartFormulaError('"$value" is not a number');
    return _tidy(number);
  }
  throw SmartFormulaError('${value.runtimeType} is not a number');
}

num? _numberOrBlank(Object? value) {
  if (value is String) {
    final String text = value.trim();
    if (text.isEmpty) return 0;
    if (text.toUpperCase() == 'TRUE') return 1;
    if (text.toUpperCase() == 'FALSE') return 0;
    return double.tryParse(text);
  }
  if (value == null || value is bool || value is num) {
    return smartToNumber(value);
  }
  return null;
}

bool smartValuesEqual(Object? left, Object? right) {
  if (smartIsBlank(left) && smartIsBlank(right)) return true;
  final num? a = _numberOrBlank(left);
  final num? b = _numberOrBlank(right);
  if (a != null && b != null) return a == b;
  if (left is String && right is String) {
    return left.toLowerCase() == right.toLowerCase();
  }
  if (left is! Map && left is! List && right is! Map && right is! List) {
    return false;
  }
  return jsonEncode(left) == jsonEncode(right);
}

int smartCompareValues(Object? left, Object? right) {
  final num? a = _numberOrBlank(left);
  final num? b = _numberOrBlank(right);
  if (a != null && b != null) return a < b ? -1 : (a > b ? 1 : 0);
  return smartToText(left)
      .toLowerCase()
      .compareTo(smartToText(right).toLowerCase());
}

String smartFormatNumber(num value) {
  if (value.isNaN) return 'NaN';
  if (value.isInfinite) return value > 0 ? 'Infinity' : '-Infinity';
  final num clean = smartCleanNumber(value);
  if (clean is int) return '$clean';
  final String text = '$clean';
  if (!text.contains('e')) return text;
  final String fixed = clean.toStringAsFixed(clean.abs() >= 1e15 ? 0 : 10);
  return fixed.contains('.')
      ? fixed.replaceFirst(RegExp(r'\.?0+$'), '')
      : fixed;
}

String smartToText(Object? value) {
  if (value == null) return '';
  if (value is bool) return value ? 'TRUE' : 'FALSE';
  if (value is String) return value;
  if (value is num) return smartFormatNumber(value);
  return jsonEncode(value);
}

/// A field of a row, any case; missing reads as blank.
Object? smartFieldOf(Object? value, String field) {
  if (value is Map) {
    if (value.containsKey(field)) return value[field];
    final String wanted = field.toLowerCase();
    for (final MapEntry<Object?, Object?> entry in value.entries) {
      if ('${entry.key}'.toLowerCase() == wanted) return entry.value;
    }
  } else if (value is List) {
    final int? index = int.tryParse(field);
    if (index != null && index >= 0 && index < value.length) {
      return value[index];
    }
  }
  return null;
}

Object? smartWalkPath(Object? value, Iterable<String> path) {
  Object? current = value;
  for (final String part in path) {
    if (current == null) return null;
    current = smartFieldOf(current, part);
  }
  return current;
}

/// A reference's path without its scope name (@ThisPage.Box.Value).
List<String> smartReferencePath(Map<Object?, Object?> node) {
  final Object? saved = node['path'];
  final List<String> path = <String>[
    if (saved is List)
      for (final Object? part in saved) '$part',
  ];
  return path.length > 1 &&
          path.first.toLowerCase() == '${node['scope']}'.toLowerCase()
      ? path.sublist(1)
      : path;
}

String? smartNameArgument(Object? node) {
  if (node is! Map) return null;
  if (node['kind'] == 'literal') {
    final Object? value = node['value'];
    return value is String && value.isNotEmpty ? value : null;
  }
  if (node['kind'] != 'reference') return null;
  final List<String> path = smartReferencePath(node);
  return path.isEmpty ? null : path.last;
}

String? smartObjectArgument(Object? node) {
  if (node is Map && node['kind'] == 'reference') {
    final List<String> path = smartReferencePath(node);
    return path.isEmpty ? null : path.first;
  }
  return smartNameArgument(node);
}

const Set<String> smartAggregates = <String>{
  'COUNTIFS',
  'SUMIFS',
  'AVERAGEIFS',
  'MINIFS',
  'MAXIFS',
};

/// Works one saved formula out.
Object? smartEvaluate(Object? node, SmartFormulaSource source) {
  if (node is! Map) return null;
  switch (node['kind']) {
    case 'literal':
      return node['value'];
    case 'reference':
      return source.reference('${node['scope']}', smartReferencePath(node));
    case 'unary':
      final Object? value = smartEvaluate(node['value'], source);
      return switch ('${node['operator']}'.toUpperCase()) {
        'NOT' => !smartTruthy(value),
        '-' => smartCleanNumber(-smartToNumber(value)),
        '+' => smartCleanNumber(smartToNumber(value)),
        final String other =>
          throw SmartFormulaError('unknown unary operator $other'),
      };
    case 'binary':
      return _binary(node, source);
    case 'call':
      return _call(node, source);
  }
  throw SmartFormulaError('unknown expression kind ${node['kind']}');
}

Object? _binary(Map<Object?, Object?> node, SmartFormulaSource source) {
  final String operator = '${node['operator']}'.toUpperCase();
  final Object? left = smartEvaluate(node['left'], source);
  if (operator == 'AND' && !smartTruthy(left)) return false;
  if (operator == 'OR' && smartTruthy(left)) return true;
  final Object? right = smartEvaluate(node['right'], source);
  switch (operator) {
    case 'AND' || 'OR':
      return smartTruthy(right);
    case '=' || '==':
      return smartValuesEqual(left, right);
    case '<>' || '!=':
      return !smartValuesEqual(left, right);
    case '>':
      return smartCompareValues(left, right) > 0;
    case '>=':
      return smartCompareValues(left, right) >= 0;
    case '<':
      return smartCompareValues(left, right) < 0;
    case '<=':
      return smartCompareValues(left, right) <= 0;
    case '&':
      return smartToText(left) + smartToText(right);
  }
  final num a = smartToNumber(left);
  final num b = smartToNumber(right);
  if ((operator == '/' || operator == '%') && b == 0) {
    throw const SmartFormulaError('division by zero');
  }
  return smartCleanNumber(switch (operator) {
    '+' => a + b,
    '-' => a - b,
    '*' => a * b,
    '/' => a / b,
    '%' => a.remainder(b),
    '^' => math.pow(a.toDouble(), b.toDouble()),
    _ => throw SmartFormulaError('unknown operator $operator'),
  });
}

Object? _call(Map<Object?, Object?> node, SmartFormulaSource source) {
  final String name = '${node['name']}'.toUpperCase();
  final Object? saved = node['args'];
  final List<Object?> nodes = saved is List ? saved : const <Object?>[];
  void count(int least, [int? most]) {
    if (nodes.length < least || (most != null && nodes.length > most)) {
      throw SmartFormulaError('$name has the wrong number of arguments');
    }
  }

  Object? at(int index) =>
      index < nodes.length ? smartEvaluate(nodes[index], source) : null;

  switch (name) {
    case 'IF':
      count(2, 3);
      return smartTruthy(at(0)) ? at(1) : at(2);
    case 'IFERROR':
      count(2, 2);
      try {
        return at(0);
      } on SmartFormulaError {
        return at(1);
      }
    case 'BLANKVALUE':
      count(2, 2);
      final Object? value = at(0);
      return smartIsBlank(value) ? at(1) : value;
    case 'NULLVALUE':
      count(2, 2);
      return at(0) ?? at(1);
    case 'AND' || 'OR':
      count(1);
      for (int index = 0; index < nodes.length; index++) {
        if (smartTruthy(at(index)) == (name == 'OR')) return name == 'OR';
      }
      return name == 'AND';
    case 'COLLECTION':
      count(1);
      return <Object?>[
        for (int index = 1; index < nodes.length; index++)
          if (at(index) case final Object? value when !smartIsBlank(value))
            value,
      ];
    case 'TENANT':
      return null;
    case 'ISNEW':
      return true;
    case 'ISCHANGED':
      return false;
    case 'PRIORVALUE':
      return null;
    case 'TABLE' || 'VERIFYPIN' || 'PINSTATUS' || 'CHANGEPIN' || 'CONNECTED' || 'FLOW' || 'RANDBETWEEN':
      throw SmartNotHeld('$name runs on the server');
  }
  if (smartAggregates.contains(name)) return _aggregate(name, nodes, source);
  return _function(name, <Object?>[
    for (int index = 0; index < nodes.length; index++) at(index),
  ], source, count);
}

/// A criteria field: Lookup.Field keeps its lookup.
String? smartCriterionName(Object? node, String object) {
  final String? name = smartNameArgument(node);
  if (name == null || (node! as Map<Object?, Object?>)['kind'] == 'literal') {
    return name;
  }
  final List<String> path = smartReferencePath(node as Map<Object?, Object?>);
  return path.length > 1 && path.first.toLowerCase() != object.toLowerCase()
      ? path.join('.')
      : name;
}

num _aggregate(String name, List<Object?> nodes, SmartFormulaSource source) {
  final String? object =
      nodes.isEmpty ? null : smartObjectArgument(nodes.first);
  if (object == null) throw SmartFormulaError('$name has no object');
  List<Object?> rest = nodes.sublist(1);
  String field = '';
  if (name != 'COUNTIFS') {
    final String? named = rest.isEmpty ? null : smartNameArgument(rest.first);
    if (named == null) throw SmartFormulaError('$name has no value field');
    field = named;
    rest = rest.sublist(1);
  }
  if (rest.length.isOdd) {
    throw SmartFormulaError('$name expects field and value pairs');
  }
  return smartCleanNumber(
      source.aggregate(name, object, field, <(String, Object?)>[
    for (int index = 0; index < rest.length; index += 2)
      (
        smartCriterionName(rest[index], object) ??
            (throw SmartFormulaError('$name criteria is not a field')),
        smartEvaluate(rest[index + 1], source),
      ),
  ]));
}

num _roundAway(num value, int digits) {
  final double scale = math.pow(10.0, digits).toDouble();
  return smartCleanNumber((value * scale).roundToDouble() / scale);
}

Object? _function(String name, List<Object?> args, SmartFormulaSource source,
    void Function(int, [int?]) count) {
  String text(int index) =>
      index < args.length ? smartToText(args[index]) : '';
  num number(int index) => index < args.length ? smartToNumber(args[index]) : 0;
  int whole(int index) => number(index).truncate();
  Object? first() {
    count(1);
    return args.first;
  }

  switch (name) {
    case 'NOT':
      return !smartTruthy(first());
    case 'ISBLANK':
      return smartIsBlank(first());
    case 'ISNULL':
      return first() == null;
    case 'ISNUMBER':
      final Object? value = first();
      return value is num ||
          (value is String &&
              value.trim().isNotEmpty &&
              double.tryParse(value.trim()) != null) ||
          (value is String && value.isNotEmpty && value.trim().isEmpty);
    case 'TEXT':
      count(1, 2);
      return text(1).isNotEmpty
          ? smartFormatValue(args[0], text(1))
          : text(0);
    case 'FORMAT':
      count(2, 2);
      return smartFormatValue(args[0], text(1));
    case 'VALUE':
      return smartCleanNumber(smartToNumber(first()));
    case 'LEN':
      count(1, 1);
      return text(0).runes.length;
    case 'CHAR':
      count(1, 1);
      return String.fromCharCode(whole(0));
    case 'LOWER':
      return text(0).toLowerCase();
    case 'UPPER':
      return text(0).toUpperCase();
    case 'PROPER':
      return _proper(text(0));
    case 'LEFT' || 'RIGHT':
      count(2, 2);
      final List<int> letters = text(0).runes.toList();
      final int take = whole(1).clamp(0, letters.length);
      return String.fromCharCodes(name == 'LEFT'
          ? letters.sublist(0, take)
          : letters.sublist(letters.length - take));
    case 'MID':
      count(3, 3);
      final List<int> letters = text(0).runes.toList();
      final int from = math.max(0, whole(1) - 1);
      if (from > letters.length) return '';
      return String.fromCharCodes(letters.sublist(
          from, (from + whole(2)).clamp(from, letters.length)));
    case 'FIND':
      count(2, 3);
      final List<int> letters = text(1).runes.toList();
      final int start = args.length == 3 ? math.max(0, whole(2) - 1) : 0;
      if (start > letters.length) return 0;
      final String rest = String.fromCharCodes(letters.sublist(start));
      final int index = rest.indexOf(text(0));
      return index < 0
          ? 0
          : start + rest.substring(0, index).runes.length + 1;
    case 'SUBSTITUTE':
      count(3, 4);
      if (args.length == 3) {
        if (text(1).isEmpty) throw const SmartNotHeld('SUBSTITUTE of nothing');
        return text(0).replaceAll(text(1), text(2));
      }
      return _substitute(text(0), text(1), text(2), whole(3));
    case 'TRIM':
      return text(0).trim().split(RegExp(r'\s+')).join(' ');
    case 'LPAD' || 'RPAD':
      count(2, 3);
      final int length = whole(1);
      final String pad = text(2).isEmpty ? ' ' : text(2);
      String value = text(0);
      while (value.runes.length < length) {
        value = name == 'LPAD' ? pad + value : value + pad;
      }
      final List<int> letters = value.runes.toList();
      if (length < 0 || letters.length <= length) return value;
      return String.fromCharCodes(name == 'LPAD'
          ? letters.sublist(letters.length - length)
          : letters.sublist(0, length));
    case 'CONCAT' || 'CONCATENATE':
      return args.map(smartToText).join();
    case 'CONTAINS':
      count(2, 2);
      return text(0).toLowerCase().contains(text(1).toLowerCase());
    case 'BEGINS':
      count(2, 2);
      return text(0).toLowerCase().startsWith(text(1).toLowerCase());
    case 'ISPICKVAL':
      count(2, 2);
      return smartValuesEqual(args[0], args[1]);
    case 'INCLUDES':
      count(2, 2);
      return text(0).split(';').any((String part) =>
          part.trim().toLowerCase() == text(1).trim().toLowerCase());
    case 'SUM' || 'MIN' || 'MAX':
      count(1);
      final List<num> numbers = <num>[
        for (final Object? arg in args)
          if (arg is List)
            for (final Object? item in arg) smartToNumber(item)
          else
            smartToNumber(arg),
      ];
      if (numbers.isEmpty) return 0;
      return smartCleanNumber(numbers.reduce((num a, num b) => switch (name) {
            'SUM' => a + b,
            'MIN' => b < a ? b : a,
            _ => b > a ? b : a,
          }));
    case 'ROUND':
      count(1, 2);
      return _roundAway(number(0), whole(1));
    case 'ROUNDUP' || 'ROUNDDOWN':
      count(1, 2);
      final double scale = math.pow(10.0, whole(1)).toDouble();
      final double size = number(0).abs() * scale;
      final double moved =
          name == 'ROUNDUP' ? size.ceilToDouble() : size.floorToDouble();
      return smartCleanNumber((number(0) < 0 ? -moved : moved) / scale);
    case 'ABS':
      return smartCleanNumber(number(0).abs());
    case 'INT':
      return smartCleanNumber(number(0).truncateToDouble());
    case 'FLOOR':
      return smartCleanNumber(number(0).floorToDouble());
    case 'CEILING':
      return smartCleanNumber(number(0).ceilToDouble());
    case 'MOD':
      count(2, 2);
      if (number(1) == 0) throw const SmartFormulaError('MOD by zero');
      return smartCleanNumber(number(0).remainder(number(1)));
    case 'DATE':
      count(3, 3);
      final DateTime date = DateTime.utc(whole(0), whole(1), whole(2));
      if (date.year != whole(0) ||
          date.month != whole(1) ||
          date.day != whole(2)) {
        throw const SmartFormulaError('DATE is not a real date');
      }
      return _day(date);
    case 'DATEVALUE':
      return _day(_Moment.parse(first()).wall);
    case 'TODAY':
      return _day(_now(source));
    case 'NOW':
      final DateTime now = _now(source);
      return _Moment(
        DateTime.utc(now.year, now.month, now.day, now.hour, now.minute),
        source.offsetMinutes,
        false,
      ).text;
    case 'TIMENOW':
      return _time(_now(source));
    case 'TIMEVALUE':
      return _time(_parseTime(first()));
    case 'DAY':
      return _Moment.parse(first()).wall.day;
    case 'MONTH':
      return _Moment.parse(first()).wall.month;
    case 'YEAR':
      return _Moment.parse(first()).wall.year;
    case 'WEEKDAY':
      return _Moment.parse(first()).wall.weekday % 7 + 1; // 1 = Sunday
    case 'HOUR':
      return _parseTime(first()).hour;
    case 'MINUTE':
      return _parseTime(first()).minute;
    case 'SECOND':
      return _parseTime(first()).second;
    case 'ADDDAYS' || 'ADDMONTHS':
      count(2, 2);
      final _Moment moment = _Moment.parse(args[0]);
      final DateTime wall = moment.wall;
      final bool days = name == 'ADDDAYS';
      return _Moment(
        DateTime.utc(
          wall.year,
          wall.month + (days ? 0 : whole(1)),
          wall.day + (days ? whole(1) : 0),
          wall.hour,
          wall.minute,
          wall.second,
        ),
        moment.offset,
        moment.dateOnly,
      ).text;
  }
  throw SmartNotHeld('$name runs on the server');
}

String _proper(String text) {
  final StringBuffer out = StringBuffer();
  bool start = true;
  for (final int rune in text.toLowerCase().runes) {
    final String letter = String.fromCharCode(rune);
    final bool word = RegExp(r'[\p{L}\p{Nd}]', unicode: true).hasMatch(letter);
    out.write(word && start ? letter.toUpperCase() : letter);
    start = !word;
  }
  return out.toString();
}

String _substitute(String text, String old, String next, int occurrence) {
  if (old.isEmpty || occurrence < 1) return text;
  int from = 0;
  for (int count = 1;; count++) {
    final int at = text.indexOf(old, from);
    if (at < 0) return text;
    if (count == occurrence) {
      return text.substring(0, at) + next + text.substring(at + old.length);
    }
    from = at + old.length;
  }
}

String _two(int value) => '$value'.padLeft(2, '0');
String _day(DateTime date) =>
    '${'${date.year}'.padLeft(4, '0')}-${_two(date.month)}-${_two(date.day)}';
String _time(DateTime date) =>
    '${_two(date.hour)}:${_two(date.minute)}:${_two(date.second)}';

/// Now, as the person's clock shows it.
DateTime _now(SmartFormulaSource source) =>
    DateTime.now().toUtc().add(Duration(minutes: source.offsetMinutes));

/// A date or a time as written: the wall clock and its own offset.
class _Moment {
  const _Moment(this.wall, this.offset, this.dateOnly);

  final DateTime wall;
  final int offset;
  final bool dateOnly;

  static DateTime _real(int year, int month, int day,
      [int hour = 0, int minute = 0, int second = 0]) {
    final DateTime date =
        DateTime.utc(year, month, day, hour, minute, second);
    if (date.month != month ||
        date.day != day ||
        date.hour != hour ||
        date.minute != minute) {
      throw const SmartFormulaError('not a date');
    }
    return date;
  }

  static _Moment parse(Object? value) {
    final String text = smartToText(value).trim();
    int part(RegExpMatch match, int group) =>
        int.parse(match.group(group) ?? '0');
    RegExpMatch? match =
        RegExp(r'^(\d{4})([-/])(\d{2})\2(\d{2})$').firstMatch(text);
    if (match != null) {
      return _Moment(
          _real(part(match, 1), part(match, 3), part(match, 4)), 0, true);
    }
    match = RegExp(r'^(\d{2})([-/])(\d{2})\2(\d{4})$').firstMatch(text);
    if (match != null) {
      return _Moment(
          _real(part(match, 4), part(match, 3), part(match, 1)), 0, true);
    }
    match = RegExp(r'^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})'
            r'(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$')
        .firstMatch(text);
    if (match == null) throw SmartFormulaError('"$text" is not a date');
    final String zone = match.group(7) ?? 'Z';
    final int offset = zone == 'Z'
        ? 0
        : (zone.startsWith('-') ? -1 : 1) *
            (int.parse(zone.substring(1, 3)) * 60 +
                int.parse(zone.substring(4, 6)));
    return _Moment(
      _real(part(match, 1), part(match, 2), part(match, 3), part(match, 4),
          part(match, 5), part(match, 6)),
      offset,
      false,
    );
  }

  String get text {
    if (dateOnly) return _day(wall);
    final String zone = offset == 0
        ? 'Z'
        : '${offset < 0 ? '-' : '+'}${_two(offset.abs() ~/ 60)}:'
            '${_two(offset.abs() % 60)}';
    return '${_day(wall)}T${_time(wall)}$zone';
  }
}

DateTime _parseTime(Object? value) {
  final String text = smartToText(value).trim();
  final RegExpMatch? match =
      RegExp(r'^(\d{1,2}):(\d{2})(?::(\d{2}))?(?: (AM|PM))?$')
          .firstMatch(text);
  if (match == null) return _Moment.parse(value).wall;
  int hour = int.parse(match.group(1)!);
  final String? half = match.group(4);
  if (half != null) hour = hour % 12 + (half == 'PM' ? 12 : 0);
  return DateTime.utc(0, 1, 1, hour, int.parse(match.group(2)!),
      int.parse(match.group(3) ?? '0'));
}

const List<String> _months = <String>[
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];

/// FORMAT(value, pattern), exactly as the web page works it out
/// (FormulaFormat.ts): blank gives '', a negative number keeps its sign in
/// front of any prefix (-£3.30), MM is the month and mm the minutes, and a
/// value that does not suit the pattern is its text.
String smartFormatValue(Object? value, String pattern) {
  final String plain = smartToText(value);
  if (plain.isEmpty || pattern.isEmpty) return plain;
  final RegExpMatch? match = RegExp(
          r'^([^0#.,]*)([#,]*0[0,]*)(?:\.(0+))?(%?)([^0#]*)$')
      .firstMatch(pattern);
  if (match != null) {
    num number;
    try {
      number = smartToNumber(value);
    } on SmartFormulaError {
      return plain;
    }
    if (!number.isFinite) return plain;
    final String whole = match.group(2)!;
    final int decimals = (match.group(3) ?? '').length;
    if (match.group(4)!.isNotEmpty) number = number * 100;
    final num rounded = _roundAway(number, decimals);
    final List<String> parts =
        rounded.abs().toStringAsFixed(decimals).split('.');
    parts[0] =
        parts[0].padLeft('0'.allMatches(whole).length, '0');
    if (whole.contains(',')) {
      parts[0] = parts[0].replaceAllMapped(
          RegExp(r'\B(?=(\d{3})+$)'), (Match match) => ',');
    }
    return '${rounded < 0 ? '-' : ''}${match.group(1)}${parts.join('.')}'
        '${match.group(4)}${match.group(5)}';
  }
  final RegExp token = RegExp('YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|mm|ss');
  if (!token.hasMatch(pattern)) return plain;
  final DateTime wall;
  try {
    wall = _parseTime(value);
  } on SmartFormulaError {
    return plain;
  }
  return pattern.replaceAllMapped(
      token,
      (Match match) => switch (match.group(0)!) {
            'YYYY' => '${wall.year}'.padLeft(4, '0'),
            'YY' => _two(wall.year % 100),
            'MMMM' => _months[wall.month - 1],
            'MMM' => _months[wall.month - 1].substring(0, 3),
            'MM' => _two(wall.month),
            'M' => '${wall.month}',
            'DD' => _two(wall.day),
            'D' => '${wall.day}',
            'HH' => _two(wall.hour),
            'H' => '${wall.hour}',
            'mm' => _two(wall.minute),
            _ => _two(wall.second),
          });
}
