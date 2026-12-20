// Hand-written rendering for Smart Report Builder (`smart_report_builder`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_report_builder + smart/shared). The generator never overwrites this
// file; generated properties live in smart_report_builder.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_report_builder.props.g.dart';

/// Smart Report Builder (`smart_report_builder`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_report_builder.props.g.dart; see README.md for the full API.
class SmartReportBuilder extends SmartReportBuilderProps {
  const SmartReportBuilder({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.filterFormula,
    super.headerBodyColor,
    super.headerBold,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelColor,
    super.radius,
    super.rowBold,
    super.rowBorderColor,
    super.rowHeight,
    super.rowLabelColor,
    super.rowTextSize,
    super.shadow,
    super.summaryBackgroundColor,
    super.summaryTextColor,
    super.summaryTextSize,
    super.summaryTextWeight,
    super.tableBackgroundColor,
    super.tableBorderColor,
    super.tableRadius,
    super.textSource,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartReportSurface(report: this, bound: bound)),
    );
  }
}

// Report UI copied from smart_report_builder/SmartComponent.jsx +
// SmartComponent.css + reportModel.mjs. GAP (flagged, not faked): the
// web component is driven by an injected reportApi (list/get/run/
// export/save/share/catalog...) and this widget has no callbacks and
// no API channel in SmartBinding, so the editor, sharing, export and
// running a report cannot work here yet. What renders from host data:
//  - no rows supplied: the web SampleReport (its no-api rendering);
//  - binding.rows = report list entries ({name,label,folder,
//    ownerName,canEdit,visibility,description} as api.list returns):
//    folders + search + library table, opening a report shows the
//    viewer shell (dates, disabled Edit/Share/Export) with the web
//    "No rows" empty state until a result channel exists;
//  - textSource naming a report + binding.rows = result rows: the
//    viewer with the result table (columns from row keys, number
//    formatting/totals/subtotals as reportModel, 500-row cap note).
// binding.record may carry {canBuild,canCreate,canManage} for the
// Reports/Builder tabs. Proposed fix: a reportApi-shaped channel on
// the binding (or callbacks) owned by the shell/runtime.
const List<(String, String)> _datePresets = [
  ('all', 'All time'),
  ('today', 'Today'),
  ('yesterday', 'Yesterday'),
  ('this_week', 'This week'),
  ('last_week', 'Last week'),
  ('this_month', 'This month'),
  ('last_month', 'Last month'),
  ('this_year', 'This year'),
  ('last_year', 'Last year'),
  ('last_7_days', 'Last 7 days'),
  ('last_30_days', 'Last 30 days'),
  ('custom', 'Custom range'),
];
const String _unfiled = '\u0000unfiled';

bool _isBold(Object? value) =>
    value == true ||
    value == 'true' ||
    value == 'bold' ||
    (value is num && value >= 600) ||
    (value is String && (double.tryParse(value) ?? 0) >= 600);

String _formatCell(Object? value, bool number) {
  if (value == null || value == '') return '';
  if (number) {
    final double? parsed =
        value is num ? value.toDouble() : double.tryParse('$value');
    if (parsed == null || !parsed.isFinite) return '$value';
    final bool whole = parsed == parsed.roundToDouble();
    final String fixed = parsed.abs().toStringAsFixed(whole ? 0 : 2);
    final List<String> parts = fixed.split('.');
    final StringBuffer grouped = StringBuffer();
    for (int i = 0; i < parts[0].length; i++) {
      if (i > 0 && (parts[0].length - i) % 3 == 0) grouped.write(',');
      grouped.write(parts[0][i]);
    }
    final String body = parts.length > 1 ? '$grouped.${parts[1]}' : '$grouped';
    return parsed < 0 ? '-$body' : body;
  }
  final RegExpMatch? date =
      RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch('$value');
  if (date != null) {
    const List<String> months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec'
    ];
    return '${int.parse(date.group(3)!)} '
        '${months[int.parse(date.group(2)!) - 1]} ${date.group(1)}';
  }
  return '$value';
}

class _SmartReportSurface extends StatefulWidget {
  const _SmartReportSurface({required this.report, required this.bound});

  final SmartReportBuilder report;
  final SmartBinding bound;

  @override
  State<_SmartReportSurface> createState() => _SmartReportSurfaceState();
}

class _SmartReportSurfaceState extends State<_SmartReportSurface> {
  String _tab = 'reports';
  String _folder = '';
  String _search = '';
  String _editSearch = '';
  Map<String, Object?>? _picked;
  String _datePreset = 'all';
  bool _datesOpen = false;
  final TextEditingController _searchController = TextEditingController();
  final TextEditingController _editSearchController = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  final FocusNode _editSearchFocus = FocusNode();

  @override
  void dispose() {
    _searchController.dispose();
    _editSearchController.dispose();
    _searchFocus.dispose();
    _editSearchFocus.dispose();
    super.dispose();
  }

  SmartReportBuilder get report => widget.report;
  SmartBinding get bound => widget.bound;

  String get _fixedName {
    String source = report.textSource.trim();
    final RegExpMatch? literal =
        RegExp(r'^=\s*"([^"]*)"\s*$').firstMatch(source) ??
            RegExp(r'^=\s*(@?Reports\.[A-Za-z0-9_.]+)\s*$').firstMatch(source);
    if (literal != null) source = literal.group(1)!;
    if (source.startsWith('=')) return '';
    return source.replaceFirst(
        RegExp(r'^@?Reports\.(?:[A-Za-z][A-Za-z0-9_]*\.)?'), '');
  }

  bool get _canBuild => bound.record?['canBuild'] == true;
  bool get _canCreate => bound.record?['canCreate'] == true;

  TextStyle get _base => smartTextStyle(
      fontSize: 14,
      color: smartColor(report.labelColor) ?? const Color(0xFF1D1D1F));
  TextStyle get _muted =>
      smartTextStyle(fontSize: 12, color: const Color(0xFF6E6E73));
  TextStyle get _titleStyle => smartTextStyle(
        fontSize: smartNumber(report.headerTextSize, 17),
        color: smartColor(report.headerTextColor) ?? const Color(0xFF1D1D1F),
        fontWeight:
            _isBold(report.headerBold) ? FontWeight.w700 : FontWeight.w700,
      );

  Widget _button(String label,
      {VoidCallback? onTap, bool primary = false, bool link = false}) {
    final bool disabled = onTap == null;
    Widget child = Container(
      padding: link
          ? const EdgeInsets.symmetric(vertical: 2)
          : const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: link
          ? null
          : BoxDecoration(
              color:
                  primary ? const Color(0xFF007AFF) : const Color(0xFFFFFFFF),
              border: Border.all(
                  color: primary
                      ? const Color(0xFF007AFF)
                      : const Color(0xFFD2D2D7)),
              borderRadius: BorderRadius.circular(9),
            ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: smartTextStyle(
          fontSize: 13,
          color: link
              ? const Color(0xFF007AFF)
              : primary
                  ? const Color(0xFFFFFFFF)
                  : const Color(0xFF1D1D1F),
        ),
      ),
    );
    if (disabled && !link) child = Opacity(opacity: 0.5, child: child);
    return Semantics(
      button: true,
      explicitChildNodes: true,
      enabled: !disabled,
      label: label,
      child: GestureDetector(
          behavior: HitTestBehavior.opaque, onTap: onTap, child: child),
    );
  }

  Widget _searchBox(String placeholder, TextEditingController controller,
      FocusNode focusNode, ValueChanged<String> onChanged) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFFFF),
        border: Border.all(color: const Color(0xFFD2D2D7)),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Stack(
        children: [
          if (controller.text.isEmpty)
            Text(placeholder,
                style: smartTextStyle(
                    fontSize: 13, color: const Color(0xFF8E8E93))),
          EditableText(
            controller: controller,
            focusNode: focusNode,
            style: smartTextStyle(fontSize: 13, color: const Color(0xFF1D1D1F)),
            cursorColor: const Color(0xFF007AFF),
            backgroundCursorColor: const Color(0xFF8E8E93),
            onChanged: onChanged,
          ),
        ],
      ),
    );
  }

  Widget _errorLine() {
    final String? error = bound.error;
    if (error == null || error.isEmpty) return const SizedBox.shrink();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF0F0),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(error,
          style: smartTextStyle(fontSize: 13, color: const Color(0xFFC4161C))),
    );
  }

  Widget _emptyState(String title, String subtitle) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: 64,
              height: 64,
              child: CustomPaint(painter: _TableIconPainter()),
            ),
            const SizedBox(height: 12),
            Text(title,
                textAlign: TextAlign.center,
                style: smartTextStyle(
                    fontSize: 20,
                    color: const Color(0xFF1D1D1F),
                    fontWeight: FontWeight.w700,
                    height: 1.2)),
            const SizedBox(height: 6),
            Text(subtitle,
                textAlign: TextAlign.center,
                style: smartTextStyle(
                    fontSize: 14,
                    color: const Color(0xFF8E8E93),
                    height: 1.35)),
          ],
        ),
      ),
    );
  }

  BoxDecoration get _tableDecoration => BoxDecoration(
        color: smartColor(report.tableBackgroundColor),
        border: Border.all(
            color:
                smartColor(report.tableBorderColor) ?? const Color(0x00000000)),
        borderRadius: BorderRadius.circular(
            smartNumber(report.tableRadius, 10, maximum: 600)),
      );

  TextStyle get _thStyle => smartTextStyle(
        fontSize: 12,
        color: smartColor(report.headerTextColor) ?? const Color(0xFF6E6E73),
        fontWeight: FontWeight.w600,
      );

  TextStyle get _rowStyle => smartTextStyle(
        fontSize: smartNumber(report.rowTextSize, 14),
        color: smartColor(report.rowLabelColor) ??
            smartColor(report.labelColor) ??
            const Color(0xFF1D1D1F),
        fontWeight: _isBold(report.rowBold) ? FontWeight.w700 : FontWeight.w400,
      );

  TextStyle get _summaryStyle => smartTextStyle(
        fontSize: smartNumber(report.summaryTextSize, 14),
        color: smartColor(report.summaryTextColor) ?? const Color(0xFF1D1D1F),
        fontWeight: _isBold(report.summaryTextWeight)
            ? FontWeight.w700
            : FontWeight.w700,
      );

  Widget _headerRow(List<(String, int, bool)> columns) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: const BoxDecoration(
        border: Border(bottom: BorderSide(color: Color(0xFFE5E5EA))),
      ),
      child: Row(
        children: [
          for (final (String label, int flex, bool number) in columns)
            Expanded(
              flex: flex,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Text(label,
                    textAlign: number ? TextAlign.right : TextAlign.left,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: _thStyle),
              ),
            ),
        ],
      ),
    );
  }

  Widget _sampleReport() {
    const List<List<Object>> rows = [
      ['BBQ Burger', 12, '101.88'],
      ['Classic', 9, '62.91'],
      ['Cola', 21, '26.25'],
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          color: smartColor(report.headerBodyColor),
          child: Row(
            children: [
              Expanded(
                child: Text(
                    (report.label != null && report.label!.isNotEmpty)
                        ? report.label!
                        : 'Reports',
                    style: _titleStyle),
              ),
              _button('This month'),
              const SizedBox(width: 6),
              _button('Export'),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Expanded(
          child: DecoratedBox(
            decoration: _tableDecoration,
            child: SingleChildScrollView(
              child: Column(
                children: [
                  _headerRow(const [
                    ('Product', 3, false),
                    ('Count', 1, true),
                    ('Sum of Total', 1, true),
                  ]),
                  for (final List<Object> row in rows)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      decoration: BoxDecoration(
                        border: Border(
                            bottom: BorderSide(
                                color: smartColor(report.rowBorderColor) ??
                                    const Color(0xFFF0F0F2))),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                              flex: 3,
                              child: Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 8),
                                  child: Text('${row[0]}', style: _rowStyle))),
                          Expanded(
                              child: Text('${row[1]}',
                                  textAlign: TextAlign.right,
                                  style: _rowStyle)),
                          Expanded(
                              child: Text('${row[2]}',
                                  textAlign: TextAlign.right,
                                  style: _rowStyle)),
                        ],
                      ),
                    ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    color: smartColor(report.summaryBackgroundColor) ??
                        const Color(0xFFF5F5F7),
                    child: Row(
                      children: [
                        Expanded(
                            flex: 3,
                            child: Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 8),
                                child: Text('Total', style: _summaryStyle))),
                        Expanded(
                            child: Text('42',
                                textAlign: TextAlign.right,
                                style: _summaryStyle)),
                        Expanded(
                            child: Text('191.04',
                                textAlign: TextAlign.right,
                                style: _summaryStyle)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  List<Map<String, Object?>> get _reports => [
        for (final Map<String, Object?>? row in bound.rows ?? const [])
          if (row != null) row,
      ];

  List<Map<String, Object?>> _reportsIn(
      List<Map<String, Object?>> reports, String folder, String search) {
    final List<String> words = search
        .toLowerCase()
        .split(RegExp(r'\s+'))
        .where((String word) => word.isNotEmpty)
        .toList();
    return reports.where((Map<String, Object?> item) {
      final String itemFolder = item['folder']?.toString() ?? '';
      if (folder == _unfiled) {
        if (itemFolder.isNotEmpty) return false;
      } else if (folder.isNotEmpty &&
          itemFolder.toLowerCase() != folder.toLowerCase()) {
        return false;
      }
      final String text =
          '${item['label'] ?? ''} ${item['name'] ?? ''} ${item['description'] ?? ''}'
              .toLowerCase();
      return words.every(text.contains);
    }).toList();
  }

  Widget _library() {
    final List<Map<String, Object?>> reports = _reports;
    final List<String> folders = <String>{
      for (final Map<String, Object?> item in reports)
        if ((item['folder']?.toString() ?? '').isNotEmpty)
          item['folder'].toString(),
    }.toList();
    int countFor(String key) => key.isEmpty
        ? reports.length
        : key == _unfiled
            ? reports
                .where((Map<String, Object?> item) =>
                    (item['folder']?.toString() ?? '').isEmpty)
                .length
            : reports
                .where((Map<String, Object?> item) =>
                    (item['folder']?.toString() ?? '').toLowerCase() ==
                    key.toLowerCase())
                .length;
    final List<Map<String, Object?>> shown =
        _reportsIn(reports, _folder, _search);
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final bool narrow = constraints.maxWidth <= 640;
        final Widget folderNav = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final (String key, String text) in <(String, String)>[
              ('', 'All reports'),
              (_unfiled, 'No folder'),
              for (final String folder in folders) (folder, folder),
            ])
              Semantics(
                button: true,
                explicitChildNodes: true,
                selected: _folder == key,
                label: text,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => setState(() => _folder = key),
                  child: Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: _folder == key ? const Color(0xFFE8F1FF) : null,
                      borderRadius: BorderRadius.circular(9),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(text,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: smartTextStyle(
                                fontSize: 13,
                                color: _folder == key
                                    ? const Color(0xFF007AFF)
                                    : const Color(0xFF1D1D1F),
                                fontWeight: _folder == key
                                    ? FontWeight.w600
                                    : FontWeight.w400,
                              )),
                        ),
                        Text('${countFor(key)}', style: _muted),
                      ],
                    ),
                  ),
                ),
              ),
            if (_canCreate)
              Align(
                alignment: Alignment.centerLeft,
                child: _button('+ New folder'),
              ),
          ],
        );
        final Widget main = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _searchBox('Search reports', _searchController, _searchFocus,
                (String value) => setState(() => _search = value)),
            const SizedBox(height: 8),
            _errorLine(),
            if (bound.error != null && bound.error!.isNotEmpty)
              const SizedBox(height: 8),
            Expanded(
              child: bound.working == true
                  ? Align(
                      alignment: Alignment.topLeft,
                      child: Text('Loading reports…', style: _muted))
                  : shown.isEmpty
                      ? _emptyState(
                          reports.isNotEmpty
                              ? 'No reports match'
                              : 'No reports yet',
                          _canCreate
                              ? 'Make one in the Builder tab.'
                              : 'Ask a manager to make one.')
                      : DecoratedBox(
                          decoration: _tableDecoration,
                          child: Column(
                            children: [
                              _headerRow(const [
                                ('Report', 3, false),
                                ('Folder', 1, false),
                                ('Owner', 1, false),
                                ('Who can see', 2, false),
                                ('', 3, false),
                              ]),
                              Expanded(
                                child: ListView.builder(
                                  itemCount: shown.length,
                                  itemBuilder:
                                      (BuildContext context, int index) {
                                    final Map<String, Object?> item =
                                        shown[index];
                                    final String name =
                                        item['label']?.toString() ??
                                            item['name']?.toString() ??
                                            '';
                                    final bool canEdit =
                                        item['canEdit'] == true;
                                    return Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 8),
                                      decoration: const BoxDecoration(
                                        border: Border(
                                            bottom: BorderSide(
                                                color: Color(0xFFF0F0F2))),
                                      ),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            flex: 3,
                                            child: Align(
                                              alignment: Alignment.centerLeft,
                                              child: _button(name,
                                                  link: true,
                                                  onTap: () => setState(
                                                      () => _picked = item)),
                                            ),
                                          ),
                                          Expanded(
                                            flex: 1,
                                            child: Text(
                                              (item['folder']?.toString() ?? '')
                                                      .isEmpty
                                                  ? 'No folder'
                                                  : item['folder'].toString(),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style:
                                                  (item['folder']?.toString() ??
                                                              '')
                                                          .isEmpty
                                                      ? _muted
                                                      : _rowStyle,
                                            ),
                                          ),
                                          Expanded(
                                            flex: 1,
                                            child: Text(
                                              item['ownerName']?.toString() ??
                                                  'None',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: item['ownerName'] == null
                                                  ? _muted
                                                  : _rowStyle,
                                            ),
                                          ),
                                          Expanded(
                                            flex: 2,
                                            child: Text(
                                              item['visibility'] == 'private'
                                                  ? 'Only shared'
                                                  : 'Everyone in the app',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: _rowStyle,
                                            ),
                                          ),
                                          Expanded(
                                            flex: 3,
                                            child: canEdit
                                                ? Row(
                                                    mainAxisAlignment:
                                                        MainAxisAlignment.end,
                                                    children: [
                                                      Flexible(
                                                          child:
                                                              _button('Edit')),
                                                      const SizedBox(width: 6),
                                                      Flexible(
                                                          child:
                                                              _button('Share')),
                                                    ],
                                                  )
                                                : const SizedBox.shrink(),
                                          ),
                                        ],
                                      ),
                                    );
                                  },
                                ),
                              ),
                            ],
                          ),
                        ),
            ),
          ],
        );
        if (narrow) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              folderNav,
              const SizedBox(height: 12),
              Expanded(child: main)
            ],
          );
        }
        return Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: math.min(200, math.max(150, constraints.maxWidth * 0.28)),
              child: SingleChildScrollView(child: folderNav),
            ),
            const SizedBox(width: 12),
            Expanded(child: main),
          ],
        );
      },
    );
  }

  Widget _datesControl() {
    final String label = _datePresets
        .firstWhere(((String, String) preset) => preset.$1 == _datePreset,
            orElse: () => _datePresets.first)
        .$2;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        _button('$label ▾',
            onTap: () => setState(() => _datesOpen = !_datesOpen)),
        if (_datesOpen)
          Positioned(
            top: 36,
            left: 0,
            child: Container(
              width: 190,
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: const Color(0xFFFFFFFF),
                border: Border.all(color: const Color(0xFFE5E5EA)),
                borderRadius: BorderRadius.circular(12),
                boxShadow: const [
                  BoxShadow(
                      color: Color(0x33000000),
                      offset: Offset(0, 10),
                      blurRadius: 28),
                ],
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final (String value, String text) in _datePresets)
                    Semantics(
                      button: true,
                      explicitChildNodes: true,
                      selected: value == _datePreset,
                      label: text,
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => setState(() {
                          _datePreset = value;
                          _datesOpen = false;
                        }),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 8, vertical: 5),
                          decoration: BoxDecoration(
                            color: value == _datePreset
                                ? const Color(0xFFE8F1FF)
                                : null,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(text,
                              style: smartTextStyle(
                                  fontSize: 13,
                                  color: const Color(0xFF1D1D1F))),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _resultTable() {
    final List<Map<String, Object?>> rows = _reports;
    if (rows.isEmpty) {
      return _emptyState('No rows', 'Nothing matches these dates and filters.');
    }
    final List<String> columns = [
      for (final String key in rows.first.keys)
        if (key != '_id' && key != '_key' && key != '_subtotal') key,
    ];
    bool isNumber(String key) => rows.every(
        (Map<String, Object?> row) => row[key] == null || row[key] is num);
    final Map<String, bool> numeric = {
      for (final String key in columns) key: isNumber(key),
    };
    final int shownCount = math.min(500, rows.length);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (rows.length > shownCount) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF6E0),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              'Showing $shownCount of ${rows.length} rows. '
              'Add filters, or Export to get them all.',
              style:
                  smartTextStyle(fontSize: 12, color: const Color(0xFF8A5A00)),
            ),
          ),
          const SizedBox(height: 8),
        ],
        Expanded(
          child: DecoratedBox(
            decoration: _tableDecoration,
            child: Column(
              children: [
                _headerRow([
                  for (final String key in columns)
                    (key, numeric[key]! ? 1 : 2, numeric[key]!),
                ]),
                Expanded(
                  child: ListView.builder(
                    itemCount: shownCount,
                    itemBuilder: (BuildContext context, int index) {
                      final Map<String, Object?> row = rows[index];
                      final bool subtotal = row['_subtotal'] == true;
                      return Container(
                        constraints: BoxConstraints(
                            minHeight: smartNumber(report.rowHeight, 0)),
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        decoration: BoxDecoration(
                          color: subtotal
                              ? smartColor(report.summaryBackgroundColor) ??
                                  const Color(0xFFF5F5F7)
                              : null,
                          border: const Border(
                              bottom: BorderSide(color: Color(0xFFF0F0F2))),
                        ),
                        child: Row(
                          children: [
                            for (final String key in columns)
                              Expanded(
                                flex: numeric[key]! ? 1 : 2,
                                child: Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 8),
                                  child: Text(
                                    _formatCell(row[key], numeric[key]!),
                                    textAlign: numeric[key]!
                                        ? TextAlign.right
                                        : TextAlign.left,
                                    style: subtotal ? _summaryStyle : _rowStyle,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      );
                    },
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  color: smartColor(report.summaryBackgroundColor) ??
                      const Color(0xFFF5F5F7),
                  child: Row(
                    children: [
                      for (int i = 0; i < columns.length; i++)
                        Expanded(
                          flex: numeric[columns[i]]! ? 1 : 2,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Text(
                              numeric[columns[i]]!
                                  ? _formatCell(
                                      rows.fold<double>(
                                          0,
                                          (double sum,
                                                  Map<String, Object?> row) =>
                                              sum +
                                              (row[columns[i]] is num
                                                  ? (row[columns[i]] as num)
                                                      .toDouble()
                                                  : 0)),
                                      true)
                                  : i == 0
                                      ? 'Total'
                                      : '',
                              textAlign: numeric[columns[i]]!
                                  ? TextAlign.right
                                  : TextAlign.left,
                              style: _summaryStyle,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _viewer({required bool fixed}) {
    final Map<String, Object?>? picked = _picked;
    final String title = fixed
        ? ((report.label != null && report.label!.isNotEmpty)
            ? report.label!
            : _fixedName)
        : (picked?['label']?.toString() ?? picked?['name']?.toString() ?? '');
    final bool canEdit = picked?['canEdit'] == true;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          color: smartColor(report.headerBodyColor),
          child: Row(
            children: [
              if (!fixed) ...[
                _button('‹ All reports',
                    link: true, onTap: () => setState(() => _picked = null)),
                const SizedBox(width: 10),
              ],
              Expanded(
                child: Row(
                  children: [
                    Flexible(
                        child: Text(title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: _titleStyle)),
                    if ((picked?['folder']?.toString() ?? '').isNotEmpty) ...[
                      const SizedBox(width: 10),
                      Text(picked!['folder'].toString(), style: _muted),
                    ],
                  ],
                ),
              ),
              if (canEdit) ...[
                _button('Edit'),
                const SizedBox(width: 6),
                if (!fixed) ...[_button('Share'), const SizedBox(width: 6)],
              ],
              _button(bound.working == true ? 'Exporting…' : 'Export Excel'),
              const SizedBox(width: 6),
              _button('CSV'),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Align(alignment: Alignment.centerLeft, child: _datesControl()),
        const SizedBox(height: 10),
        _errorLine(),
        if (bound.error != null && bound.error!.isNotEmpty)
          const SizedBox(height: 8),
        Expanded(
          child: bound.working == true && !fixed
              ? Align(
                  alignment: Alignment.topLeft,
                  child: Text('Loading…', style: _muted))
              : fixed
                  ? _resultTable()
                  : _emptyState(
                      'No rows', 'Nothing matches these dates and filters.'),
        ),
      ],
    );
  }

  Widget _builder() {
    final List<Map<String, Object?>> editable = _reports
        .where((Map<String, Object?> item) => item['canEdit'] == true)
        .toList();
    final List<Map<String, Object?>> shown =
        _reportsIn(editable, '', _editSearch);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: _searchBox(
                  'Find a report to edit',
                  _editSearchController,
                  _editSearchFocus,
                  (String value) => setState(() => _editSearch = value)),
            ),
            if (_canCreate) ...[
              const SizedBox(width: 10),
              _button('New report', primary: true),
            ],
          ],
        ),
        const SizedBox(height: 10),
        _errorLine(),
        if (bound.error != null && bound.error!.isNotEmpty)
          const SizedBox(height: 8),
        Expanded(
          child: shown.isEmpty
              ? Align(
                  alignment: Alignment.topLeft,
                  child: Text(
                      editable.isNotEmpty
                          ? 'No reports match.'
                          : 'No reports you can edit yet.',
                      style: _muted))
              : ListView.builder(
                  itemCount: shown.length,
                  itemBuilder: (BuildContext context, int index) {
                    final Map<String, Object?> item = shown[index];
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFFFF),
                          border: Border.all(color: const Color(0xFFD2D2D7)),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                item['label']?.toString() ??
                                    item['name']?.toString() ??
                                    '',
                                style: _base.copyWith(
                                    fontWeight: FontWeight.w700)),
                            const SizedBox(height: 2),
                            Text(
                                (item['folder']?.toString() ?? '').isEmpty
                                    ? 'No folder'
                                    : item['folder'].toString(),
                                style: _muted),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool hasRows = bound.rows != null;
    final bool fixed = _fixedName.isNotEmpty;
    Widget content;
    if (!hasRows &&
        bound.working != true &&
        (bound.error == null || bound.error!.isEmpty)) {
      content = _sampleReport();
    } else if (fixed) {
      content = _viewer(fixed: true);
    } else if (_canBuild && _tab == 'builder') {
      content = _builder();
    } else if (_picked != null) {
      content = _viewer(fixed: false);
    } else {
      content = _library();
    }
    final fill = smartFill(report.backgroundColor);
    Widget root = DecoratedBox(
      decoration: BoxDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(report.borderColor) ?? const Color(0x00000000)),
        borderRadius:
            BorderRadius.circular(smartNumber(report.radius, 14, maximum: 600)),
        boxShadow: smartShadow(report.shadow),
      ),
      child: ClipRRect(
        borderRadius:
            BorderRadius.circular(smartNumber(report.radius, 14, maximum: 600)),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_canBuild && !fixed && hasRows) ...[
                Align(
                  alignment: Alignment.centerLeft,
                  child: Container(
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF2F2F7),
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        for (final (String value, String text) in const [
                          ('reports', 'Reports'),
                          ('builder', 'Builder'),
                        ])
                          Semantics(
                            button: true,
                            explicitChildNodes: true,
                            selected: _tab == value,
                            label: text,
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => setState(() => _tab = value),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 16, vertical: 6),
                                decoration: BoxDecoration(
                                  color: _tab == value
                                      ? const Color(0xFF007AFF)
                                      : null,
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Text(text,
                                    style: smartTextStyle(
                                      fontSize: 13,
                                      color: _tab == value
                                          ? const Color(0xFFFFFFFF)
                                          : const Color(0xFF1D1D1F),
                                    )),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 10),
              ],
              Expanded(child: content),
            ],
          ),
        ),
      ),
    );
    return Semantics(container: true, label: 'Reports', child: root);
  }
}

/// SmartEmptyState "table" outline (shared shapes, stroke 1.4).
class _TableIconPainter extends CustomPainter {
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
      'M5.5 5h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
      'M3.5 10h17M3.5 14.5h17M9.5 10v9',
    ]) {
      canvas.drawPath(smartSvgPath(data, scaleX: scale, scaleY: scale), paint);
    }
  }

  @override
  bool shouldRepaint(_TableIconPainter old) => false;
}
