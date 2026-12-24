// Hand-written rendering for Smart Cart (`smart_cart`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_cart + smart/shared). The generator never overwrites this
// file; generated properties live in smart_cart.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_types.dart';

part 'smart_cart.props.g.dart';

/// Smart Cart (`smart_cart`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_cart.props.g.dart; see README.md for the full API.
class SmartCart extends SmartCartProps {
  const SmartCart({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.customButton3Alignment,
    super.customButton3Bold,
    super.customButton3BorderColor,
    super.customButton3Fill,
    super.customButton3Height,
    super.customButton3Placement,
    super.customButton3Radius,
    super.customButton3Shadow,
    super.customButton3Shape,
    super.customButton3TextColor,
    super.customButton3TextSize,
    super.customButton3Width,
    super.customButton3WrapText,
    super.fontFamily,
    super.autoRecordScope,
    super.backgroundColor,
    super.badgeText,
    super.borderColor,
    super.cardsPerRow,
    super.cartColumn1Alignment,
    super.cartColumn1Bold,
    super.cartColumn1CellFill,
    super.cartColumn1CellTextColor,
    super.cartColumn1Header,
    super.cartColumn1HeaderFill,
    super.cartColumn1HeaderTextColor,
    super.cartColumn1TextSize,
    super.cartColumn1Width,
    super.cartColumn2Alignment,
    super.cartColumn2Bold,
    super.cartColumn2CellFill,
    super.cartColumn2CellTextColor,
    super.cartColumn2Header,
    super.cartColumn2HeaderFill,
    super.cartColumn2HeaderTextColor,
    super.cartColumn2TextSize,
    super.cartColumn2Width,
    super.cartColumn3Alignment,
    super.cartColumn3Bold,
    super.cartColumn3CellFill,
    super.cartColumn3CellTextColor,
    super.cartColumn3Header,
    super.cartColumn3HeaderFill,
    super.cartColumn3HeaderTextColor,
    super.cartColumn3TextSize,
    super.cartColumn3Width,
    super.cartColumn4Alignment,
    super.cartColumn4Bold,
    super.cartColumn4CellFill,
    super.cartColumn4CellTextColor,
    super.cartColumn4Header,
    super.cartColumn4HeaderFill,
    super.cartColumn4HeaderTextColor,
    super.cartColumn4TextSize,
    super.cartColumn4Width,
    super.cartColumn5Alignment,
    super.cartColumn5Bold,
    super.cartColumn5CellFill,
    super.cartColumn5CellTextColor,
    super.cartColumn5Header,
    super.cartColumn5HeaderFill,
    super.cartColumn5HeaderTextColor,
    super.cartColumn5TextSize,
    super.cartColumn5Width,
    super.cartSupportingSource,
    super.collectionFormula,
    super.column2Source,
    super.column3Source,
    super.column4Source,
    super.column5Source,
    super.columnVisibility,
    super.contextApiName,
    super.currencyCode,
    super.customButton1Alignment,
    super.customButton1Bold,
    super.customButton1BorderColor,
    super.customButton1Fill,
    super.customButton1Height,
    super.customButton1Label,
    super.customButton1OffsetX,
    super.customButton1OffsetY,
    super.customButton1Placement,
    super.customButton1Radius,
    super.customButton1Shadow,
    super.customButton1Shape,
    super.customButton1TextColor,
    super.customButton1TextSize,
    super.customButton1Visible,
    super.customButton1Width,
    super.customButton1WrapText,
    super.customButton2Alignment,
    super.customButton2Bold,
    super.customButton2BorderColor,
    super.customButton2Fill,
    super.customButton2Height,
    super.customButton2Label,
    super.customButton2OffsetX,
    super.customButton2OffsetY,
    super.customButton2Placement,
    super.customButton2Radius,
    super.customButton2Shadow,
    super.customButton2Shape,
    super.customButton2TextColor,
    super.customButton2TextSize,
    super.customButton2Visible,
    super.customButton2Width,
    super.customButton2WrapText,
    super.customButton3OffsetX,
    super.customButton3OffsetY,
    super.customButton4OffsetX,
    super.customButton4OffsetY,
    super.discountLabel,
    super.discountValue,
    super.emptySubtitle,
    super.emptyText,
    super.footerAlignment,
    super.footerBackgroundColor,
    super.footerBold,
    super.footerBorderColor,
    super.footerHeight,
    super.footerOffsetX,
    super.footerOffsetY,
    super.footerTextColor,
    super.footerTextSize,
    super.footerWidth,
    super.footerWrapText,
    super.headerAlignment,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerBoxHeight,
    super.headerBoxWidth,
    super.headerOffsetX,
    super.headerOffsetY,
    super.headerRadius,
    super.headerShadow,
    super.headerTextColor,
    super.headerTextSize,
    super.headerWrapText,
    super.height,
    super.imageBackgroundColor,
    super.imageBorderColor,
    super.imageFill,
    super.imageHeight,
    super.imageOffsetX,
    super.imageOffsetY,
    super.imagePlacement,
    super.imageRadius,
    super.imageShadow,
    super.imageSource,
    super.imageWidth,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.qtyBoxOffsetX,
    super.qtyBoxOffsetY,
    super.qtyDecreaseAlignment,
    super.qtyDecreaseBold,
    super.qtyDecreaseBorderColor,
    super.qtyDecreaseFill,
    super.qtyDecreaseHeight,
    super.qtyDecreaseOffsetX,
    super.qtyDecreaseOffsetY,
    super.qtyDecreasePlacement,
    super.qtyDecreaseRadius,
    super.qtyDecreaseShape,
    super.qtyDecreaseTextColor,
    super.qtyDecreaseTextSize,
    super.qtyDecreaseVisible,
    super.qtyDecreaseWidth,
    super.qtyIncreaseAlignment,
    super.qtyIncreaseBold,
    super.qtyIncreaseBorderColor,
    super.qtyIncreaseFill,
    super.qtyIncreaseHeight,
    super.qtyIncreaseOffsetX,
    super.qtyIncreaseOffsetY,
    super.qtyIncreasePlacement,
    super.qtyIncreaseRadius,
    super.qtyIncreaseShadow,
    super.qtyIncreaseShape,
    super.qtyIncreaseTextColor,
    super.qtyIncreaseTextSize,
    super.qtyIncreaseVisible,
    super.qtyIncreaseWidth,
    super.radius,
    super.rowAlignment,
    super.rowBackgroundColor,
    super.rowBold,
    super.rowBorderColor,
    super.rowHeight,
    super.rowLabelColor,
    super.rowRadius,
    super.rowShadow,
    super.rowSupportingAlignment,
    super.rowSupportingBackgroundColor,
    super.rowSupportingBold,
    super.rowSupportingBorderColor,
    super.rowSupportingHeight,
    super.rowSupportingRadius,
    super.rowSupportingShadow,
    super.rowSupportingSource,
    super.rowSupportingTextColor,
    super.rowSupportingTextSize,
    super.rowSupportingWrapText,
    super.rowTextSize,
    super.rowWidth,
    super.rowWrapText,
    super.selectedRowColor,
    super.shadow,
    super.shapeId,
    super.subtotalLabel,
    super.subtotalValue,
    super.summary2Alignment,
    super.summary2TextColor,
    super.summary2TextSize,
    super.summary2TextWeight,
    super.summaryAlignment,
    super.summaryBackgroundColor,
    super.summaryBorderColor,
    super.summaryHeight,
    super.summaryOffsetX,
    super.summaryOffsetY,
    super.summaryRadius,
    super.summaryShadow,
    super.summaryTextColor,
    super.summaryTextSize,
    super.summaryTextWeight,
    super.summaryVisible,
    super.summaryWidth,
    super.summaryWrapText,
    super.supportingAlignment,
    super.supportingBackgroundColor,
    super.supportingBold,
    super.supportingBorderColor,
    super.supportingBoxHeight,
    super.supportingBoxWidth,
    super.supportingRadius,
    super.supportingTextColor,
    super.supportingTextSize,
    super.tableBackgroundColor,
    super.tableBorderColor,
    super.tableHeight,
    super.tableRadius,
    super.tableShadow,
    super.tableSidePadding,
    super.tableWidth,
    super.taxLabel,
    super.taxValue,
    super.textSource,
    super.totalLabel,
    super.totalValue,
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onClick,
    super.onQtyIcon,
    super.onCustomButton1,
    super.onCustomButton2,
    super.onChange,
    super.onCustomButton3,
    super.onCustomButton4,
    this.qtyPlacement,
    this.qtyInput,
    this.customButton1Icon,
    this.customButton1Display,
    this.customButton2Icon,
    this.customButton2Display,
    this.customButton3Label,
    this.customButton3Visible,
    this.customButton3Icon,
    this.customButton3Display,
    this.customButton4Label,
    this.customButton4Visible,
    this.customButton4Icon,
    this.customButton4Display,
  });

  /// Saved properties the web cart reads but the manifest does not
  /// carry yet (like SmartButton's iconPlacement): quantity side
  /// ('selected' puts − qty + in the selected row's button bar),
  /// quantity typing box, and Custom Button 3/4 label/visibility plus
  /// each custom button's icon and shows (icon / icon+text / text).
  final String? qtyPlacement;
  final bool? qtyInput;
  final String? customButton1Icon;
  final String? customButton1Display;
  final String? customButton2Icon;
  final String? customButton2Display;
  final String? customButton3Label;
  final bool? customButton3Visible;
  final String? customButton3Icon;
  final String? customButton3Display;
  final String? customButton4Label;
  final bool? customButton4Visible;
  final String? customButton4Icon;
  final String? customButton4Display;

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(
              bound,
              DefaultTextStyle.merge(
                style: TextStyle(fontFamily: smartFontFamily(fontFamily)),
                child: _SmartCartSurface(cart: this, bound: bound),
              )),
    );
  }
}

// Cart copied from smart_cart/SmartCart.jsx + SmartComponent.css +
// cartGrouping.js. Rows are host-resolved records (binding.rows);
// column/text/image/supporting sources as a direct @Field read that
// row key, summary sources read binding.record (else the first row),
// plain literals show as written. Other formulas must be
// host-resolved into the rows/record: formulas are not evaluated in
// the widget. Totals are never inferred from line prices (web rule).
const List<String> _columnNames = [
  'Column 1',
  'Column 2',
  'Column 3',
  'Column 4',
  'Column 5'
];
const List<String> _headings = [
  'Product',
  'Unit price',
  'Quantity',
  'Total',
  'Discount'
];
const List<double> _tracks = [2.2, 1, 1.35, 1, 1];
const int _maxLines = 200;

String? _directField(String source) {
  final RegExpMatch? match =
      RegExp(r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(source.trim());
  return match?.group(1);
}

String _display(Object? value) => value == null || value == '' ? '—' : '$value';

String _literalOr(String source, String fallback) {
  final String text = source.trim();
  if (text.isEmpty || text.startsWith('@') || text.startsWith('=')) {
    return fallback;
  }
  return source;
}

/// Host pre-resolved per-row column values arrive under the saved
/// property key (the smart_table _resolve propKey pattern).
const Set<String> _columnSourceKeys = {
  'column2Source',
  'column3Source',
  'column4Source',
  'column5Source',
};

/// One cart cell value, like the web fieldExpression(source, record):
/// a host pre-resolved value under the property key wins, then a direct
/// @Field, then a formula evaluated against the (grouped) record --
/// FORMAT/TEXT patterns, field maths, comparisons, IF and & concat.
/// Anything outside that grammar is null (shown as —), never guessed.
Object? _cellValue(String source, Map<String, Object?> record, String propKey) {
  if (smartHasRowProperty(record, propKey)) {
    return smartRowProperty(record, propKey);
  }
  final String? field = _directField(source);
  if (field != null) return record[field];
  final String text = source.trim();
  if (text.isEmpty) return null;
  if (!text.startsWith('=') && !text.contains('@') && !text.contains('(')) {
    return source;
  }
  try {
    final Object? value = _CartFormula(text, record).parse();
    return value is double &&
            value == value.roundToDouble() &&
            value.abs() < 1e15
        ? value.toInt()
        : value;
  } on FormatException {
    return null;
  }
}

/// FORMAT/TEXT pattern, mirroring the Go runtime formatValue: number
/// patterns (#,##0.00, 0%, £#,##0.00) with prefix/suffix kept.
String _formatPattern(Object? value, String pattern) {
  final double? number = value is num
      ? value.toDouble()
      : double.tryParse('${value ?? ''}'.trim());
  if (number == null || !number.isFinite) return '${value ?? ''}';
  final int start = pattern.indexOf(RegExp(r'[#0]'));
  if (start < 0) return pattern;
  int end = start;
  while (end < pattern.length && '#0,.%'.contains(pattern[end])) {
    end++;
  }
  final String prefix = pattern.substring(0, start);
  String core = pattern.substring(start, end);
  String suffix = pattern.substring(end);
  double amount = number;
  if (core.contains('%')) {
    amount *= 100;
    core = core.replaceAll('%', '');
    suffix = '%$suffix';
  }
  final int dot = core.indexOf('.');
  final int decimals = dot < 0 ? 0 : core.length - dot - 1;
  final List<String> parts = amount.abs().toStringAsFixed(decimals).split('.');
  if (core.contains(',')) {
    final StringBuffer grouped = StringBuffer();
    for (int i = 0; i < parts[0].length; i++) {
      if (i > 0 && (parts[0].length - i) % 3 == 0) grouped.write(',');
      grouped.write(parts[0][i]);
    }
    parts[0] = grouped.toString();
  }
  return '$prefix${amount < 0 ? '-' : ''}${parts.join('.')}$suffix';
}

class _CartFormula {
  _CartFormula(String source, this.record)
      : text = source.trim().startsWith('=')
            ? source.trim().substring(1)
            : source.trim();

  final String text;
  final Map<String, Object?> record;
  int _at = 0;

  Object? parse() {
    final Object? value = _comparison();
    _skip();
    if (_at != text.length) throw const FormatException('trailing input');
    return value;
  }

  void _skip() {
    while (_at < text.length && ' \t\n'.contains(text[_at])) {
      _at++;
    }
  }

  bool _eat(String token) {
    _skip();
    if (text.startsWith(token, _at)) {
      _at += token.length;
      return true;
    }
    return false;
  }

  double _number(Object? value) {
    final double? parsed = value is num
        ? value.toDouble()
        : value is bool
            ? (value ? 1 : 0)
            : double.tryParse('${value ?? ''}'.trim());
    if (parsed == null || !parsed.isFinite) {
      throw const FormatException('not a number');
    }
    return parsed;
  }

  bool _truthy(Object? value) =>
      value == true ||
      (value is num && value != 0) ||
      (value is String &&
          value.isNotEmpty &&
          value.toLowerCase() != 'false' &&
          value != '0');

  Object? _comparison() {
    final Object? left = _concat();
    for (final String op in const ['<>', '!=', '>=', '<=', '=', '>', '<']) {
      if (_eat(op)) {
        final Object? right = _concat();
        final double? a = double.tryParse('${left ?? ''}');
        final double? b = double.tryParse('${right ?? ''}');
        final int order = a != null && b != null
            ? a.compareTo(b)
            : '${left ?? ''}'.compareTo('${right ?? ''}');
        return switch (op) {
          '=' => order == 0,
          '<>' || '!=' => order != 0,
          '>=' => order >= 0,
          '<=' => order <= 0,
          '>' => order > 0,
          _ => order < 0,
        };
      }
    }
    return left;
  }

  Object? _concat() {
    Object? left = _sum();
    while (_eat('&')) {
      left = '${left ?? ''}${_sum() ?? ''}';
    }
    return left;
  }

  Object? _sum() {
    Object? left = _product();
    while (true) {
      if (_eat('+')) {
        left = _number(left) + _number(_product());
      } else if (_eat('-')) {
        left = _number(left) - _number(_product());
      } else {
        return left;
      }
    }
  }

  Object? _product() {
    Object? left = _atom();
    while (true) {
      if (_eat('*')) {
        left = _number(left) * _number(_atom());
      } else if (_eat('/')) {
        final double divisor = _number(_atom());
        if (divisor == 0) throw const FormatException('divide by zero');
        left = _number(left) / divisor;
      } else {
        return left;
      }
    }
  }

  Object? _atom() {
    _skip();
    if (_at >= text.length) throw const FormatException('unexpected end');
    final String char = text[_at];
    if (char == '(') {
      _at++;
      final Object? value = _comparison();
      if (!_eat(')')) throw const FormatException('missing )');
      return value;
    }
    if (char == '-') {
      _at++;
      return -_number(_atom());
    }
    if (char == '"') {
      final int close = text.indexOf('"', _at + 1);
      if (close < 0) throw const FormatException('unterminated string');
      final String value = text.substring(_at + 1, close);
      _at = close + 1;
      return value;
    }
    if (char == '@') {
      final Match? match =
          RegExp(r'@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)')
              .matchAsPrefix(text, _at);
      if (match == null) throw const FormatException('bad reference');
      _at = match.end;
      final String path = match.group(1)!;
      final Object? mentions = record['__mentionValues'];
      if (mentions is Map && mentions.containsKey('@$path')) {
        return mentions['@$path'];
      }
      final List<String> parts = path.split('.');
      final String field = parts.last == 'Name' && parts.length > 1
          ? parts[parts.length - 2]
          : parts.last;
      final Object? held = record[field];
      if (held is Map) return held['Name'];
      if (parts.last == 'Name' && parts.length > 1) {
        final Object? related = record['${field}__r'];
        if (related is Map) return related['Name'];
        if (record.containsKey('Name') && parts.length == 2) {
          return record['Name'];
        }
      }
      return held;
    }
    final Match? number =
        RegExp(r'\d+(?:\.\d+)?|\.\d+').matchAsPrefix(text, _at);
    if (number != null) {
      _at = number.end;
      return double.parse(number.group(0)!);
    }
    final Match? name =
        RegExp(r'[A-Za-z][A-Za-z0-9_]*').matchAsPrefix(text, _at);
    if (name == null) throw const FormatException('unexpected input');
    final String word = name.group(0)!.toUpperCase();
    _at = name.end;
    if (word == 'TRUE') return true;
    if (word == 'FALSE') return false;
    if (!_eat('(')) throw FormatException('unknown name $word');
    final List<Object?> args = [];
    if (!_eat(')')) {
      while (true) {
        args.add(_comparison());
        if (_eat(',')) continue;
        if (_eat(')')) break;
        throw const FormatException('bad arguments');
      }
    }
    return switch (word) {
      'FORMAT' ||
      'TEXT' when args.length == 2 =>
        _formatPattern(args[0], '${args[1] ?? ''}'),
      'IF' when args.length == 3 => _truthy(args[0]) ? args[1] : args[2],
      'ROUND' when args.isNotEmpty => double.parse(_number(args[0])
          .toStringAsFixed(args.length > 1 ? _number(args[1]).toInt() : 0)),
      'ABS' when args.length == 1 => _number(args[0]).abs(),
      'BLANKVALUE' ||
      'NULLVALUE' when args.length == 2 =>
        args[0] == null || args[0] == '' ? args[1] : args[0],
      _ => throw FormatException('unsupported function $word'),
    };
  }
}

/// cartGrouping.js: group on every item-defining value (ids, quantity,
/// system fields and __ keys never define an item; LineTotal/LineAmount
/// define by unit amount and sum), zero lines drop, negative
/// (returned) lines never merge with sold lines.
List<Map<String, Object?>> _groupCartRows(
    List<Map<String, Object?>?> records, String quantityField) {
  const Set<String> nonIdentity = {
    'id',
    'quantity',
    'qty',
    'createddate',
    'createdat',
    'createdby',
    'createdbyid',
    'ownerid',
    'recordtypeid',
    'lastmodifieddate',
    'lastmodifiedat',
    'lastmodifiedby',
    'lastmodifiedbyid',
    'systemmodstamp',
    'updatedat',
    'updatedby',
    'rowversion',
    'version',
    '__typename',
    'attributes',
  };
  const Set<String> amountFields = {'linetotal', 'lineamount'};
  bool numericAmount(Object? value) =>
      (value is num || (value is String && value.trim().isNotEmpty)) &&
      double.tryParse('$value') != null;
  String encode(Object? value) {
    if (value is Map) {
      final List<String> keys = value.keys.map((Object? key) => '$key').toList()
        ..sort();
      return '{${keys.map((String key) => '$key:${encode(value[key])}').join(',')}}';
    }
    if (value is List) return '[${value.map(encode).join(',')}]';
    return '${value.runtimeType}:$value';
  }

  double qtyOf(Map<String, Object?> row) {
    final Object? raw = row[quantityField] ??
        row['Quantity'] ??
        row['quantity'] ??
        row['Qty'] ??
        row['qty'] ??
        1;
    final double? count = double.tryParse('$raw');
    return count != null && count.isFinite ? count : 0;
  }

  final List<Map<String, Object?>> output = [];
  final Map<String, int> index = {};
  for (final Map<String, Object?>? source in records) {
    if (source == null) continue;
    final double count = qtyOf(source);
    if (count == 0) continue;
    final List<String> keys = source.keys
        .where((String key) =>
            key != quantityField &&
            !nonIdentity.contains(key.toLowerCase()) &&
            !_columnSourceKeys.contains(key) &&
            !key.startsWith('__'))
        .toList()
      ..sort();
    final String identity = keys.map((String key) {
      final Object? value = source[key];
      if (amountFields.contains(key.toLowerCase()) && numericAmount(value)) {
        final double unit =
            (double.parse('$value') / count * 1e8).round() / 1e8;
        return '$key=unit:$unit';
      }
      return '$key=${encode(value)}';
    }).join('\u001f');
    final String groupKey = '${count < 0 ? '-' : '+'}$identity';
    final int? existing = index[groupKey];
    if (existing == null) {
      final Map<String, Object?> row = Map.of(source);
      row['Quantity'] = count == count.roundToDouble() ? count.toInt() : count;
      if (source.containsKey(quantityField))
        row[quantityField] = row['Quantity'];
      for (final String key in source.keys) {
        if (amountFields.contains(key.toLowerCase()) &&
            numericAmount(source[key])) {
          row[key] = double.parse('${source[key]}');
        }
      }
      row['__cartSourceRows'] = [source];
      index[groupKey] = output.length;
      output.add(row);
      continue;
    }
    final Map<String, Object?> row = output[existing];
    final double total = (row['Quantity'] as num).toDouble() + count;
    row['Quantity'] = total == total.roundToDouble() ? total.toInt() : total;
    if (quantityField != 'Quantity' && row.containsKey(quantityField)) {
      row[quantityField] = row['Quantity'];
    }
    (row['__cartSourceRows'] as List).add(source);
    // A host pre-resolved column value (e.g. a formatted row total)
    // described one source line; the merged line re-derives it from
    // the grouped record in _cell instead of keeping a stale total.
    final Object? resolved = row[smartRowPropertiesKey];
    if (resolved is Map) {
      row[smartRowPropertiesKey] = <String, Object?>{
        for (final MapEntry<Object?, Object?> entry in resolved.entries)
          if (!_columnSourceKeys.contains(entry.key))
            '${entry.key}': entry.value,
      };
    }
    for (final String key in _columnSourceKeys) {
      row.remove(key);
    }
    for (final String key in source.keys) {
      if (!amountFields.contains(key.toLowerCase())) continue;
      if (numericAmount(row[key]) && numericAmount(source[key])) {
        row[key] = double.parse('${row[key]}') + double.parse('${source[key]}');
      } else {
        row.remove(key);
      }
    }
  }
  return output;
}

class _SmartCartSurface extends StatefulWidget {
  const _SmartCartSurface({required this.cart, required this.bound});

  final SmartCart cart;
  final SmartBinding bound;

  @override
  State<_SmartCartSurface> createState() => _SmartCartSurfaceState();
}

class _SmartCartSurfaceState extends State<_SmartCartSurface> {
  String? _selectedKey;

  /// Style sheet: a table of 480px or less has tighter columns and smaller
  /// quantity buttons.
  bool _narrow = false;
  final ScrollController _scroll = ScrollController();
  final Map<String, GlobalKey> _rowBoxes = <String, GlobalKey>{};
  double _roomBelow = 0;
  String _scrolledFor = '';

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  /// cartRowScroll.js: the selected row shows in full and the top row is
  /// never cut in half; the last rows may need a little room below them.
  void _showSelected(List<String> keys) {
    final String wanted = '$_selectedKey|${keys.join('|')}';
    if (wanted == _scrolledFor || _selectedKey == null) return;
    _scrolledFor = wanted;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      final int selected = keys.indexOf(_selectedKey ?? '');
      if (selected < 0) return;
      final List<Rect> boxes = <Rect>[];
      final RenderObject? list =
          _scroll.position.context.storageContext.findRenderObject();
      for (final String key in keys) {
        final RenderObject? box =
            _rowBoxes[key]?.currentContext?.findRenderObject();
        if (box is! RenderBox || list is! RenderBox) return;
        boxes.add(
            box.localToGlobal(Offset(0, _scroll.offset), ancestor: list) &
                box.size);
      }
      final double view = _scroll.position.viewportDimension;
      final Rect row = boxes[selected];
      double? target;
      if (row.bottom > _scroll.offset + view) {
        final double lowest = row.bottom - view;
        target = row.top;
        for (final Rect box in boxes) {
          if (box.top >= lowest - 0.5) {
            target = math.min(box.top, row.top);
            break;
          }
        }
      } else if (row.top < _scroll.offset) {
        target = row.top;
      }
      if (target == null) return;
      final double end = _scroll.position.maxScrollExtent - _roomBelow;
      final double room = math.max(0, target - end).ceilToDouble();
      void go() {
        if (mounted && _scroll.hasClients) {
          _scroll.jumpTo(math.min(target!, _scroll.position.maxScrollExtent));
        }
      }

      if (room == _roomBelow) {
        go();
      } else {
        setState(() => _roomBelow = room);
        WidgetsBinding.instance.addPostFrameCallback((_) => go());
      }
    });
  }
  List<String> _previousKeys = const [];

  SmartCart get cart => widget.cart;
  SmartBinding get bound => widget.bound;

  String get _quantityField => _directField(cart.column3Source) ?? 'Quantity';

  List<Map<String, Object?>> get _grouped =>
      _groupCartRows(bound.rows ?? const [], _quantityField);

  List<String> _keysOf(List<Map<String, Object?>> rows) => [
        for (int i = 0; i < rows.length; i++)
          '${rows[i]['__rowKey'] ?? rows[i]['Id'] ?? rows[i]['id'] ?? i}',
      ];

  @override
  void initState() {
    super.initState();
    final List<String> keys = _keysOf(_grouped);
    _previousKeys = keys;
    _selectedKey = keys.isEmpty ? null : keys.last;
  }

  @override
  void didUpdateWidget(_SmartCartSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    final List<String> keys = _keysOf(_grouped);
    final List<String> added =
        keys.where((String key) => !_previousKeys.contains(key)).toList();
    // Web: follow newly added rows; keep a manual selection until it
    // is removed; otherwise select the most recent row.
    if (added.isNotEmpty) {
      _selectedKey = added.last;
    } else if (_selectedKey == null || !keys.contains(_selectedKey)) {
      _selectedKey = keys.isEmpty ? null : keys.last;
    }
    _previousKeys = keys;
  }

  String _money(num amount) {
    final String code = RegExp(r'^[A-Z]{3}$').hasMatch(cart.currencyCode)
        ? cart.currencyCode
        : 'GBP';
    final String symbol = switch (code) {
      'GBP' => '£',
      'EUR' => '€',
      'USD' => '\$',
      _ => '$code ',
    };
    final String fixed = amount.abs().toStringAsFixed(2);
    final List<String> parts = fixed.split('.');
    final StringBuffer grouped = StringBuffer();
    for (int i = 0; i < parts[0].length; i++) {
      if (i > 0 && (parts[0].length - i) % 3 == 0) grouped.write(',');
      grouped.write(parts[0][i]);
    }
    return '${amount < 0 ? '-' : ''}$symbol$grouped.${parts[1]}';
  }

  Object? _summaryRaw(String source) {
    final String? field = _directField(source);
    if (field != null) {
      final Map<String, Object?> record =
          bound.record ?? (bound.rows?.firstOrNull ?? const {});
      return record[field];
    }
    final String text = source.trim();
    if (text.isEmpty || text.startsWith('@') || text.startsWith('=')) {
      return null;
    }
    return source;
  }

  String _summaryAmount(String source) {
    final Object? value = _summaryRaw(source);
    if (value == null || value == '') return '—';
    if (value is num) return _money(value);
    final double? parsed = double.tryParse('$value'.trim());
    if (parsed != null && '$value'.trim().isNotEmpty) return _money(parsed);
    return '$value';
  }

  // Per-column saved properties by index.
  String _columnAlignment(int index) => switch (index) {
        0 => cart.cartColumn1Alignment,
        1 => cart.cartColumn2Alignment,
        2 => cart.cartColumn3Alignment,
        3 => cart.cartColumn4Alignment,
        _ => cart.cartColumn5Alignment,
      };
  bool _columnBold(int index) => switch (index) {
        0 => cart.cartColumn1Bold,
        1 => cart.cartColumn2Bold,
        2 => cart.cartColumn3Bold,
        3 => cart.cartColumn4Bold,
        _ => cart.cartColumn5Bold,
      };
  String _columnHeaderProp(int index) => switch (index) {
        0 => cart.cartColumn1Header,
        1 => cart.cartColumn2Header,
        2 => cart.cartColumn3Header,
        3 => cart.cartColumn4Header,
        _ => cart.cartColumn5Header,
      };
  String _columnFill(int index, bool header) => switch ((index, header)) {
        (0, true) => cart.cartColumn1HeaderFill,
        (0, false) => cart.cartColumn1CellFill,
        (1, true) => cart.cartColumn2HeaderFill,
        (1, false) => cart.cartColumn2CellFill,
        (2, true) => cart.cartColumn3HeaderFill,
        (2, false) => cart.cartColumn3CellFill,
        (3, true) => cart.cartColumn4HeaderFill,
        (3, false) => cart.cartColumn4CellFill,
        (_, true) => cart.cartColumn5HeaderFill,
        _ => cart.cartColumn5CellFill,
      };
  String? _columnTextColour(int index, bool header) =>
      switch ((index, header)) {
        (0, true) => cart.cartColumn1HeaderTextColor,
        (0, false) => cart.cartColumn1CellTextColor,
        (1, true) => cart.cartColumn2HeaderTextColor,
        (1, false) => cart.cartColumn2CellTextColor,
        (2, true) => cart.cartColumn3HeaderTextColor,
        (2, false) => cart.cartColumn3CellTextColor,
        (3, true) => cart.cartColumn4HeaderTextColor,
        (3, false) => cart.cartColumn4CellTextColor,
        (_, true) => cart.cartColumn5HeaderTextColor,
        _ => cart.cartColumn5CellTextColor,
      };
  SmartNumber? _columnTextSize(int index) => switch (index) {
        0 => cart.cartColumn1TextSize,
        1 => cart.cartColumn2TextSize,
        2 => cart.cartColumn3TextSize,
        3 => cart.cartColumn4TextSize,
        _ => cart.cartColumn5TextSize,
      };
  SmartNumber _columnWidthProp(int index) => switch (index) {
        0 => cart.cartColumn1Width,
        1 => cart.cartColumn2Width,
        2 => cart.cartColumn3Width,
        3 => cart.cartColumn4Width,
        _ => cart.cartColumn5Width,
      };
  String _columnSource(int index) => switch (index) {
        1 => cart.column2Source,
        2 => cart.column3Source,
        3 => cart.column4Source,
        4 => cart.column5Source,
        _ => '',
      };

  Widget _gridRow(List<int> visible, List<Widget> cells) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        for (int i = 0; i < visible.length; i++) ...[
          if (i > 0) SizedBox(width: _narrow ? 4 : 8),
          if (smartNumber(_columnWidthProp(visible[i]), 0, maximum: 10000) > 0)
            SizedBox(
                width: smartNumber(_columnWidthProp(visible[i]), 0,
                    maximum: 10000),
                child: cells[i])
          else
            Expanded(
                flex: (_tracks[visible[i]] * 100).round(), child: cells[i]),
        ],
      ],
    );
  }

  TextStyle _cellStyle(int index, {required bool header}) {
    return smartTextStyle(
      tight: true,
      height: 1.5,
      fontSize: smartNumber(
          _columnTextSize(index),
          header
              ? 11
              : smartNumber(cart.rowTextSize, 13, minimum: 8, maximum: 96),
          minimum: 8,
          maximum: 96),
      color: smartColor(_columnTextColour(index, header)) ??
          (header
              ? const Color(0xFF6B7A8E)
              : smartColor(cart.rowLabelColor) ?? const Color(0xFF263B56)),
      fontWeight: _columnBold(index)
          ? FontWeight.w700
          : header
              ? FontWeight.w600
              : cart.rowBold
                  ? FontWeight.w700
                  : FontWeight.w400,
    );
  }

  @override
  Widget build(BuildContext context) {
    final List<Map<String, Object?>> grouped = _grouped;
    final List<Map<String, Object?>> rows =
        grouped.length > _maxLines ? grouped.sublist(0, _maxLines) : grouped;
    final int hiddenLines = grouped.length - rows.length;
    final List<String> rowKeys = _keysOf(rows);
    final double sidePadding =
        smartNumber(cart.tableSidePadding, 6, maximum: 80);
    final List<int> visible = cart.columnVisibility is List
        ? [
            for (int i = 0; i < 5; i++)
              if ((cart.columnVisibility as List).contains(_columnNames[i])) i,
          ]
        : const [0, 1, 2, 3, 4];
    final double itemCount = grouped.fold(
        0,
        (double sum, Map<String, Object?> row) =>
            sum + ((row['Quantity'] as num?)?.toDouble() ?? 0));
    final String supportingText = _literalOr(
      cart.cartSupportingSource,
      '${itemCount == itemCount.roundToDouble() ? itemCount.toInt() : itemCount} items',
    );

    final fill = smartFill(cart.backgroundColor);
    Widget root = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(cart.borderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(smartNumber(cart.radius, 12)),
        boxShadow: smartShadow(cart.shadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(smartNumber(cart.radius, 12)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(8, 8, 8, 3),
          // Short frames scale the whole cart down instead of
          // overflowing; tall frames lay out exactly as before.
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              _narrow = constraints.maxWidth - 2 <= 480;
              final Widget body = SizedBox(
                height: constraints.hasBoundedHeight
                    ? math.max(constraints.maxHeight, 340)
                    : 340,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _header(),
                    const SizedBox(height: 8),
                    _supporting(supportingText),
                    const SizedBox(height: 8),
                    if (smartNumberIsTyped(cart.tableHeight))
                      SizedBox(
                        height: smartNumber(cart.tableHeight, 0, maximum: 10000),
                        child: _boxed(
                            cart.tableWidth,
                            10000,
                            _table(rows, rowKeys, visible, sidePadding,
                                hiddenLines, grouped.length)),
                      )
                    else
                      Expanded(
                        child: _boxed(
                            cart.tableWidth,
                            10000,
                            _table(rows, rowKeys, visible, sidePadding,
                                hiddenLines, grouped.length)),
                      ),
                    if (bound.error != null && bound.error!.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      WebText(bound.error!,
                          style: smartTextStyle(
                              fontSize: 12, color: const Color(0xFFC4161C))),
                    ],
                    if (cart.summaryVisible) ...[
                      const SizedBox(height: 8),
                      _summary(sidePadding),
                    ],
                  ],
                ),
              );
              if (!constraints.hasBoundedHeight ||
                  constraints.maxHeight >= 340) {
                return body;
              }
              return FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.topCenter,
                child: SizedBox(
                  width: constraints.maxWidth,
                  height: 340,
                  child: body,
                ),
              );
            },
          ),
        ),
      ),
    );
    if (bound.working == true) {
      root = Stack(
        children: [
          Positioned.fill(child: root),
          const Positioned.fill(child: ColoredBox(color: Color(0x99FFFFFF))),
          const Center(
            child: SizedBox(
              width: 28,
              height: 28,
              child:
                  SmartIconGlyph(iconId: 'spinner', color: Color(0xFF8E8E93)),
            ),
          ),
        ],
      );
    }
    return Semantics(container: true, label: 'Smart Cart', child: root);
  }

  Widget _header() {
    final fill = smartFill(cart.headerBodyColor);
    final double height = smartNumber(cart.headerBoxHeight, 52, minimum: 24);
    return smartPartOffset(
        cart.headerOffsetX,
        cart.headerOffsetY,
        _boxed(
            cart.headerBoxWidth,
            10000,
            Container(
          height: height,
          // The title starts 12 from the top, however high its box is.
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
          decoration: SmartDecoration(
            color: fill.color ?? const Color(0xFF255D9D),
            gradient: fill.gradient,
            border: Border.all(
                color: smartColor(cart.headerBorderColor) ??
                    const Color(0x00000000)),
            borderRadius: BorderRadius.circular(
                smartNumber(cart.headerRadius, 12, maximum: 600)),
            boxShadow: smartShadow(cart.headerShadow),
          ),
          child: _fromTop(cart.headerAlignment, WebText(
            _literalOr(cart.label ?? '', 'Smart Cart'),
            maxLines: cart.headerWrapText ? null : 1,
            overflow: cart.headerWrapText ? null : TextOverflow.ellipsis,
            textAlign: smartTextAlign(cart.headerAlignment),
            style: smartTextStyle(
              tight: true,
              fontSize:
                  smartNumber(cart.headerTextSize, 18, minimum: 8, maximum: 96),
              color:
                  smartColor(cart.headerTextColor) ?? const Color(0xFFFFFFFF),
              fontWeight: cart.headerBold ? FontWeight.w700 : FontWeight.w400,
              height: 1.3,
            ),
          )),
        )));
  }

  /// Text at the top of its box; more lines than fit go on below it.
  Widget _fromTop(String alignment, Widget text) {
    final Alignment at = switch (alignment) {
      'center' => Alignment.topCenter,
      'right' => Alignment.topRight,
      _ => Alignment.topLeft,
    };
    return OverflowBox(
      alignment: at,
      minWidth: 0,
      minHeight: 0,
      maxHeight: double.infinity,
      child: text,
    );
  }

  /// A typed width in px, never wider than the cart (web width +
  /// maxWidth 100%); not typed keeps the full width.
  Widget _boxed(Object? width, double maximum, Widget child,
          {bool right = false}) =>
      smartNumberIsTyped(width)
          ? Align(
              alignment: right ? Alignment.topRight : Alignment.topLeft,
              heightFactor: 1,
              child: SizedBox(
                width: smartNumber(width, 0, maximum: maximum),
                child: child,
              ),
            )
          : child;

  Widget _supporting(String text) {
    final fill = smartFill(cart.supportingBackgroundColor);
    return _boxed(cart.supportingBoxWidth, 10000, Container(
      height: smartNumber(cart.supportingBoxHeight, 36, minimum: 18),
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      decoration: SmartDecoration(
        color: fill.color,
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(cart.supportingBorderColor) ??
                const Color(0x00000000)),
        borderRadius: BorderRadius.circular(
            smartNumber(cart.supportingRadius, 0, maximum: 600)),
      ),
      child: _fromTop(cart.supportingAlignment, WebText(
        text,
        textAlign: smartTextAlign(cart.supportingAlignment),
        style: smartTextStyle(
              tight: true,
          fontSize:
              smartNumber(cart.supportingTextSize, 13, minimum: 8, maximum: 96),
          color:
              smartColor(cart.supportingTextColor) ?? const Color(0xFF586A81),
          fontWeight: cart.supportingBold ? FontWeight.w700 : FontWeight.w400,
          height: 1.2,
        ),
      )),
    ));
  }

  Widget _table(List<Map<String, Object?>> rows, List<String> rowKeys,
      List<int> visible, double sidePadding, int hiddenLines, int total) {
    final fill = smartFill(cart.tableBackgroundColor);
    _rowBoxes.removeWhere(
        (String key, GlobalKey box) => !rowKeys.contains(key));
    _showSelected(rowKeys);
    return Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color:
                smartColor(cart.tableBorderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(smartNumber(cart.tableRadius, 8)),
        boxShadow: smartShadow(cart.tableShadow),
      ),
      child: visible.isEmpty
          ? Padding(
              padding: const EdgeInsets.all(14),
              child: WebText('No columns selected',
                  style: smartTextStyle(
                      fontSize: 13, color: const Color(0xFF6B7A8E))),
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: EdgeInsets.fromLTRB(sidePadding, 12, sidePadding, 6),
                  child: _gridRow(visible, [
                    for (final int index in visible)
                      DecoratedBox(
                        decoration: SmartDecoration(
                            color: smartFill(_columnFill(index, true)).color,
                            gradient:
                                smartFill(_columnFill(index, true)).gradient),
                        child: WebText(
                          _literalOr(
                              _columnHeaderProp(index), _headings[index]),
                          textAlign: smartTextAlign(_columnAlignment(index)),
                          // A long heading goes on to a second line.
                          style: _cellStyle(index, header: true),
                        ),
                      ),
                  ]),
                ),
                Expanded(
                  child: rows.isEmpty
                      ? _emptyState()
                      : SmartScrollArea(
                          controller: _scroll,
                          thin: true,
                          builder: (BuildContext context,
                                  ScrollController controller) =>
                              SingleChildScrollView(
                          controller: controller,
                          child: SmartLayerOrigin(child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              if (hiddenLines > 0)
                                Padding(
                                  padding: EdgeInsets.symmetric(
                                      horizontal: sidePadding, vertical: 4),
                                  child: WebText(
                                      'Showing ${rows.length} of $total lines',
                                      style: smartTextStyle(
                                          fontSize: 12,
                                          color: const Color(0xFF6B7A8E))),
                                ),
                              // Row margins meet: 3px between two rows.
                              for (int index = 0;
                                  index < rows.length;
                                  index++) ...[
                                const SizedBox(height: 3),
                                KeyedSubtree(
                                  key: _rowBoxes.putIfAbsent(
                                      rowKeys[index], GlobalKey.new),
                                  child: _row(rows[index], index,
                                      rowKeys[index], visible, sidePadding),
                                ),
                              ],
                              SizedBox(height: 3 + _roomBelow),
                            ],
                          )),
                          ),
                        ),
                ),
                const SizedBox(height: 6),
              ],
            ),
    );
  }

  Widget _emptyState() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: 64,
              height: 64,
              child: CustomPaint(painter: _BagIconPainter()),
            ),
            const SizedBox(height: 12),
            WebText(
              _literalOr(cart.emptyText, 'No items yet'),
              textAlign: TextAlign.center,
              style: smartTextStyle(
                  fontSize: 20.8,
                  color: const Color(0xFF1D1D1F),
                  fontWeight: FontWeight.w700,
                  height: 1.2),
            ),
            const SizedBox(height: 6),
            WebText(
              _literalOr(
                  cart.emptySubtitle, 'Tap a product to add it to the sale.'),
              textAlign: TextAlign.center,
              style: smartTextStyle(
                  fontSize: 13, color: const Color(0xFF8E8E93), height: 1.35),
            ),
          ],
        ),
      ),
    );
  }

  String _rowName(Map<String, Object?> record, int index) {
    final String? field = _directField(cart.textSource);
    final Object? value = smartHasRowProperty(record, 'textSource')
        ? smartRowProperty(record, 'textSource')
        : field != null
        ? record[field]
        : cart.textSource.trim().isEmpty
            ? null
            : record['Name'];
    return value == null || '$value'.isEmpty
        ? 'Product ${index + 1}'
        : '$value';
  }

  Map<String, Object?> _payload(Map<String, Object?> record) {
    final List<Object?> sources =
        (record['__cartSourceRows'] as List?)?.cast<Object?>() ?? [record];
    final Map<String, Object?> actionRecord =
        (sources.first as Map).cast<String, Object?>();
    return {
      'record': actionRecord,
      'recordId': actionRecord['Id'] ?? actionRecord['id'],
      'groupedRecord': record,
      'groupedQuantity': record['Quantity'],
    };
  }

  Widget _row(Map<String, Object?> record, int index, String rowKey,
      List<int> visible, double sidePadding) {
    final String name = _rowName(record, index);
    final bool selected = _selectedKey == rowKey;
    final Map<String, Object?> payload = _payload(record);
    final Object? itemId = record['Id'] ?? record['id'];
    final fill = selected
        ? smartFill(cart.selectedRowColor)
        : smartFill(cart.rowBackgroundColor);
    return _boxed(cart.rowWidth, 10000, Container(
      decoration: SmartDecoration(
        color: fill.color ?? (selected ? const Color(0xFFF2F7FF) : null),
        gradient: fill.gradient,
        // Web .smart-cart-row-wrap.is-selected (style sheet, not a setting).
        border: Border.all(
            color:
                selected ? const Color(0xFF8BADDE) : const Color(0x00000000)),
        borderRadius: BorderRadius.circular(7),
        boxShadow: smartShadow(cart.rowShadow),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            button: true,
            explicitChildNodes: true,
            selected: selected,
            label: 'Select cart row $name',
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => _selectedKey = rowKey),
              child: Container(
                constraints: BoxConstraints(
                    minHeight: smartNumber(cart.rowHeight, 64, minimum: 24)),
                padding: EdgeInsets.fromLTRB(sidePadding, 7, sidePadding, 7),
                decoration: SmartDecoration(
                  border: Border.all(
                      color: smartColor(cart.rowBorderColor) ??
                          const Color(0x00000000)),
                  borderRadius:
                      BorderRadius.circular(smartNumber(cart.rowRadius, 4)),
                ),
                child: _gridRow(visible, [
                  for (final int column in visible)
                    _cell(record, index, column, name, payload, itemId),
                ]),
              ),
            ),
          ),
          if (selected) _expandedActions(record, index, name, payload, itemId),
        ],
      ),
    ));
  }

  Widget _cell(Map<String, Object?> record, int index, int column, String name,
      Map<String, Object?> payload, Object? itemId) {
    if (column == 0) {
      final productFill = smartFill(_columnFill(0, false));
      return DecoratedBox(
        decoration: SmartDecoration(
            color: productFill.color, gradient: productFill.gradient),
        child: _productCell(record, name, payload, itemId),
      );
    }
    if (column == 2) {
      final qtyFill = smartFill(_columnFill(2, false));
      return Container(
        decoration:
            SmartDecoration(color: qtyFill.color, gradient: qtyFill.gradient),
        child: Align(
          heightFactor: 1,
          alignment: switch (cart.cartColumn3Alignment) {
            'left' => Alignment.centerLeft,
            'center' => Alignment.center,
            _ => Alignment.centerRight,
          },
          child: _quantity(record, name, payload, bar: false),
        ),
      );
    }
    final String source = _columnSource(column);
    final Object? value =
        _cellValue(source, record, 'column${column + 1}Source');
    final fill = smartFill(_columnFill(column, false));
    return DecoratedBox(
      decoration: SmartDecoration(color: fill.color, gradient: fill.gradient),
      child: WebText(
        source.trim().isEmpty ? '—' : _display(value),
        // Column alignment, else the row's own (web inherits it).
        textAlign: smartTextAlign(_columnAlignment(column).isEmpty
            ? cart.rowAlignment
            : _columnAlignment(column)),
        maxLines: cart.rowWrapText ? null : 1,
        overflow: cart.rowWrapText ? null : TextOverflow.ellipsis,
        style: _cellStyle(column, header: false),
      ),
    );
  }

  Widget _productCell(Map<String, Object?> record, String name,
      Map<String, Object?> payload, Object? itemId) {
    final String? imageField = _directField(cart.imageSource);
    final Object? imageValue = smartHasRowProperty(record, 'imageSource')
        ? smartRowProperty(record, 'imageSource')
        : imageField != null
            ? record[imageField]
            : null;
    final String src = smartResolveImageSource(
            imageValue?.toString(), SmartAssetsScope.maybeOf(context)) ??
        '';
    final double imageHeight = smartNumber(cart.imageHeight, 44, minimum: 16);
    final double imageWidth = smartNumberIsTyped(cart.imageWidth)
        ? smartNumber(cart.imageWidth, 44, maximum: 1200)
        : imageHeight;
    final fill = smartFill(cart.imageBackgroundColor);
    Widget placeholder = DecoratedBox(
      decoration: SmartDecoration(
        color: fill.color,
        gradient: fill.gradient,
        border: Border.all(
            color:
                smartColor(cart.imageBorderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(
            smartNumber(cart.imageRadius, 4, maximum: 600)),
        boxShadow: smartShadow(cart.imageShadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(
            smartNumber(cart.imageRadius, 4, maximum: 600)),
        child: const CustomPaint(
            painter: SmartStripesPainter(), size: Size.infinite),
      ),
    );
    Widget image = smartPartOffset(
        cart.imageOffsetX,
        cart.imageOffsetY,
        SizedBox(
          width: imageWidth,
          height: imageHeight,
          child: src.isNotEmpty
              ? ClipRRect(
                  borderRadius: BorderRadius.circular(
                      smartNumber(cart.imageRadius, 4, maximum: 600)),
                  child: Image(
                    image: smartImageProvider(src, null)!,
                    fit: cart.imageFill == 'fit'
                        ? BoxFit.contain
                        : cart.imageFill == 'stretch'
                            ? BoxFit.fill
                            : BoxFit.cover,
                    errorBuilder: (BuildContext context, Object error,
                            StackTrace? stack) =>
                        placeholder,
                  ),
                )
              : placeholder,
        ));
    final String? supportingField = _directField(cart.rowSupportingSource);
    final String supporting = smartRowPropertyText(
            record, 'rowSupportingSource') ??
        (supportingField != null
        ? (record[supportingField]?.toString() ?? '')
        : _literalOr(cart.rowSupportingSource, ''));
    final bool canClick = cart.onClick != null && itemId != null;
    final Widget nameWidget = Semantics(
      button: canClick,
      label: canClick ? 'Select $name' : name,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: canClick ? () => cart.onClick?.call(payload) : null,
        child: WebText(
          name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: _cellStyle(0, header: false),
        ),
      ),
    );
    final Widget text = Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          nameWidget,
          if (supporting.isNotEmpty) ...[
            const SizedBox(height: 2),
            Container(
              constraints: BoxConstraints(
                  minHeight: smartNumberIsTyped(cart.rowSupportingHeight)
                      ? smartNumber(cart.rowSupportingHeight, 0, maximum: 600)
                      : 0),
              decoration: SmartDecoration(
                color: smartFill(cart.rowSupportingBackgroundColor).color,
                gradient: smartFill(cart.rowSupportingBackgroundColor).gradient,
                border: smartColor(cart.rowSupportingBorderColor) == null
                    ? null
                    : Border.all(
                        color: smartColor(cart.rowSupportingBorderColor)!),
                borderRadius: BorderRadius.circular(
                    smartNumber(cart.rowSupportingRadius, 0, maximum: 128)),
                boxShadow: smartShadow(cart.rowSupportingShadow),
              ),
              child: WebText(
                supporting,
                breakWords: true,
                maxLines: cart.rowSupportingWrapText ? null : 1,
                overflow:
                    cart.rowSupportingWrapText ? null : TextOverflow.ellipsis,
                textAlign: smartTextAlign(cart.rowSupportingAlignment),
                style: smartTextStyle(
              tight: true,
                  fontSize: smartNumber(cart.rowSupportingTextSize, 11,
                      minimum: 8, maximum: 96),
                  color: smartColor(cart.rowSupportingTextColor) ??
                      smartColor(cart.rowLabelColor) ??
                      const Color(0xFF263B56),
                  fontWeight: cart.rowSupportingBold
                      ? FontWeight.w700
                      : FontWeight.w400,
                  height: 1.25,
                ),
              ),
            ),
          ],
        ],
      ),
    );
    final bool imageRight = cart.imagePlacement == 'right';
    return Row(
      children: imageRight
          ? [text, SizedBox(width: _narrow ? 4 : 8), image]
          : [image, SizedBox(width: _narrow ? 4 : 8), text],
    );
  }

  Widget _quantity(
      Map<String, Object?> record, String name, Map<String, Object?> payload,
      {required bool bar}) {
    final bool qtyInSelected = cart.qtyPlacement == 'selected';
    final String? field = _directField(cart.column3Source);
    final String? legacyKey = field == null
        ? const ['Quantity', 'quantity', 'Qty', 'qty']
            .where((String key) => record[key] != null)
            .firstOrNull
        : null;
    final String? fieldName = field ?? legacyKey;
    final Object? computed =
        fieldName != null ? record[fieldName] : record['Quantity'];
    final double? quantity = computed is num
        ? computed.toDouble()
        : double.tryParse('${computed ?? ''}'.trim());
    final bool numeric = fieldName != null && quantity != null;
    final TextStyle qtyStyle = _cellStyle(2, header: false);
    if (!numeric || (qtyInSelected && !bar)) {
      return WebText(_display(computed), style: qtyStyle);
    }
    final Object? recordId = payload['recordId'];
    final bool canType = cart.qtyInput == true && cart.onChange != null;
    Widget qtyButton({
      required String glyph,
      required String label,
      required bool decrease,
    }) {
      final bool show =
          decrease ? cart.qtyDecreaseVisible : cart.qtyIncreaseVisible;
      if (!show) return const SizedBox.shrink();
      final bool disabled = cart.onQtyIcon == null ||
          recordId == null ||
          (decrease && quantity <= 0);
      final String fillValue =
          decrease ? cart.qtyDecreaseFill : cart.qtyIncreaseFill;
      final fill = smartFill(fillValue);
      Widget button = Container(
        width: smartNumber(
            decrease ? cart.qtyDecreaseWidth : cart.qtyIncreaseWidth,
            _narrow ? 20 : 24,
            maximum: 1200),
        height: smartNumber(
            decrease ? cart.qtyDecreaseHeight : cart.qtyIncreaseHeight,
            _narrow ? 24 : 26,
            minimum: 24, maximum: 1200),
        decoration: SmartDecoration(
          color: fill.color ?? const Color(0xFFFFFFFF),
          gradient: fill.gradient,
          border: Border.all(
              color: smartColor(decrease
                      ? cart.qtyDecreaseBorderColor
                      : cart.qtyIncreaseBorderColor) ??
                  const Color(0xFFBDCCDC)),
          borderRadius: smartShapeRadius(
              decrease ? cart.qtyDecreaseShape : cart.qtyIncreaseShape,
              smartNumber(
                  decrease ? cart.qtyDecreaseRadius : cart.qtyIncreaseRadius,
                  999,
                  maximum: 600)),
          boxShadow: decrease ? null : smartShadow(cart.qtyIncreaseShadow),
        ),
        alignment: switch (
            decrease ? cart.qtyDecreaseAlignment : cart.qtyIncreaseAlignment) {
          'left' => Alignment.centerLeft,
          'right' => Alignment.centerRight,
          _ => Alignment.center,
        },
        child: WebText(
          glyph,
          style: smartTextStyle(
            fontSize: smartNumber(
                decrease ? cart.qtyDecreaseTextSize : cart.qtyIncreaseTextSize,
                17,
                minimum: 8,
                maximum: 96),
            color: smartColor(decrease
                    ? cart.qtyDecreaseTextColor
                    : cart.qtyIncreaseTextColor) ??
                const Color(0xFF255D9D),
            fontWeight: (decrease ? cart.qtyDecreaseBold : cart.qtyIncreaseBold)
                ? FontWeight.w700
                : FontWeight.w400,
            height: 1,
          ),
        ),
      );
      // Web smartCustomButtonAppearance shape mask on qty buttons.
      button = SmartShapeMask(
          shapeId: decrease ? cart.qtyDecreaseShape : cart.qtyIncreaseShape,
          child: button);
      if (disabled) button = Opacity(opacity: 0.45, child: button);
      return smartPartOffset(
          decrease ? cart.qtyDecreaseOffsetX : cart.qtyIncreaseOffsetX,
          decrease ? cart.qtyDecreaseOffsetY : cart.qtyIncreaseOffsetY,
          Semantics(
            button: true,
            explicitChildNodes: true,
            enabled: !disabled,
            label: label,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: disabled
                  ? null
                  : () => cart.onQtyIcon?.call({
                        ...payload,
                        'delta': decrease ? -1 : 1,
                        'operation': decrease ? 'decrement' : 'increment',
                        'fieldApiName': fieldName,
                        'quantity': quantity == quantity.roundToDouble()
                            ? quantity.toInt()
                            : quantity,
                      }),
              child: button,
            ),
          ));
    }

    final String quantityText = quantity == quantity.roundToDouble()
        ? '${quantity.toInt()}'
        : '$quantity';
    return Semantics(
      container: true,
      label: 'Quantity controls for $name',
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: _qtyParts(
          gap: bar
              ? 8
              : _narrow
                  ? 2
                  : 4,
          minus: qtyButton(
              glyph: '−', label: 'Decrease quantity for $name', decrease: true),
          plus: qtyButton(
              glyph: '+',
              label: 'Increase quantity for $name',
              decrease: false),
          value: canType
              ? smartPartOffset(
                  cart.qtyBoxOffsetX,
                  cart.qtyBoxOffsetY,
                  _QtyBox(
                    value: quantity,
                    disabled: recordId == null,
                    label: 'Quantity for $name',
                    style: qtyStyle,
                    onCommit: (int next) => cart.onChange?.call({
                      ...payload,
                      'value': next,
                      'quantity': next,
                      'delta': next - quantity,
                      'operation': 'set',
                      'fieldApiName': fieldName,
                    }),
                  ))
              : ConstrainedBox(
                  constraints: BoxConstraints(minWidth: _narrow ? 10 : 18),
                  child: WebText(quantityText,
                      textAlign: TextAlign.center, style: qtyStyle),
                ),
        ),
      ),
    );
  }

  /// - value + in order; a button set to the other side moves before or
  /// after everything else (web smartPartOrderStyle: order -1 / 1).
  List<Widget> _qtyParts({
    required double gap,
    required Widget minus,
    required Widget value,
    required Widget plus,
  }) {
    final bool minusRight = cart.qtyDecreasePlacement == 'right';
    final bool plusLeft = cart.qtyIncreasePlacement == 'left';
    final List<Widget> parts = <Widget>[
      if (plusLeft) plus,
      if (!minusRight) minus,
      value,
      if (!plusLeft) plus,
      if (minusRight) minus,
    ];
    return <Widget>[
      for (int index = 0; index < parts.length; index++) ...<Widget>[
        if (index > 0) SizedBox(width: gap),
        parts[index],
      ],
    ];
  }

  Widget _expandedActions(Map<String, Object?> record, int index, String name,
      Map<String, Object?> payload, Object? itemId) {
    final bool qtyInSelected = cart.qtyPlacement == 'selected';
    final List<
        ({
          int number,
          String label,
          String? icon,
          String? display,
          SmartEventCallback? callback,
          String placement
        })> actions = [];
    void add(int number, bool visible, String label, String? icon,
        String? display, SmartEventCallback? callback, String placement) {
      if (!visible) return;
      actions.add((
        number: number,
        label: label.isEmpty ? 'Custom Button $number' : label,
        icon: icon != null && smartIcons.containsKey(icon) ? icon : null,
        display: display,
        callback: callback,
        placement: placement,
      ));
    }

    add(
        1,
        cart.customButton1Visible,
        cart.customButton1Label,
        cart.customButton1Icon,
        cart.customButton1Display,
        cart.onCustomButton1,
        cart.customButton1Placement);
    add(
        2,
        cart.customButton2Visible,
        cart.customButton2Label,
        cart.customButton2Icon,
        cart.customButton2Display,
        cart.onCustomButton2,
        cart.customButton2Placement);
    add(
        3,
        cart.customButton3Visible == true ||
            (cart.customButton3Visible != false &&
                cart.onCustomButton3 != null),
        cart.customButton3Label ?? '',
        cart.customButton3Icon,
        cart.customButton3Display,
        cart.onCustomButton3,
        cart.customButton3Placement);
    add(
        4,
        cart.customButton4Visible == true ||
            (cart.customButton4Visible != false &&
                cart.onCustomButton4 != null),
        cart.customButton4Label ?? '',
        cart.customButton4Icon,
        cart.customButton4Display,
        cart.onCustomButton4,
        'none');
    if (actions.isEmpty && !qtyInSelected) return const SizedBox.shrink();

    Widget actionButton(
        ({
          int number,
          String label,
          String? icon,
          String? display,
          SmartEventCallback? callback,
          String placement
        }) action) {
      final bool disabled = action.callback == null || itemId == null;
      final String own = smartRowPropertyText(
              record, 'customButton${action.number}Label') ??
          _literalOr(action.label, action.label);
      final String label =
          own.isEmpty ? 'Custom Button ${action.number}' : own;
      final bool iconOnly = action.icon != null && action.display == 'icon';
      final ({
        String fill,
        String border,
        String text,
        SmartNumber size,
        bool? bold,
        SmartNumber radius,
        String shadow,
        SmartNumber width,
        SmartNumber height,
        bool wrap,
        String shape,
        String alignment
      }) look = switch (action.number) {
        1 => (
            fill: cart.customButton1Fill,
            border: cart.customButton1BorderColor,
            text: cart.customButton1TextColor,
            size: cart.customButton1TextSize,
            bold: cart.customButton1Bold,
            radius: cart.customButton1Radius,
            shadow: cart.customButton1Shadow,
            width: cart.customButton1Width,
            height: cart.customButton1Height,
            wrap: cart.customButton1WrapText,
            shape: cart.customButton1Shape,
            alignment: cart.customButton1Alignment,
          ),
        2 => (
            fill: cart.customButton2Fill,
            border: cart.customButton2BorderColor,
            text: cart.customButton2TextColor,
            size: cart.customButton2TextSize,
            bold: cart.customButton2Bold,
            radius: cart.customButton2Radius,
            shadow: cart.customButton2Shadow,
            width: cart.customButton2Width,
            height: cart.customButton2Height,
            wrap: cart.customButton2WrapText,
            shape: cart.customButton2Shape,
            alignment: cart.customButton2Alignment,
          ),
        3 => (
            fill: cart.customButton3Fill,
            border: cart.customButton3BorderColor,
            text: cart.customButton3TextColor,
            size: cart.customButton3TextSize,
            bold: cart.customButton3Bold,
            radius: cart.customButton3Radius,
            shadow: cart.customButton3Shadow,
            width: cart.customButton3Width,
            height: cart.customButton3Height,
            wrap: cart.customButton3WrapText,
            shape: cart.customButton3Shape,
            alignment: cart.customButton3Alignment,
          ),
        _ => (
            fill: '#ffffff',
            border: '#8badd8',
            text: '#245d9f',
            size: 12,
            bold: null,
            radius: 6,
            shadow: 'none',
            width: 'auto',
            height: 'auto',
            wrap: true,
            shape: 'none',
            alignment: 'center',
          ),
      };
      final fill = smartFill(look.fill);
      final double fontSize =
          smartNumber(look.size, 12, minimum: 8, maximum: 96);
      Widget button = Container(
        constraints: BoxConstraints(
            minHeight:
                math.max(30, smartNumber(look.height, 0, maximum: 1200))),
        width: smartNumberIsTyped(look.width)
            ? smartNumber(look.width, 0, maximum: 1200)
            : null,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
        decoration: SmartDecoration(
          color: fill.color ?? const Color(0xFFFFFFFF),
          gradient: fill.gradient,
          border: Border.all(
              color: smartColor(look.border) ?? const Color(0xFF8BADD8)),
          borderRadius: smartShapeRadius(
              look.shape, smartNumber(look.radius, 6, maximum: 600)),
          boxShadow: smartShadow(look.shadow),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          // Custom button alignment: left/center/right justify.
          mainAxisAlignment: switch (look.alignment) {
            'left' => MainAxisAlignment.start,
            'right' => MainAxisAlignment.end,
            _ => MainAxisAlignment.center,
          },
          children: [
            if (action.icon != null) ...[
              SizedBox(
                width: fontSize * 1.35,
                height: fontSize * 1.35,
                child: SmartIconGlyph(
                    iconId: action.icon!,
                    color: smartColor(look.text) ?? const Color(0xFF245D9F)),
              ),
              if (!iconOnly) const SizedBox(width: 6),
            ],
            if (!iconOnly)
              Flexible(
                child: WebText(
                  label,
                  maxLines: look.wrap ? null : 1,
                  overflow: look.wrap ? null : TextOverflow.ellipsis,
                  style: smartTextStyle(
                    fontSize: fontSize,
                    color: smartColor(look.text) ?? const Color(0xFF245D9F),
                    // Unset is the style sheet's 600.
                    fontWeight: switch (look.bold) {
                      true => FontWeight.w700,
                      false => FontWeight.w400,
                      null => FontWeight.w600,
                    },
                    height: 18 / fontSize,
                  ),
                ),
              ),
          ],
        ),
      );
      button = SmartShapeMask(shapeId: look.shape, child: button);
      if (disabled) button = Opacity(opacity: 0.5, child: button);
      final (Object?, Object?) customOffset = switch (action.number) {
        1 => (cart.customButton1OffsetX, cart.customButton1OffsetY),
        2 => (cart.customButton2OffsetX, cart.customButton2OffsetY),
        3 => (cart.customButton3OffsetX, cart.customButton3OffsetY),
        _ => (cart.customButton4OffsetX, cart.customButton4OffsetY),
      };
      return smartPartOffset(
          customOffset.$1,
          customOffset.$2,
          Semantics(
            button: true,
            explicitChildNodes: true,
            enabled: !disabled,
            label: label,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: disabled
                  ? null
                  : () => action.callback
                      ?.call({...payload, 'selectedRowIndex': index}),
              child: button,
            ),
          ));
    }

    final String? firstRight = actions
        .where((action) => action.placement == 'right')
        .map((action) => action.number)
        .firstOrNull
        ?.toString();
    final List<Widget> children = [];
    // A button set to the right stands after all the others.
    if (firstRight != null) {
      final right = actions
          .where((action) => action.placement == 'right')
          .toList();
      actions.removeWhere((action) => action.placement == 'right');
      actions.addAll(right);
    }
    for (final action in actions) {
      if (!qtyInSelected &&
          firstRight != null &&
          '${action.number}' == firstRight) {
        children.add(const Spacer());
      }
      children.add(actionButton(action));
    }
    return Semantics(
      container: true,
      label: 'Actions for $name',
      child: Padding(
        padding: const EdgeInsets.fromLTRB(8, 5, 8, 10),
        child: !qtyInSelected && firstRight == null
            ? Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: children,
              )
            : qtyInSelected
            ? Row(
                children: [
                  // + and - stand in the middle, between left and right buttons.
                  for (int i = 0; i < children.length; i++)
                    if (actions[i].placement != 'right') ...[
                      if (i > 0) const SizedBox(width: 8),
                      children[i],
                    ],
                  Expanded(
                    child: Center(
                        child: _quantity(record, name, payload, bar: true)),
                  ),
                  for (int i = 0; i < children.length; i++)
                    if (actions[i].placement == 'right') ...[
                      const SizedBox(width: 8),
                      children[i],
                    ],
                ],
              )
            : Row(
                children: [
                  for (int i = 0; i < children.length; i++) ...[
                    if (i > 0 &&
                        children[i] is! Spacer &&
                        children[i - 1] is! Spacer)
                      const SizedBox(width: 8),
                    children[i],
                  ],
                ],
              ),
      ),
    );
  }

  Widget _summary(double sidePadding) {
    final fill = smartFill(cart.summaryBackgroundColor);
    // Web nowrap: a long label stays on one line.
    final bool wrapTotal = cart.footerWrapText;
    Widget line(String label, String amount, {required bool total}) {
      final String alignment = total
          ? (cart.footerAlignment ?? cart.summary2Alignment)
          : cart.summaryAlignment;
      final TextStyle style = smartTextStyle(
        tight: true,
        height: 1.5,
        fontSize: total
            ? smartNumber(cart.footerTextSize,
                smartNumber(cart.summary2TextSize, 18, minimum: 8, maximum: 96),
                minimum: 8, maximum: 96)
            : smartNumber(cart.summaryTextSize, 14, minimum: 8, maximum: 96),
        color: total
            ? smartColor(cart.footerTextColor) ??
                smartColor(cart.summary2TextColor) ??
                const Color(0xFF1C3558)
            : smartColor(cart.summaryTextColor) ?? const Color(0xFF52657D),
        fontWeight: total
            ? (cart.footerBold && cart.summary2TextWeight
                ? FontWeight.w700
                : FontWeight.w400)
            : (cart.summaryTextWeight ? FontWeight.w700 : FontWeight.w400),
      );
      final bool wraps = total ? wrapTotal : cart.summaryWrapText;
      final Widget labelWidget = Flexible(
          child: WebText(label,
              style: style, softWrap: wraps, maxLines: wraps ? null : 1));
      final Widget amountWidget =
          WebText(amount, style: style, softWrap: wraps, maxLines: wraps ? null : 1);
      final MainAxisAlignment justify = switch (alignment) {
        'left' => MainAxisAlignment.start,
        'center' => MainAxisAlignment.center,
        'right' => MainAxisAlignment.end,
        _ => MainAxisAlignment.spaceBetween,
      };
      // The label never gets narrower than its longest word; what does not
      // fit sticks out on the right.
      final double least = 15 +
          smartTextWidth(context, amount, style) +
          (wraps ? label.split(RegExp(r'\s+')) : [label])
              .map((String word) => smartTextWidth(context, word, style))
              .fold<double>(0, math.max)
              .ceilToDouble();
      Widget row = SmartAtLeast(
        width: least.ceilToDouble(),
        child: Row(
          mainAxisAlignment: justify,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            labelWidget,
            const SizedBox(width: 15),
            amountWidget,
          ],
        ),
      );
      if (total) {
        row = smartPartOffset(
            cart.footerOffsetX,
            cart.footerOffsetY,
            _boxed(cart.footerWidth, 10000, Container(
              constraints: BoxConstraints(
                  minHeight: smartNumberIsTyped(cart.footerHeight)
                      ? smartNumber(cart.footerHeight, 0, maximum: 10000)
                      : 0),
              padding: const EdgeInsets.only(top: 8),
              decoration: SmartDecoration(
                color: smartFill(cart.footerBackgroundColor).color,
                gradient: smartFill(cart.footerBackgroundColor).gradient,

                border: Border(
                    top: BorderSide(
                        color: smartColor(cart.footerBorderColor) ??
                            const Color(0xFFDCE4EE))),
              ),
              child: row,
            )));
      }
      return row;
    }

    return smartPartOffset(
        cart.summaryOffsetX,
        cart.summaryOffsetY,
        _boxed(
            // Web: 0 or blank is the full width.
            smartNumber(cart.summaryWidth, 0, maximum: 10000) == 0
                ? null
                : cart.summaryWidth,
            10000,
            right: true,
            Container(
          constraints: BoxConstraints(
              minHeight: smartNumber(cart.summaryHeight, 148, minimum: 40)),
          padding: EdgeInsets.fromLTRB(sidePadding, 10, sidePadding, 10),
          decoration: SmartDecoration(
            color: fill.color ?? const Color(0xFFF7F9FC),
            gradient: fill.gradient,
            border: Border.all(
                color: smartColor(cart.summaryBorderColor) ??
                    const Color(0x00000000)),
            borderRadius:
                BorderRadius.circular(smartNumber(cart.summaryRadius, 8)),
            boxShadow: smartShadow(cart.summaryShadow),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              line(_literalOr(cart.subtotalLabel, 'Subtotal'),
                  _summaryAmount(cart.subtotalValue),
                  total: false),
              const SizedBox(height: 8),
              line(_literalOr(cart.discountLabel, 'Discount'),
                  _summaryAmount(cart.discountValue),
                  total: false),
              const SizedBox(height: 8),
              line(_literalOr(cart.taxLabel, 'Tax'),
                  _summaryAmount(cart.taxValue),
                  total: false),
              const SizedBox(height: 11),
              line(_literalOr(cart.totalLabel, 'Total'),
                  _summaryAmount(cart.totalValue),
                  total: true),
            ],
          ),
        )));
  }
}

/// Quantity typing box (web QtyBox): digits only, Enter/blur commits a
/// new whole number 0..99999, Escape restores.
class _QtyBox extends StatefulWidget {
  const _QtyBox({
    required this.value,
    required this.disabled,
    required this.label,
    required this.style,
    required this.onCommit,
  });

  final double value;
  final bool disabled;
  final String label;
  final TextStyle style;
  final ValueChanged<int> onCommit;

  @override
  State<_QtyBox> createState() => _QtyBoxState();
}

class _QtyBoxState extends State<_QtyBox> {
  late final TextEditingController _controller;
  final FocusNode _focusNode = FocusNode();

  String get _text => widget.value == widget.value.roundToDouble()
      ? '${widget.value.toInt()}'
      : '${widget.value}';

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: _text);
    _focusNode.addListener(() {
      if (!_focusNode.hasFocus) _commit();
    });
  }

  @override
  void didUpdateWidget(_QtyBox oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.value != widget.value && !_focusNode.hasFocus) {
      _controller.text = _text;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _commit() {
    final String text = _controller.text.trim();
    final int? next = int.tryParse(text);
    if (text.isEmpty ||
        next == null ||
        next < 0 ||
        next > 99999 ||
        next == widget.value) {
      _controller.text = _text;
      return;
    }
    widget.onCommit(next);
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      textField: true,
      label: widget.label,
      child: Container(
        width: 56,
        height: 40,
        padding: const EdgeInsets.symmetric(horizontal: 4),
        decoration: SmartDecoration(
          color: const Color(0xFFFFFFFF),
          border: Border.all(color: const Color(0xFFD1D5DB)),
          borderRadius: BorderRadius.circular(8),
        ),
        alignment: Alignment.center,
        child: Opacity(
          opacity: widget.disabled ? 0.6 : 1,
          child: EditableText(
            controller: _controller,
            focusNode: _focusNode,
            readOnly: widget.disabled,
            textAlign: TextAlign.center,
            style: smartInputStyle(context, widget.style),
            cursorColor: const Color(0xFF007AFF),
            backgroundCursorColor: const Color(0xFF8E8E93),
            keyboardType: TextInputType.number,
            onChanged: (String value) {
              final String digits = value.replaceAll(RegExp(r'[^0-9]'), '');
              final String limited =
                  digits.length > 5 ? digits.substring(0, 5) : digits;
              if (limited != value) {
                _controller.value = TextEditingValue(
                  text: limited,
                  selection: TextSelection.collapsed(offset: limited.length),
                );
              }
            },
            onSubmitted: (_) => _focusNode.unfocus(),
          ),
        ),
      ),
    );
  }
}

/// SmartEmptyState "bag" outline (shared shapes, stroke 1.4).
class _BagIconPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final double scale = size.width / 24;
    final Paint paint = Paint()
      ..color = const Color(0xFF9B9BA1)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4 * scale
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    for (final String data in const [
      'M6 8h12l-1 12H7L6 8z',
      'M9 8V6a3 3 0 0 1 6 0v2',
    ]) {
      canvas.drawPath(smartSvgPath(data, scaleX: scale, scaleY: scale), paint);
    }
  }

  @override
  bool shouldRepaint(_BagIconPainter old) => false;
}
