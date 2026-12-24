// Hand-written rendering for Smart Table (`smart_table`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_table + smart/shared). The generator never overwrites this
// file; generated properties live in smart_table.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_types.dart';

part 'smart_table.props.g.dart';

/// Smart Table (`smart_table`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_table.props.g.dart; see README.md for the full API.
class SmartTable extends SmartTableProps {
  const SmartTable({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.column1Align,
    super.column1Color,
    super.column1Header,
    super.column1Source,
    super.column2Align,
    super.column2Color,
    super.column2Header,
    super.column2Source,
    super.column3Align,
    super.column3Color,
    super.column3Header,
    super.column3Source,
    super.column4Align,
    super.column4Color,
    super.column4Header,
    super.column4Source,
    super.column5Align,
    super.column5Color,
    super.column5Header,
    super.column5Source,
    super.column6Align,
    super.column6Color,
    super.column6Header,
    super.column6Source,
    super.column7Align,
    super.column7Color,
    super.column7Header,
    super.column7Source,
    super.column8Align,
    super.column8Color,
    super.column8Header,
    super.column8Source,
    super.column9Align,
    super.column9Color,
    super.column9Header,
    super.column9Source,
    super.column10Align,
    super.column10Color,
    super.column10Header,
    super.column10Source,
    super.column11Align,
    super.column11Color,
    super.column11Header,
    super.column11Source,
    super.column12Align,
    super.column12Color,
    super.column12Header,
    super.column12Source,
    super.customButton1Visible,
    super.customButton2Visible,
    super.customButton3Visible,
    super.backgroundColor,
    super.borderColor,
    super.customButton1Alignment,
    super.customButton1Bold,
    super.customButton1BorderColor,
    super.customButton1Display,
    super.customButton1Fill,
    super.customButton1Height,
    super.customButton1Icon,
    super.customButton1Label,
    super.customButton1Placement,
    super.customButton1Radius,
    super.customButton1Shadow,
    super.customButton1Shape,
    super.customButton1TextColor,
    super.customButton1TextSize,
    super.customButton1Width,
    super.customButton1WrapText,
    super.customButton2Alignment,
    super.customButton2Bold,
    super.customButton2BorderColor,
    super.customButton2Display,
    super.customButton2Fill,
    super.customButton2Height,
    super.customButton2Icon,
    super.customButton2Label,
    super.customButton2Placement,
    super.customButton2Radius,
    super.customButton2Shadow,
    super.customButton2Shape,
    super.customButton2TextColor,
    super.customButton2TextSize,
    super.customButton2Width,
    super.customButton2WrapText,
    super.customButton3Alignment,
    super.customButton3Bold,
    super.customButton3BorderColor,
    super.customButton3Display,
    super.customButton3Fill,
    super.customButton3Height,
    super.customButton3Icon,
    super.customButton3Label,
    super.customButton3Placement,
    super.customButton3Radius,
    super.customButton3Shadow,
    super.customButton3Shape,
    super.customButton3TextColor,
    super.customButton3TextSize,
    super.customButton3Width,
    super.customButton3WrapText,
    super.customButton4Alignment,
    super.customButton4Bold,
    super.customButton4BorderColor,
    super.customButton4Display,
    super.customButton4Fill,
    super.customButton4Height,
    super.customButton4Icon,
    super.customButton4Label,
    super.customButton4Placement,
    super.customButton4Radius,
    super.customButton4Shadow,
    super.customButton4Shape,
    super.customButton4TextColor,
    super.customButton4TextSize,
    super.customButton4Width,
    super.customButton4WrapText,
    super.emptySubtitle,
    super.emptyText,
    super.footerAlignment,
    super.footerBackgroundColor,
    super.footerBold,
    super.footerBorderColor,
    super.footerHeight,
    super.footerTextColor,
    super.footerTextSize,
    super.footerVisible,
    super.footerWidth,
    super.footerWrapText,
    super.headerAlignment,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerBoxHeight,
    super.headerShadow,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.itemDisabledWhen,
    super.labelAlignment,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.rowAlignment,
    super.rowBackgroundColor,
    super.rowBold,
    super.rowBorderColor,
    super.rowHeight,
    super.rowLabelColor,
    super.rowRadius,
    super.rowShadow,
    super.rowTextSize,
    super.rowWidth,
    super.rowWrapText,
    super.selectedRowColor,
    super.shadow,
    super.shapeId,
    super.summaryAlignment,
    super.summaryBackgroundColor,
    super.summaryBorderColor,
    super.summaryHeight,
    super.summaryRadius,
    super.summaryShadow,
    super.summaryTextColor,
    super.summaryTextSize,
    super.summaryTextWeight,
    super.summaryWidth,
    super.tableBackgroundColor,
    super.tableBorderColor,
    super.tableColumns,
    super.tableRadius,
    super.tableShadow,
    super.tableDateColumns,
    super.tableShowWhen,
    super.tableSort,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onCustomButton1,
    super.onCustomButton2,
    super.onCustomButton3,
    super.onCustomButton4,
    super.onRowSelect,
  });

  @override
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) {
          if (visible == false) return const SizedBox.shrink();
          return smartBindingWrap(
              bound, _SmartTableBody(table: this, bound: bound));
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

/// A stored date as the web table shows it: 2026-12-11T00:00:00.000Z.
String _rawDate(String held) {
  if (!RegExp(r'^\d{4}-\d{2}-\d{2}').hasMatch(held)) return held;
  final DateTime? when = DateTime.tryParse(
      held.length == 10 ? '${held}T00:00:00Z' : held.replaceFirst(' ', 'T'));
  if (when == null) return held;
  return DateTime.fromMillisecondsSinceEpoch(when.millisecondsSinceEpoch,
          isUtc: true)
      .toIso8601String();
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

/// Web SmartEmptyState: grey outline icon, bold title, grey line, centred.
Widget _emptyState(
    {required String title, String? subtitle, bool tableIcon = false}) {
  return Semantics(
    container: true,
    liveRegion: true,
    label: [title, if (subtitle != null && subtitle.isNotEmpty) subtitle]
        .join('. '),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 28),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          SizedBox(
            width: 64,
            height: 64,
            child: CustomPaint(
              painter: _EmptyIconPainter(tableIcon: tableIcon),
            ),
          ),
          const SizedBox(height: 12),
          if (title.isNotEmpty)
            WebText(
              title,
              textAlign: TextAlign.center,
              style: smartTextStyle(
                fontSize: 20.8,
                height: 1.2,
                color: const Color(0xFF1D1D1F),
                fontWeight: FontWeight.w700,
              ),
            ),
          if (subtitle != null && subtitle.isNotEmpty) ...[
            const SizedBox(height: 6),
            WebText(
              subtitle,
              textAlign: TextAlign.center,
              style: smartTextStyle(
                fontSize: 13,
                color: const Color(0xFF8E8E93),
                height: 1.35,
              ),
            ),
          ],
        ],
      ),
    ),
  );
}

class _EmptyIconPainter extends CustomPainter {
  const _EmptyIconPainter({required this.tableIcon});

  final bool tableIcon;

  @override
  void paint(Canvas canvas, Size size) {
    final Paint paint = Paint()
      ..color = const Color(0xFF9B9BA1)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4 * size.width / 24
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final double scale = size.width / 24;
    Offset point(double x, double y) => Offset(x * scale, y * scale);
    if (tableIcon) {
      // Web table outline: rounded rect, two row lines, one column line.
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromPoints(point(3.5, 5), point(20.5, 19)),
          Radius.circular(2 * scale),
        ),
        paint,
      );
      canvas.drawLine(point(3.5, 10), point(20.5, 10), paint);
      canvas.drawLine(point(3.5, 14.5), point(20.5, 14.5), paint);
      canvas.drawLine(point(9.5, 10), point(9.5, 19), paint);
    } else {
      // Web bag outline.
      final Path bag = Path()
        ..moveTo(point(6, 8).dx, point(6, 8).dy)
        ..lineTo(point(18, 8).dx, point(18, 8).dy)
        ..lineTo(point(17, 20).dx, point(17, 20).dy)
        ..lineTo(point(7, 20).dx, point(7, 20).dy)
        ..close();
      canvas.drawPath(bag, paint);
      canvas.drawArc(
        Rect.fromPoints(point(9, 3), point(15, 11)),
        3.141592653589793,
        3.141592653589793,
        false,
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_EmptyIconPainter oldDelegate) =>
      oldDelegate.tableIcon != tableIcon;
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

class _TableColumn {
  const _TableColumn(this.key, this.index, this.overrideSource,
      {this.header = '',
      this.align = '',
      this.color = '',
      this.date = false});
  final String key;
  final int index;
  final String? overrideSource;

  /// Listed-mode columnNHeader/Align/Color (SmartTable.jsx slot()):
  /// header override, left/center/right, validated cell colour.
  final String header;
  final String align;
  final String color;

  /// Holds a stored date or time.
  final bool date;

  String get headerText => header.trim().isNotEmpty ? header : key;
}

class _TableAction {
  const _TableAction(this.number, this.label, this.icon, this.display,
      this.placement, this.callback);
  final int number;
  final String label;
  final String icon;
  final String display;
  final String placement;
  final SmartEventCallback? callback;
}

class _SmartTableBody extends StatefulWidget {
  const _SmartTableBody({required this.table, required this.bound});
  final SmartTable table;
  final SmartBinding bound;

  @override
  State<_SmartTableBody> createState() => _SmartTableBodyState();
}

class _SmartTableBodyState extends State<_SmartTableBody> {
  final ScrollController _scroll = ScrollController();
  final ScrollController _across = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    _across.dispose();
    super.dispose();
  }

  String? _selectedId;
  String? _sortKey;
  String? _sortDirection;

  /// Last server-sort key sent to the host (web setListView effect):
  /// null = nothing sent yet, '' = no server sort.
  String? _serverSortSent;

  SmartTable get table => widget.table;
  SmartBinding get bound => widget.bound;

  List<Map<String, Object?>> get _rows => [
        for (final Map<String, Object?>? row in bound.rows ?? const [])
          if (row != null) row,
      ];

  String? _columnSource(int index) => switch (index) {
        0 => table.column1Source,
        1 => table.column2Source,
        2 => table.column3Source,
        3 => table.column4Source,
        4 => table.column5Source,
        5 => table.column6Source,
        6 => table.column7Source,
        7 => table.column8Source,
        8 => table.column9Source,
        9 => table.column10Source,
        10 => table.column11Source,
        11 => table.column12Source,
        _ => null,
      };

  List<_TableColumn> _columns(List<Map<String, Object?>> rows) {
    final RegExp fieldName = RegExp(r'^[A-Za-z][A-Za-z0-9_]*$');
    final List<String> listed = table.tableColumns.trim().isEmpty
        ? const []
        : table.tableColumns
            .split(',')
            .map((String item) => item.trim())
            .where(fieldName.hasMatch)
            .take(12)
            .toList();
    final List<String> keys;
    if (listed.isNotEmpty) {
      keys = listed.where((String key) => key != 'Id' && key != 'id').toList();
    } else {
      final Set<String> seen = {};
      keys = [
        for (final String key
            in (rows.isEmpty ? const <String>[] : rows.first.keys))
          if (fieldName.hasMatch(key) &&
              key != 'Id' &&
              key != 'id' &&
              !key.startsWith('__') &&
              seen.add(key))
            key,
      ].take(128).toList();
    }
    // Listed mode only: columnNHeader/Align/Color slot properties.
    final List<String> headers = [table.column1Header, table.column2Header, table.column3Header, table.column4Header, table.column5Header, table.column6Header, table.column7Header, table.column8Header, table.column9Header, table.column10Header, table.column11Header, table.column12Header];
    final List<String> aligns = [table.column1Align, table.column2Align, table.column3Align, table.column4Align, table.column5Align, table.column6Align, table.column7Align, table.column8Align, table.column9Align, table.column10Align, table.column11Align, table.column12Align];
    final List<String> colors = [table.column1Color, table.column2Color, table.column3Color, table.column4Color, table.column5Color, table.column6Color, table.column7Color, table.column8Color, table.column9Color, table.column10Color, table.column11Color, table.column12Color];
    final Set<String> dates = table.tableDateColumns
        .split(',')
        .map((String item) => item.trim())
        .toSet();
    return [
      for (int index = 0; index < keys.length; index++)
        _TableColumn(
          keys[index],
          index,
          (listed.isNotEmpty || (index > 0 && index < 5))
              ? _columnSource(index)
              : null,
          date: dates.contains(keys[index]),
          header: listed.isNotEmpty && index < headers.length
              ? headers[index]
              : '',
          align: listed.isNotEmpty && index < aligns.length
              ? aligns[index]
              : '',
          color: listed.isNotEmpty && index < colors.length
              ? colors[index]
              : '',
        ),
    ];
  }

  /// Web cellColor: the column colour, worked out for this row when it
  /// is a formula.
  Color? _cellColor(Map<String, Object?> row, _TableColumn column) =>
      column.color.isEmpty
          ? null
          : smartColor(
              smartRowPropertyText(row, 'column${column.index + 1}Color') ??
                  column.color);

  String _cellValue(Map<String, Object?> row, _TableColumn column) {
    final String? override = column.overrideSource;
    if (override != null && override.trim().isNotEmpty) {
      return _resolve(override, row,
          propKey: 'column${column.index + 1}Source');
    }
    if (row.containsKey(column.key)) {
      final Object? held = row[column.key];
      if (held is Map) return _plain(held['Name']);
      final Object? related = row['${column.key}__r'];
      if (related is Map && held != null && '$held'.isNotEmpty) {
        return _plain(related['Name']);
      }
      return column.date ? _rawDate(_plain(held)) : _plain(held);
    }
    return _mention(row, column.key);
  }

  List<_TableAction> _actions() {
    final List<_TableAction> all = [
      _TableAction(
          1,
          table.customButton1Label,
          table.customButton1Icon,
          table.customButton1Display,
          table.customButton1Placement,
          table.onCustomButton1),
      _TableAction(
          2,
          table.customButton2Label,
          table.customButton2Icon,
          table.customButton2Display,
          table.customButton2Placement,
          table.onCustomButton2),
      _TableAction(
          3,
          table.customButton3Label,
          table.customButton3Icon,
          table.customButton3Display,
          table.customButton3Placement,
          table.onCustomButton3),
      _TableAction(
          4,
          table.customButton4Label,
          table.customButton4Icon,
          table.customButton4Display,
          table.customButton4Placement,
          table.onCustomButton4),
    ];
    // Web: customButtonNVisible true shows, false hides, unset shows
    // only with an action; here the callback is the action, a saved
    // label also shows it (disabled, like a web button with no flow).
    final List<bool?> visibleFlags = [
      table.customButton1Visible,
      table.customButton2Visible,
      table.customButton3Visible,
      null,
    ];
    return all
        .where((_TableAction action) {
          final bool? visible = visibleFlags[action.number - 1];
          if (visible != null) return visible;
          // Not set: shown only when the button has an action.
          return action.callback != null;
        })
        .map((_TableAction action) => _TableAction(
              action.number,
              action.label.trim().isNotEmpty
                  ? action.label
                  : switch (action.number) {
                      1 => 'Delete',
                      2 => 'View',
                      _ => 'Button ${action.number}',
                    },
              smartIcons.containsKey(action.icon) ? action.icon : '',
              action.display,
              action.placement,
              action.callback,
            ))
        .toList();
  }

  int _compare(String a, String b) {
    double? when(String text) {
      final RegExpMatch? match =
          RegExp(r'^(\d{1,2})/(\d{1,2})(?:/(\d{4}))?(?:\s+(\d{1,2}):(\d{2}))?$')
              .firstMatch(text.trim());
      if (match == null) return null;
      return (int.parse(match.group(3) ?? '2000') * 1e8 +
              int.parse(match.group(2)!) * 1e6 +
              int.parse(match.group(1)!) * 1e4 +
              int.parse(match.group(4) ?? '0') * 100 +
              int.parse(match.group(5) ?? '0'))
          .toDouble();
    }

    final double? x = when(a) ?? double.tryParse(a);
    final double? y = when(b) ?? double.tryParse(b);
    if (a.isNotEmpty && b.isNotEmpty && x != null && y != null) {
      return x.compareTo(y);
    }
    return a.toLowerCase().compareTo(b.toLowerCase());
  }

  @override
  Widget build(BuildContext context) {
    final List<Map<String, Object?>> rows = _rows;
    final List<_TableColumn> columns = _columns(rows);
    final List<_TableAction> actions = _actions();
    final List<_TableAction> startActions = actions
        .where((_TableAction action) => action.placement == 'left')
        .toList();
    final List<_TableAction> endActions = actions
        .where((_TableAction action) => action.placement != 'left')
        .toList();

    // Show only: "Status=Low|Out of stock" keeps matching rows.
    final RegExpMatch? showMatch =
        RegExp(r'^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$')
            .firstMatch(table.tableShowWhen.trim());
    final _TableColumn? showColumn = showMatch == null
        ? null
        : columns
            .where((_TableColumn column) => column.key == showMatch.group(1))
            .firstOrNull;
    List<Map<String, Object?>> visibleRows = rows;
    if (showColumn != null) {
      final Set<String> allowed = showMatch!
          .group(2)!
          .split('|')
          .map((String value) => value.trim().toLowerCase())
          .toSet();
      visibleRows = rows
          .where((Map<String, Object?> row) => allowed
              .contains(_cellValue(row, showColumn).trim().toLowerCase()))
          .toList();
    }

    // Sort, exactly as SmartTable.jsx: a header tap (asc, then desc,
    // single column - no multi-sort), else the saved Sort
    // ("InStock asc"). A stored field sorts on the server (the host
    // re-reads the list in that order over every row, via
    // binding.onSortRequest = web setListView); a formula column
    // orders the loaded rows by its shown value.
    final List<String> savedSort = table.tableSort.trim().split(RegExp(r'\s+'));
    final String? sortKey =
        _sortKey ?? (savedSort.isEmpty ? null : savedSort.first);
    final String sortDirection = _sortDirection ??
        (savedSort.length > 1 && savedSort[1] == 'desc' ? 'desc' : 'asc');
    final _TableColumn? sortColumn = sortKey == null
        ? null
        : columns
            .where((_TableColumn column) => column.key == sortKey)
            .firstOrNull;
    final bool serverSort = sortColumn != null &&
        bound.onSortRequest != null &&
        (sortColumn.overrideSource == null ||
            sortColumn.overrideSource!.trim().isEmpty) &&
        (bound.serverSortFields == null ||
            bound.serverSortFields!.contains(sortColumn.key));
    final bool clientSort = sortColumn != null && !serverSort;
    if (bound.onSortRequest != null) {
      final String serverSortKey =
          serverSort ? '${sortColumn.key} $sortDirection' : '';
      if (serverSortKey != _serverSortSent) {
        _serverSortSent = serverSortKey;
        final Future<void> Function(Map<String, Object?> view) request =
            bound.onSortRequest!;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          request(serverSort
              ? <String, Object?>{
                  'sortField': sortColumn.key,
                  'sortDirection': sortDirection,
                }
              : <String, Object?>{});
        });
      }
    }
    final List<Map<String, Object?>> sortedRows = [...visibleRows];
    if (clientSort) {
      final Map<Map<String, Object?>, String> shown = {
        for (final Map<String, Object?> row in sortedRows)
          row: _cellValue(row, sortColumn),
      };
      sortedRows.sort((Map<String, Object?> a, Map<String, Object?> b) {
        final int order = _compare(shown[a]!, shown[b]!);
        return sortDirection == 'desc' ? -order : order;
      });
    }

    // Style sheet: 6/10 round every cell, 5/7 on a narrow screen.
    final EdgeInsets pad = MediaQuery.sizeOf(context).width <= 640
        ? const EdgeInsets.symmetric(horizontal: 7, vertical: 5)
        : const EdgeInsets.symmetric(horizontal: 10, vertical: 6);
    final double headerFontSize = smartNumber(
        table.headerTextSize ?? table.textSize, 13,
        minimum: 9, maximum: 96);
    final double headerHeight = smartNumberIsTyped(table.headerBoxHeight)
        ? smartNumber(table.headerBoxHeight, 0, maximum: 2000)
        : headerFontSize * 1.5 + pad.vertical + 1;
    final double rowFontSize =
        smartNumber(table.rowTextSize, 13, minimum: 8, maximum: 96);
    // Row height is a least height: large text or tall buttons need more.
    double rowContent = rowFontSize * 1.5;
    for (final _TableAction action in actions) {
      final _RowButtonLook look = _look(action);
      rowContent = math.max(
          rowContent,
          look.height ??
              math.max(26, (look.style.fontSize ?? 12) * 1.5 + 6));
    }
    final double rowHeight = math.max(
        smartNumber(table.rowHeight, 40, minimum: 22, maximum: 300),
        rowContent + pad.vertical + 1);
    final Color headerFill =
        smartFill(table.headerBodyColor).color ?? const Color(0xFFF9F9FB);
    final Color headerText =
        smartColor(table.headerTextColor) ?? const Color(0xFF6E6E73);
    final Color rowText =
        smartColor(table.rowLabelColor) ?? const Color(0xFF27374D);
    final Color rowBorder = smartColor(table.rowBorderColor) ??
        const Color.fromRGBO(60, 60, 67, 0.12);
    final Color selectedFill =
        smartColor(table.selectedRowColor) ?? const Color(0xFFE7F1FF);
    final bool working = bound.working == true;
    // Nothing is said about an empty list before the page has its data.
    final bool waiting = bound.loading == true && rows.isEmpty;

    TextStyle headerStyle() => smartTextStyle(
          fontSize: headerFontSize,
          color: headerText,
          fontWeight: table.headerBold ? FontWeight.w600 : FontWeight.w400,
          height: 1.5,
        ).copyWith(letterSpacing: headerFontSize * 0.02);
    // Headings are shown in capitals.
    String headerCaption(_TableColumn column) =>
        column.headerText.toUpperCase();
    // The sort sign is drawn: which font has it differs per computer.
    double signWidth(_TableColumn column) =>
        sortColumn?.key == column.key ? headerFontSize * 1.33 : 0;
    TextStyle cellStyle(Map<String, Object?> row, _TableColumn column) {
      final Color? own = _cellColor(row, column);
      final TextStyle style = smartTextStyle(
        fontSize: rowFontSize,
        // Listed columnNColor: validated colour, weight 600.
        color: own ?? rowText,
        fontWeight: own != null
            ? FontWeight.w600
            : table.rowBold
                ? FontWeight.w700
                : FontWeight.w400,
        height: 1.5,
      );
      return column.align == 'right'
          ? style.copyWith(
              fontFeatures: const <FontFeature>[FontFeature.tabularFigures()])
          : style;
    }

    double actionWidth(List<_TableAction> list) => list.isEmpty
        ? 0
        : list.fold<double>(pad.horizontal, (double sum, _TableAction action) {
            final _RowButtonLook look = _look(action);
            return sum + 4 + look.widthOf(context, action);
          });

    Widget actionButtons(
        List<_TableAction> list, Map<String, Object?> row, Object? id) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final _TableAction action in list) ...[
            if (action.placement != 'left') const SizedBox(width: 4),
            _rowButton(action, row, id),
            if (action.placement == 'left') const SizedBox(width: 4),
          ],
        ],
      );
    }

    // A heading leaves room for the handle that resizes its column (the
    // published app adds it when there are two columns or more).
    final int cells = columns.length +
        (startActions.isEmpty ? 0 : 1) +
        (endActions.isEmpty ? 0 : 1);
    final EdgeInsets headerPad = cells < 2 ? pad : pad.copyWith(right: 19);

    Widget headerCell(_TableColumn column, double width) {
      final bool sorted = sortColumn?.key == column.key;
      return Semantics(
        button: true,
        label:
            '${column.key}${sorted ? (sortDirection == 'desc' ? ', sorted descending' : ', sorted ascending') : ''}',
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => setState(() {
            if (sortKey == column.key) {
              _sortKey = column.key;
              _sortDirection = sortDirection == 'desc' ? 'asc' : 'desc';
            } else {
              _sortKey = column.key;
              _sortDirection = 'asc';
            }
          }),
          child: Container(
            width: width,
            height: headerHeight,
            padding: headerPad,
            decoration: SmartDecoration(
              color: headerFill,
              border: Border(
                bottom: BorderSide(
                    color: smartColor(table.headerBorderColor) ??
                        const Color(0x00000000)),
              ),
              boxShadow: smartShadow(table.headerShadow),
            ),
            alignment: switch (column.align.isNotEmpty
                ? column.align
                : table.headerAlignment ?? table.labelAlignment) {
              'center' => Alignment.center,
              'right' => Alignment.centerRight,
              _ => Alignment.centerLeft,
            },
            child: Row(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.end,
              children: <Widget>[
                Flexible(
                  child: WebText(
                    headerCaption(column),
                    maxLines: table.wrapText ? null : 1,
                    overflow: TextOverflow.clip,
                    textAlign: smartTextAlign(column.align.isNotEmpty
                        ? column.align
                        : table.headerAlignment ?? table.labelAlignment),
                    style: headerStyle(),
                  ),
                ),
                if (sorted)
                  CustomPaint(
                    size: Size(signWidth(column), headerFontSize * 1.5),
                    painter: _SortSignPainter(
                        headerText, headerFontSize, sortDirection == 'desc'),
                  ),
              ],
            ),
          ),
        ),
      );
    }

    Widget rowWidget(Map<String, Object?> row, int index, List<double> widths,
        double startWidth, double endWidth) {
      final Object? id = row['Id'] ?? row['id'];
      final String rowId = '${id ?? index}';
      final bool selected = _selectedId != null && _selectedId == rowId;
      final bool disabled =
          bound.disabled == true || _resolveBool(table.itemDisabledWhen, row,
            propKey: 'itemDisabledWhen');
      final Color? rowFill =
          selected ? selectedFill : smartFill(table.rowBackgroundColor).color;
      void pick() {
        if (disabled || id == null) return;
        setState(() => _selectedId = rowId);
        bound.onChange?.call(id);
        table.onRowSelect?.call({'record': row, 'recordId': id});
      }

      Widget cell(_TableColumn column, double width) {
        return Container(
          width: width,
          height: rowHeight,
          padding: pad,
          decoration: SmartDecoration(
            border: Border(bottom: BorderSide(color: rowBorder)),
          ),
          alignment: switch (column.align.isNotEmpty
              ? column.align
              : table.rowAlignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: WebText(
            _cellValue(row, column),
            maxLines: table.rowWrapText ? null : 1,
            softWrap: table.rowWrapText,
            overflow: TextOverflow.clip,
            textAlign: smartTextAlign(
                column.align.isNotEmpty ? column.align : table.rowAlignment),
            style: cellStyle(row, column),
          ),
        );
      }

      return SmartLayerOrigin(child: Semantics(
        button: true,
        selected: selected,
        enabled: !disabled,
        label: columns
            .map((_TableColumn column) => _cellValue(row, column))
            .where((String value) => value.isNotEmpty)
            .join(', '),
        onTap: disabled ? null : pick,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: disabled ? null : pick,
          child: Opacity(
            opacity: disabled ? 0.5 : 1,
            child: Container(
              height: rowHeight,
              decoration: SmartDecoration(
                color: rowFill,
                borderRadius: BorderRadius.circular(
                    smartNumber(table.rowRadius, 0, maximum: 100)),
                boxShadow: smartShadow(table.rowShadow),
              ),
              child: Row(
                children: [
                  if (startActions.isNotEmpty)
                    Container(
                      width: startWidth,
                      height: rowHeight,
                      padding: EdgeInsets.only(left: pad.left),
                      decoration: SmartDecoration(
                          border: Border(bottom: BorderSide(color: rowBorder))),
                      alignment: Alignment.centerLeft,
                      child: actionButtons(startActions, row, id),
                    ),
                  for (int i = 0; i < columns.length; i++)
                    cell(columns[i], widths[i]),
                  if (endActions.isNotEmpty)
                    Container(
                      width: endWidth,
                      height: rowHeight,
                      padding: EdgeInsets.only(right: pad.right),
                      decoration: SmartDecoration(
                          border: Border(bottom: BorderSide(color: rowBorder))),
                      alignment: Alignment.centerRight,
                      child: actionButtons(endActions, row, id),
                    ),
                ],
              ),
            ),
          ),
        ),
      ));
    }

    // Footer, as web: a partial list never reads as the whole list.
    final int allRows =
        bound.totalRows != null && bound.totalRows! > rows.length
            ? bound.totalRows!
            : rows.length;
    final bool partial = allRows > rows.length;
    final int totalCount = allRows;
    final int shownCount =
        showColumn != null ? visibleRows.length : rows.length;
    final String footerText = showColumn != null && partial
        ? '$shownCount matching in the first ${rows.length} of $allRows '
            'records${clientSort ? ', sorted among them' : ''}'
        : clientSort && partial
            ? '${rows.length} of $allRows records, sorted among the '
                '${rows.length} loaded'
            : totalCount > shownCount
                ? '$shownCount of $totalCount records'
                : totalCount == 1
                    ? '1 record'
                    : '$totalCount records';

    final fill = smartFill(table.backgroundColor);
    final double radius = smartNumber(table.radius, 10, maximum: 100);
    return Semantics(
      container: true,
      label: (table.label == null || table.label!.isEmpty)
          ? 'Smart Table'
          : table.label,
      child: Container(
        decoration: SmartDecoration(
          color: fill.color ?? const Color(0xFFFFFFFF),
          gradient: fill.gradient,
          // No colour is a see-through 1px line, which still takes its room.
          border: Border.all(
              color: smartColor(table.borderColor) ?? const Color(0x00000000)),
          borderRadius: BorderRadius.circular(radius),
          boxShadow: smartShadow(table.shadow),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(radius),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: Container(
                  decoration: SmartDecoration(
                    color: smartFill(table.tableBackgroundColor).color ??
                        const Color(0xFFFFFFFF),
                    gradient: smartFill(table.tableBackgroundColor).gradient,
                    border: Border.all(
                        color: smartColor(table.tableBorderColor) ??
                            const Color(0x00000000)),
                    borderRadius: BorderRadius.circular(
                        smartNumber(table.tableRadius, 4, maximum: 100)),
                    boxShadow: smartShadow(table.tableShadow),
                  ),
                  child: columns.isEmpty
                      ? Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Padding(
                              padding: const EdgeInsets.all(18),
                              child: WebText(
                                'Select a table source to display fields.',
                                style: smartTextStyle(
                                  fontSize: 14,
                                  color: const Color(0xFF27374D),
                                ),
                              ),
                            ),
                            if (!working)
                              Flexible(
                                child: SingleChildScrollView(
                                  child: _emptyState(
                                    tableIcon: true,
                                    title: table.emptyText.isNotEmpty
                                        ? table.emptyText
                                        : 'No records found',
                                    subtitle: table.emptySubtitle,
                                  ),
                                ),
                              )
                            else
                              _loadingState('Loading records'),
                          ],
                        )
                      : LayoutBuilder(
                          builder: (BuildContext context,
                              BoxConstraints whole) {
                            // The heading scrolls with the rows, so an empty
                            // list, as high as the table, does not fit either.
                            final double contentHeight = headerHeight +
                                (sortedRows.isEmpty
                                    ? (working || waiting ? 0 : whole.maxHeight)
                                    : sortedRows.length * rowHeight);
                            // Every column is as wide as its longest text;
                            // the room left over is shared in proportion.
                            final TextStyle heading = headerStyle();
                            final List<double> natural = [
                              for (final _TableColumn column in columns)
                                // No column asks for more than 360.
                                math.min(
                                    cells < 2 ? double.infinity : 360,
                                    sortedRows.fold<double>(
                                      smartTextWidth(context,
                                              headerCaption(column), heading) +
                                          signWidth(column) +
                                          headerPad.horizontal,
                                      (double widest,
                                              Map<String, Object?> row) =>
                                          math.max(
                                              widest,
                                              smartTextWidth(
                                                      context,
                                                      _cellValue(row, column),
                                                      cellStyle(row, column)) +
                                                  pad.horizontal),
                                    )),
                            ];
                            // Without rows there are no buttons: only the
                            // room round an empty heading is left.
                            double buttonsNatural(List<_TableAction> list) =>
                                list.isNotEmpty && sortedRows.isEmpty
                                    ? headerPad.horizontal
                                    : actionWidth(list);
                            final double startNatural =
                                buttonsNatural(startActions);
                            final double endNatural =
                                buttonsNatural(endActions);
                            final double naturalTotal = natural.fold<double>(
                                startNatural + endNatural,
                                (double sum, double width) => sum + width);
                            // One bar takes room, which can call for the
                            // other (a browser's overflow: auto).
                            final double side = smartScrollbarWidth();
                            final bool typedWidth =
                                smartNumberIsTyped(table.rowWidth);
                            // Web rowWidth: a typed width replaces the full
                            // width, with no per-column minimum.
                            final double typed = typedWidth
                                ? smartNumber(table.rowWidth, 0, maximum: 10000)
                                : 0;
                            bool down = contentHeight > whole.maxHeight + 0.5;
                            final bool across =
                                math.max(naturalTotal, typed) >
                                    whole.maxWidth - (down ? side : 0) + 0.5;
                            down = down ||
                                across &&
                                    contentHeight >
                                        whole.maxHeight - side + 0.5;
                            final double bar = down ? side : 0;
                            final double under = across ? side : 0;
                            final BoxConstraints outer = whole.copyWith(
                                minWidth: 0,
                                maxWidth: math.max(0, whole.maxWidth - bar));
                            final BoxConstraints constraints = typedWidth
                                ? outer.copyWith(minWidth: 0, maxWidth: typed)
                                : outer;
                            final double grow = naturalTotal <= 0
                                ? 1
                                : math.max(
                                    1, constraints.maxWidth / naturalTotal);
                            final double startWidth = startNatural * grow;
                            final double endWidth = endNatural * grow;
                            final List<double> widths = [
                              for (final double width in natural) width * grow,
                            ];
                            final double totalWidth = naturalTotal * grow;
                            final Widget grid = SingleChildScrollView(
                              controller: _across,
                              scrollDirection: Axis.horizontal,
                              child: SizedBox(
                                width:
                                    math.max(totalWidth, constraints.maxWidth),
                                child: Column(
                                  verticalDirection: VerticalDirection.up,
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    // Drawn last, so its shadow falls on the rows.
                                    Expanded(
                                      child: sortedRows.isEmpty
                                          ? (working
                                              ? _loadingState('Loading records')
                                              : waiting
                                              ? const SizedBox.shrink()
                                              : SingleChildScrollView(
                                                  controller: _scroll,
                                                  child: SizedBox(
                                                    height: whole.maxHeight
                                                            .isFinite
                                                        ? math.max(
                                                            0,
                                                            whole.maxHeight -
                                                                under)
                                                        : null,
                                                    child: _emptyState(
                                                    tableIcon: true,
                                                    title: table.emptyText
                                                            .isNotEmpty
                                                        ? table.emptyText
                                                        : 'No records found',
                                                    subtitle:
                                                        table.emptySubtitle,
                                                  )),
                                                ))
                                          : ListView.builder(
                                              controller: _scroll,
                                              itemCount: sortedRows.length,
                                              itemExtent: rowHeight,
                                              itemBuilder:
                                                  (BuildContext context,
                                                          int index) =>
                                                      rowWidget(
                                                          sortedRows[index],
                                                          index,
                                                          widths,
                                                          startWidth,
                                                          endWidth),
                                            ),
                                    ),
                                    Row(
                                      children: [
                                        if (startActions.isNotEmpty)
                                          Container(
                                            width: startWidth,
                                            height: headerHeight,
                                            decoration: SmartDecoration(
                                              color: headerFill,
                                              boxShadow: smartShadow(
                                                  table.headerShadow),
                                            ),
                                          ),
                                        for (int i = 0; i < columns.length; i++)
                                          headerCell(columns[i], widths[i]),
                                        if (endActions.isNotEmpty)
                                          Container(
                                            width: endWidth,
                                            height: headerHeight,
                                            decoration: SmartDecoration(
                                              color: headerFill,
                                              boxShadow: smartShadow(
                                                  table.headerShadow),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ],
                                ),
                              ),
                            );
                            if (bar == 0 && under == 0) return grid;
                            final Widget upright = Row(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Expanded(
                                    child: smartWithoutOwnBar(context, grid)),
                                if (bar > 0)
                                  SmartScrollbar(
                                      controller: _scroll, width: bar),
                              ],
                            );
                            if (under == 0) return upright;
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Expanded(child: upright),
                                Padding(
                                  padding: EdgeInsets.only(right: bar),
                                  child: SizedBox(
                                    height: under,
                                    child:
                                        SmartScrollbar.lying(_across, under),
                                  ),
                                ),
                              ],
                            );
                          },
                        ),
                ),
              ),
              if (table.footerVisible) _footer(footerText),
            ],
          ),
        ),
      ),
    );
  }

  Widget _footer(String text) {
    final double height = smartNumber(
        table.footerHeight ?? table.summaryHeight, 36,
        minimum: 22, maximum: 300);
    final fill =
        smartFill(table.footerBackgroundColor ?? table.summaryBackgroundColor);
    // Web: footerWidth, else summaryWidth (20-2000), else the full width;
    // never wider than the table.
    final double? width = smartNumberIsTyped(table.footerWidth)
        ? smartNumber(table.footerWidth, 0, maximum: 10000)
        : smartNumberIsTyped(table.summaryWidth) &&
                smartNumber(table.summaryWidth, 0) != 0
            ? smartNumber(table.summaryWidth, 200, minimum: 20)
            : null;
    final Widget footer = Container(
      width: width,
      height: height,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFF9F9FB),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(
                    table.footerBorderColor ?? table.summaryBorderColor) ??
                const Color(0x00000000)),
        borderRadius: BorderRadius.circular(
            smartNumber(table.summaryRadius, 4, maximum: 100)),
        boxShadow: smartShadow(table.summaryShadow),
      ),
      // The web footer is a flex row: one line always starts at the left;
      // the saved alignment only shows once the text wraps.
      alignment: Alignment.centerLeft,
      child: WebText(
        text,
        textAlign:
            smartTextAlign(table.footerAlignment ?? table.summaryAlignment),
        maxLines: table.footerWrapText ? null : 1,
        overflow: TextOverflow.clip,
        style: smartTextStyle(
          fontSize: smartNumber(
              table.footerTextSize ?? table.summaryTextSize, 12,
              minimum: 9, maximum: 96),
          color: smartColor(table.footerTextColor ?? table.summaryTextColor) ??
              const Color(0xFF8E8E93),
          fontWeight: table.footerBold || table.summaryTextWeight
              ? FontWeight.w700
              : FontWeight.w400,
          height: 1.5,
        ),
      ),
    );
    return width == null
        ? footer
        : Align(
            alignment: Alignment.topLeft, heightFactor: 1, child: footer);
  }

  _RowButtonLook _look(_TableAction action) {
    final (
      String fillValue,
      String borderValue,
      String textValue,
      Object radiusValue,
      String shadowValue,
      bool? bold,
      Object sizeValue,
      Object widthValue,
      Object heightValue,
      String shapeValue,
      bool wrap,
      String alignment
    ) = switch (action.number) {
      1 => (
          table.customButton1Fill,
          table.customButton1BorderColor,
          table.customButton1TextColor,
          table.customButton1Radius,
          table.customButton1Shadow,
          table.customButton1Bold,
          table.customButton1TextSize,
          table.customButton1Width,
          table.customButton1Height,
          table.customButton1Shape,
          table.customButton1WrapText,
          table.customButton1Alignment
        ),
      2 => (
          table.customButton2Fill,
          table.customButton2BorderColor,
          table.customButton2TextColor,
          table.customButton2Radius,
          table.customButton2Shadow,
          table.customButton2Bold,
          table.customButton2TextSize,
          table.customButton2Width,
          table.customButton2Height,
          table.customButton2Shape,
          table.customButton2WrapText,
          table.customButton2Alignment
        ),
      3 => (
          table.customButton3Fill,
          table.customButton3BorderColor,
          table.customButton3TextColor,
          table.customButton3Radius,
          table.customButton3Shadow,
          table.customButton3Bold,
          table.customButton3TextSize,
          table.customButton3Width,
          table.customButton3Height,
          table.customButton3Shape,
          table.customButton3WrapText,
          table.customButton3Alignment
        ),
      _ => (
          table.customButton4Fill,
          table.customButton4BorderColor,
          table.customButton4TextColor,
          table.customButton4Radius,
          table.customButton4Shadow,
          table.customButton4Bold,
          table.customButton4TextSize,
          table.customButton4Width,
          table.customButton4Height,
          table.customButton4Shape,
          table.customButton4WrapText,
          table.customButton4Alignment
        ),
    };
    return _RowButtonLook(
      fill: fillValue,
      textColor: smartColor(textValue) ?? const Color(0xFF007AFF),
      radius: smartNumberIsTyped(radiusValue)
          ? smartNumber(radiusValue, 8, maximum: 600)
          : null,
      shape: shapeValue,
      shadow: shadowValue,
      width: smartNumberIsTyped(widthValue)
          ? smartNumber(widthValue, 0, maximum: 1200)
          : null,
      height: smartNumberIsTyped(heightValue)
          ? smartNumber(heightValue, 26, minimum: 24, maximum: 1200)
          : null,
      wrap: wrap,
      alignment: alignment,
      style: smartTextStyle(
        fontSize: smartNumber(sizeValue, 12, minimum: 8, maximum: 96),
        color: smartColor(textValue) ?? const Color(0xFF007AFF),
        // Unset is the style sheet's 600.
        fontWeight: switch (bold) {
          true => FontWeight.w700,
          false => FontWeight.w400,
          null => FontWeight.w600,
        },
        height: 1.5,
      ),
    );
  }

  Widget _rowButton(_TableAction action, Map<String, Object?> row, Object? id) {
    final bool enabled = action.callback != null && bound.disabled != true;
    final bool iconOnly = action.icon.isNotEmpty && action.display == 'icon';
    final _RowButtonLook look = _look(action);
    final Color textColor = look.textColor;
    final fill = smartFill(look.fill);
    return Semantics(
      button: true,
      enabled: enabled,
      label: '${action.label} ${id ?? ''}'.trim(),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: enabled
            ? () => action.callback!({'record': row, 'recordId': id})
            : null,
        child: Opacity(
          opacity: enabled ? 1 : 0.4,
          child: Container(
            width: look.width,
            height: look.height,
            constraints: const BoxConstraints(minHeight: 26),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
            decoration: SmartDecoration(
              // The style sheet's pill: grey fill and never a border line.
              color: look.fill.isEmpty
                  ? const Color.fromRGBO(118, 118, 128, 0.12)
                  : fill.color,
              gradient: fill.gradient,
              borderRadius: look.shape.isEmpty
                  ? BorderRadius.circular(look.radius ?? 999)
                  : smartShapeRadius(look.shape, look.radius ?? 8),
              boxShadow: smartShadow(look.shadow),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: switch (look.alignment) {
                'left' => MainAxisAlignment.start,
                'right' => MainAxisAlignment.end,
                _ => MainAxisAlignment.center,
              },
              children: [
                if (action.icon.isNotEmpty) ...[
                  SizedBox(
                    width: 15,
                    height: 15,
                    child:
                        SmartIconGlyph(iconId: action.icon, color: textColor),
                  ),
                  if (!iconOnly) const SizedBox(width: 4),
                ],
                if (!iconOnly)
                  Flexible(
                    child: WebText(
                      action.label,
                      maxLines: look.wrap ? null : 1,
                      softWrap: look.wrap,
                      overflow: TextOverflow.clip,
                      style: look.style,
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

/// One row button as drawn: its saved settings over the style sheet.
class _RowButtonLook {
  const _RowButtonLook({
    required this.fill,
    required this.textColor,
    required this.radius,
    required this.shape,
    required this.shadow,
    required this.width,
    required this.height,
    required this.wrap,
    required this.alignment,
    required this.style,
  });

  final String fill;
  final Color textColor;
  final double? radius;
  final String shape;
  final String shadow;
  final double? width;
  final double? height;
  final bool wrap;
  final String alignment;
  final TextStyle style;

  double widthOf(BuildContext context, _TableAction action) {
    if (width != null) return width!;
    final bool iconOnly = action.icon.isNotEmpty && action.display == 'icon';
    return 24 +
        (action.icon.isEmpty ? 0 : 15) +
        (action.icon.isEmpty || iconOnly ? 0 : 4) +
        (iconOnly ? 0 : smartTextWidth(context, action.label, style));
  }
}

/// ▲ or ▼ after the heading of the sorted column, a space before it.
class _SortSignPainter extends CustomPainter {
  const _SortSignPainter(this.color, this.fontSize, this.down);

  final Color color;
  final double fontSize;
  final bool down;

  @override
  void paint(Canvas canvas, Size size) {
    final double left = fontSize * 0.326;
    final double right = left + fontSize * 0.927;
    final double top = fontSize * (down ? 0.386 : 0.341);
    final double bottom = fontSize * (down ? 1.16 : 1.114);
    canvas.drawPath(
      Path()
        ..moveTo(left, down ? top : bottom)
        ..lineTo(right, down ? top : bottom)
        ..lineTo((left + right) / 2, down ? bottom : top)
        ..close(),
      Paint()..color = color,
    );
  }

  @override
  bool shouldRepaint(_SortSignPainter oldDelegate) =>
      oldDelegate.color != color ||
      oldDelegate.fontSize != fontSize ||
      oldDelegate.down != down;
}
