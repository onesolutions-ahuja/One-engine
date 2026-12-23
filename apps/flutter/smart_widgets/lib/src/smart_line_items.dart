// Hand-written rendering for Smart Line Items (`smart_line_items`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_line_items + smart/shared). The generator never overwrites this
// file; generated properties live in smart_line_items.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_line_items.props.g.dart';

/// Smart Line Items (`smart_line_items`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_line_items.props.g.dart; see README.md for the full API.
class SmartLineItems extends SmartLineItemsProps {
  const SmartLineItems({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.collectionFormula,
    super.column2Source,
    super.column3Source,
    super.column4Source,
    super.column5Source,
    super.headerBold,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.itemDisabledWhen,
    super.lineItemsFont,
    super.lineItemsSeparator,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.rowBold,
    super.rowBorderColor,
    super.rowLabelColor,
    super.rowTextSize,
    super.shadow,
    super.textSize,
    super.textSource,
    super.width,
  });

  @override
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) {
          if (visible == false) return const SizedBox.shrink();
          return smartBindingWrap(
              bound, _SmartLineItemsBody(items: this, bound: bound));
        },
      );
}

// --- Row value resolution -------------------------------------------------
// binding.rows are the web records (row map keys are the record fields).
// A saved source that is a plain field reference (@Object.Field, @Field,
// @Object.Lookup.Name) reads that field from the row, exactly like the web
// lookup-name rule (linked record map / Field__r / __mentionValues); a
// literal source shows as written, like the web expression literal rule.
// A complex formula cannot run in the widget: the host may pre-resolve it
// into the row under the property name (e.g. row['cardValue']); otherwise
// it renders blank rather than inventing a value.
String _plain(Object? value) {
  if (value == null) return '';
  if (value is Map) return _plain(value['Name']);
  return '$value';
}

bool _truthy(Object? value) =>
    value == true ||
    value == 1 ||
    (value is String &&
        const ['true', 'yes', '1'].contains(value.trim().toLowerCase()));

String _mention(Map<String, Object?> row, String path) {
  final Object? mentions = row['__mentionValues'];
  if (mentions is Map) {
    if (mentions.containsKey('@$path')) return _plain(mentions['@$path']);
    final List<Object?> matches = mentions.keys
        .where((Object? key) => '$key'.endsWith('.$path'))
        .toList();
    if (matches.length == 1) return _plain(mentions[matches.single]);
  }
  return '';
}

String _resolve(String source, Map<String, Object?> row, {String? propKey}) {
  if (propKey != null && smartHasRowProperty(row, propKey)) return _plain(smartRowProperty(row, propKey));
  final String text = source.trim();
  if (text.isEmpty) return '';
  if (RegExp(r'^(?:https?:|asset:|data:image/)', caseSensitive: false)
          .hasMatch(text) ||
      RegExp(r'^[^\s@=(),"&]+@[^\s@]+\.[^\s@]+$').hasMatch(text) ||
      RegExp(r'^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?$').hasMatch(text)) {
    return text;
  }
  final RegExpMatch? simple =
      RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(text);
  if (simple != null) {
    final String path = simple.group(1)!;
    final List<String> parts = path.split('.');
    // @Object.Name is the record's own Name; @Object.Lookup.Name (or the
    // @Lookup.Name shorthand, when Lookup is a row field) is the linked
    // record's Name.
    if (parts.last == 'Name' &&
        parts.length == 2 &&
        !row.containsKey(parts.first) &&
        row.containsKey('Name')) {
      return _plain(row['Name']);
    }
    final String field = parts.last == 'Name' && parts.length > 1
        ? parts[parts.length - 2]
        : parts.last;
    if (row.containsKey(field)) {
      final Object? held = row[field];
      if (held is Map) return _plain(held['Name']);
      if (parts.last == 'Name' && parts.length > 1) {
        final Object? related = row['${field}__r'];
        if (related is Map) return _plain(related['Name']);
        final String mentioned = _mention(row, path);
        if (mentioned.isNotEmpty) return mentioned;
        return '';
      }
      return _plain(held);
    }
    final Object? related = row['${field}__r'];
    if (related is Map) return _plain(related['Name']);
    return _mention(row, path);
  }
  final RegExpMatch? quoted = RegExp(r'^=?"([^"]*)"$').firstMatch(text);
  if (quoted != null) return quoted.group(1)!;
  final bool formulaLike = text.startsWith('=') ||
      RegExp(r'@[A-Za-z]').hasMatch(text) ||
      text.startsWith('"') ||
      text.contains('(');
  return formulaLike ? '' : source;
}

bool _resolveBool(String source, Map<String, Object?> row, {String? propKey}) {
  if (propKey != null && smartHasRowProperty(row, propKey)) {
    return _truthy(smartRowProperty(row, propKey));
  }
  if (source.trim().isEmpty) return false;
  final RegExpMatch? simple =
      RegExp(r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(source.trim());
  if (simple != null && row.containsKey(simple.group(1))) {
    return _truthy(row[simple.group(1)]);
  }
  return _truthy(_resolve(source, row));
}

/// Loading: the web marks the region aria-busy and hides the empty state;
/// here the spinner glyph (web iconPaint spinner) shows while working.
Widget _loadingState(String label) {
  return Semantics(
    container: true,
    liveRegion: true,
    label: label,
    child: const Center(
      child: SizedBox(
        width: 28,
        height: 28,
        child: SmartIconGlyph(iconId: 'spinner', color: Color(0xFF8E8E93)),
      ),
    ),
  );
}

class _LineItem {
  const _LineItem(this.row, this.text, this.amount, this.second, this.extraText,
      this.extraAmount);
  final Map<String, Object?> row;
  final String text;
  final String amount;
  final String second;
  final String extraText;
  final String extraAmount;
}

/// Web lineText: numbers get 2 decimals (money), booleans Yes/No.
String _lineText(Object? value) {
  if (value == null || '$value'.trim().isEmpty) return '';
  if (value is num) return value.isFinite ? value.toStringAsFixed(2) : '';
  if (value is bool) return value ? 'Yes' : 'No';
  return '$value';
}

class _SmartLineItemsBody extends StatelessWidget {
  const _SmartLineItemsBody({required this.items, required this.bound});
  final SmartLineItems items;
  final SmartBinding bound;

  List<_LineItem> get _lines {
    final List<_LineItem> lines = [];
    for (final Map<String, Object?>? row in bound.rows ?? const []) {
      if (row == null) continue;
      String value(String source, String propKey,
          [List<String> fallbacks = const []]) {
        final String own = _resolve(source, row, propKey: propKey);
        if (own.trim().isNotEmpty) {
          // A resolved field keeps its raw value for money formatting.
          final RegExpMatch? simple = RegExp(
                  r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
              .firstMatch(source.trim());
          if (simple != null && row.containsKey(simple.group(1))) {
            return _lineText(row[simple.group(1)]);
          }
          if (smartHasRowProperty(row, propKey)) {
            return _lineText(smartRowProperty(row, propKey));
          }
          return own;
        }
        for (final String field in fallbacks) {
          if (row[field] != null && '${row[field]}'.trim().isNotEmpty) {
            return _lineText(row[field]);
          }
        }
        return '';
      }

      final _LineItem line = _LineItem(
        row,
        value(items.textSource, 'textSource', const ['Name', 'ProductName']),
        value(items.column2Source, 'column2Source',
            const ['LineTotal', 'Total', 'Amount']),
        value(items.column3Source, 'column3Source'),
        value(items.column4Source, 'column4Source'),
        value(items.column5Source, 'column5Source'),
      );
      if (line.text.isNotEmpty ||
          line.amount.isNotEmpty ||
          line.second.isNotEmpty ||
          line.extraText.isNotEmpty ||
          line.extraAmount.isNotEmpty) {
        lines.add(line);
      }
    }
    return lines;
  }

  @override
  Widget build(BuildContext context) {
    final List<_LineItem> lines = _lines;
    final String heading = (items.label != null &&
            items.label!.trim().isNotEmpty &&
            !items.label!.trim().startsWith('@'))
        ? items.label!.trim()
        : '';
    double size(Object? value, double fallback) {
      final double parsed = smartNumber(value, fallback, maximum: 96);
      return parsed > 0 ? parsed : fallback;
    }

    final Color textColor =
        smartColor(items.rowLabelColor) ?? const Color(0xFF1D1D1F);
    final double textSize = size(items.rowTextSize, 13);
    final bool monospace = items.lineItemsFont == 'monospace';
    TextStyle style(double fontSize, {FontWeight? weight, Color? color}) {
      final TextStyle base = smartTextStyle(
        fontSize: fontSize,
        color: color ?? textColor,
        fontWeight:
            weight ?? (items.rowBold ? FontWeight.w700 : FontWeight.w400),
        height: 1.3,
      );
      return monospace
          ? base.copyWith(
              fontFamily: 'monospace',
              fontFamilyFallback: const [
                'ui-monospace',
                'SFMono-Regular',
                'Menlo',
                'Consolas',
                'monospace'
              ],
            )
          : base;
    }

    final String separator = const ['dashed', 'solid', 'dotted', 'none']
            .contains(items.lineItemsSeparator)
        ? items.lineItemsSeparator
        : 'dashed';
    final Color separatorColor =
        smartColor(items.rowBorderColor) ?? const Color(0xFF8E8E93);

    Widget lineRow(_LineItem line, bool last) {
      final bool disabled = bound.disabled == true ||
          _resolveBool(items.itemDisabledWhen, line.row,
            propKey: 'itemDisabledWhen');
      Widget amountLine(String text, String amount, double fontSize,
          {double leftPadding = 0}) {
        return Padding(
          padding: EdgeInsets.only(left: leftPadding),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Expanded(child: Text(text, style: style(fontSize))),
              if (amount.isNotEmpty) ...[
                const SizedBox(width: 8),
                Text(
                  amount,
                  textAlign: TextAlign.right,
                  style: style(fontSize).copyWith(
                      fontFeatures: const [FontFeature.tabularFigures()]),
                ),
              ],
            ],
          ),
        );
      }

      return Semantics(
        container: true,
        enabled: !disabled,
        label: [
          line.text,
          line.amount,
          line.second,
          line.extraText,
          line.extraAmount
        ].where((String part) => part.isNotEmpty).join(', '),
        child: Opacity(
          opacity: disabled ? 0.5 : 1,
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 4),
            decoration: !last && separator != 'none'
                ? BoxDecoration(
                    border: Border(
                      bottom: BorderSide(
                        color: separatorColor,
                        // Dashed/dotted separators are painted below; the
                        // border keeps the row height identical.
                        width: separator == 'solid' ? 1 : 0,
                      ),
                    ),
                  )
                : null,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    amountLine(line.text, line.amount, textSize),
                    if (line.second.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(left: 12),
                        child: Opacity(
                          opacity: 0.75,
                          child:
                              Text(line.second, style: style(textSize * 0.85)),
                        ),
                      ),
                    if (line.extraText.isNotEmpty ||
                        line.extraAmount.isNotEmpty)
                      amountLine(
                          line.extraText, line.extraAmount, textSize * 0.85,
                          leftPadding: 12),
                  ],
                ),
                if (!last && separator != 'none' && separator != 'solid')
                  Positioned(
                    left: 0,
                    right: 0,
                    bottom: -4,
                    child: CustomPaint(
                      size: const Size(double.infinity, 1),
                      painter: _SeparatorPainter(
                          color: separatorColor, dotted: separator == 'dotted'),
                    ),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    final fill = smartFill(items.backgroundColor);
    final double radius = size(items.radius, 0);
    return Semantics(
      container: true,
      label: heading.isEmpty ? 'Line items' : heading,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: fill.color,
          gradient: fill.gradient,
          border: smartColor(items.borderColor) == null
              ? null
              : Border.all(color: smartColor(items.borderColor)!),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: smartShadow(items.shadow),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(radius),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (heading.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Text(
                      heading,
                      style: style(
                        size(items.headerTextSize, textSize),
                        weight: items.headerBold
                            ? FontWeight.w700
                            : FontWeight.w400,
                        color: smartColor(items.headerTextColor) ?? textColor,
                      ).copyWith(height: 1.25),
                    ),
                  ),
                Expanded(
                  child: lines.isEmpty
                      ? (bound.working == true
                          ? _loadingState('Loading line items')
                          : bound.error != null && bound.error!.isNotEmpty
                              ? Center(
                                  child: Text(
                                    bound.error!,
                                    textAlign: TextAlign.center,
                                    style: smartTextStyle(
                                        fontSize: 13,
                                        color: const Color(0xFFDC2626)),
                                  ),
                                )
                              // Web runtime shows nothing for no lines
                              // (the "choose a source" note is builder-only).
                              : const SizedBox.shrink())
                      : ListView.builder(
                          itemCount: lines.length,
                          itemBuilder: (BuildContext context, int index) =>
                              lineRow(lines[index], index == lines.length - 1),
                        ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SeparatorPainter extends CustomPainter {
  const _SeparatorPainter({required this.color, required this.dotted});
  final Color color;
  final bool dotted;

  @override
  void paint(Canvas canvas, Size size) {
    final Paint paint = Paint()
      ..color = color
      ..strokeWidth = 1;
    final double dash = dotted ? 1 : 6;
    final double gap = dotted ? 3 : 4;
    for (double x = 0; x < size.width; x += dash + gap) {
      canvas.drawLine(
          Offset(x, 0.5), Offset(math.min(x + dash, size.width), 0.5), paint);
    }
  }

  @override
  bool shouldRepaint(_SeparatorPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.dotted != dotted;
}
