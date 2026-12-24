// Hand-written rendering for Smart Report Builder (`smart_report_builder`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_report_builder + smart/shared). The generator never overwrites this
// file; generated properties live in smart_report_builder.props.g.dart.

import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_report_api.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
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
// SmartComponent.css + reportModel.mjs, wired to the binding's
// reportApi host channel (smart_report_api.dart, the web reportApi
// object exactly): list/folders, get+run with viewer inputs and the
// company time zone, exportFile, share (access/principals/setAccess/
// setOwner), builder editor (catalog/get/preview/save/remove).
// With no reportApi the web no-api rendering shows: SampleReport
// when the host supplied no rows; host rows still render the library
// / fixed result read-only, with Edit/Share/Export disabled because
// there is no channel to run them on — never a faked result.
// Editor note: field pickers are text/select fields over the
// catalog objects; the web drag-reorder of columns and the viewer
// column drag/filter are not reproduced (move up/down buttons are).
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
  // reportApi live state.
  SmartReportList? _list;
  bool _listLoaded = false;
  String _listError = '';
  SmartReportRow? _definition;
  bool _definitionCanEdit = false;
  Map<String, Object?> _inputs = <String, Object?>{};
  SmartReportResult? _result;
  String _runError = '';
  bool _running = false;
  bool _exporting = false;
  Timer? _runTimer;
  String _loadedName = '';
  // Share panel.
  Map<String, Object?>? _shareItem;
  SmartReportSharing? _sharing;
  SmartReportPrincipals? _principals;
  String _shareVisibility = 'app';
  List<Map<String, String>> _shareRows = <Map<String, String>>[];
  String _shareOwner = '';
  String _shareError = '';
  bool _shareBusy = false;
  // Editor.
  Map<String, Object?>? _draft;
  bool _draftIsNew = false;
  List<SmartReportRow> _catalog = const <SmartReportRow>[];
  SmartReportResult? _preview;
  String _editorError = '';
  bool _editorBusy = false;
  // Prompt / confirm / menu overlay.
  String _promptTitle = '';
  void Function(String)? _promptDone;
  String _confirmText = '';
  VoidCallback? _confirmDone;
  List<(String, String)>? _menuChoices;
  void Function(String)? _menuDone;
  final TextEditingController _promptController = TextEditingController();
  final FocusNode _promptFocus = FocusNode();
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
  final ScrollController _tableScroll = ScrollController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadList());
  }

  @override
  void didUpdateWidget(_SmartReportSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.bound.reportApi, bound.reportApi)) {
      _listLoaded = false;
      _loadedName = '';
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadList());
    }
    _maybeLoadFixed();
  }

  @override
  void dispose() {
    _runTimer?.cancel();
    _promptController.dispose();
    _promptFocus.dispose();
    _searchController.dispose();
    _editSearchController.dispose();
    _searchFocus.dispose();
    _editSearchFocus.dispose();
    _tableScroll.dispose();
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

  bool get _canBuild => _list?.canBuild ?? bound.record?['canBuild'] == true;
  bool get _canCreate => _list?.canCreate ?? bound.record?['canCreate'] == true;
  bool get _canManage => _list?.canManage ?? bound.record?['canManage'] == true;
  SmartReportApi? get _api => bound.reportApi;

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
      child: WebText(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: smartTextStyle(
          fontSize: 13,
          height: 1.5,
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
        border: Border.all(color: _inputBorder),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Stack(
        children: [
          if (controller.text.isEmpty)
            WebText(placeholder,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: smartTextStyle(
                    fontSize: _touch ? 16 : 13, height: 1.5, color: smartPageHint)),
          smartInputLine(
            context,
            smartTextStyle(
                fontSize: _touch ? 16 : 13, height: 1.5, color: const Color(0xFF1D1D1F)),
            EditableText(
              controller: controller,
              focusNode: focusNode,
              style: smartInputStyle(
                  context,
                  smartTextStyle(
                      fontSize: _touch ? 16 : 13,
                      height: 1.5,
                      color: const Color(0xFF1D1D1F))),
              cursorColor: const Color(0xFF007AFF),
              backgroundCursorColor: const Color(0xFF8E8E93),
              onChanged: onChanged,
            ),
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

  List<Map<String, Object?>> get _reports => _list != null
      ? [for (final SmartReportListItem item in _list!.reports) item.toMap()]
      : [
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

  /// Phones and tablets: larger letters in what is typed or picked.
  bool get _touch => MediaQuery.sizeOf(context).width <= 820;

  /// The page's own line round a typing box or a drop-down.
  static const Color _inputBorder = Color(0x293C3C43);

  TextStyle _cellText(Color color,
          {double size = 13, FontWeight weight = FontWeight.w400}) =>
      smartTextStyle(
          fontSize: size, height: 1.5, color: color, fontWeight: weight);

  Widget _folderRow(String key, String text, int count, bool narrow) {
    // In a row of folders each is as wide as its name.
    Widget fill(Widget child) => narrow ? child : Expanded(child: child);
    final bool on = _folder == key;
    final bool removable = _canManage &&
        _api != null &&
        key.isNotEmpty &&
        key != _unfiled;
    return Container(
      height: 31.5,
      decoration: SmartDecoration(
        color: on ? const Color(0xFFE8F1FF) : null,
        borderRadius: BorderRadius.circular(9),
      ),
      child: Row(
        mainAxisSize: narrow ? MainAxisSize.min : MainAxisSize.max,
        children: [
          fill(
            Semantics(
              button: true,
              explicitChildNodes: true,
              selected: on,
              label: text,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() => _folder = key),
                child: Padding(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  child: Row(
                    mainAxisSize:
                        narrow ? MainAxisSize.min : MainAxisSize.max,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      fill(
                        WebText(text,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: _cellText(
                                on
                                    ? const Color(0xFF007AFF)
                                    : const Color(0xFF1D1D1F),
                                weight: on
                                    ? FontWeight.w600
                                    : FontWeight.w400)),
                      ),
                      const SizedBox(width: 6),
                      WebText('$count',
                          style: _cellText(const Color(0xFF6E6E73),
                              size: 12,
                              weight:
                                  on ? FontWeight.w600 : FontWeight.w400)),
                    ],
                  ),
                ),
              ),
            ),
          ),
          if (removable) ...[
            const SizedBox(width: 4),
            Semantics(
              button: true,
              label: 'Delete folder $text',
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => _confirm(
                    'Delete the folder $text? Its reports stay, '
                    'with no folder.', () async {
                  try {
                    await _api!.deleteFolder(key);
                    if (!mounted) return;
                    if (_folder == key) setState(() => _folder = '');
                    _loadList();
                  } catch (error) {
                    if (mounted) {
                      setState(() => _listError = _errorText(error));
                    }
                  }
                }),
                child: Container(
                  width: 28.9,
                  height: 29.5,
                  decoration: SmartDecoration(
                    color: const Color(0xFFFFFFFF),
                    border: Border.all(color: const Color(0xFFD2D2D7)),
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: const CustomPaint(painter: _CrossPainter()),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// The list of reports: every column as wide as its longest text asks,
  /// the room left over shared in proportion, as a browser lays out a table.
  Widget _reportTable(
      List<Map<String, Object?>> shown, List<String> folders) {
    const Color ink = Color(0xFF1D1D1F);
    final Color rowColor = smartColor(report.rowLabelColor) ??
        smartColor(report.labelColor) ??
        ink;
    final bool touch = _touch;
    final double headingHeight = touch ? 34.5 : 36;
    final TextStyle heading = _cellText(
        smartColor(report.headerTextColor) ?? const Color(0xFF6E6E73),
        size: touch ? 12 : 13,
        weight: FontWeight.w600);
    final TextStyle cell = _cellText(rowColor,
        size: smartNumber(report.rowTextSize, touch ? 14 : 13),
        weight: _isBold(report.rowBold) ? FontWeight.w700 : FontWeight.w400);
    final TextStyle link = _cellText(ink);
    final TextStyle control = _cellText(ink, size: touch ? 16 : 13);
    final TextStyle none = _cellText(const Color(0xFF6E6E73), size: 12);
    String text(Map<String, Object?> item, String key) =>
        item[key]?.toString() ?? '';
    String nameOf(Map<String, Object?> item) =>
        text(item, 'label').isEmpty ? text(item, 'name') : text(item, 'label');
    String seenBy(Map<String, Object?> item) =>
        item['visibility'] == 'private' ? 'Only shared' : 'Everyone in the app';
    bool editable(Map<String, Object?> item) => item['canEdit'] == true;
    double wide(String value, TextStyle style) =>
        smartTextWidth(context, value, style);
    // A drop-down is as wide as its longest choice.
    final double folderBox = <String>['No folder', ...folders]
            .map((String folder) => wide(folder, control))
            .reduce(math.max) +
        39;
    final double edit = wide('Edit', link) + 26;
    final double share = wide('Share', link) + 26;
    double widest(Iterable<double> widths) =>
        widths.fold<double>(0, (double a, double b) => math.max(a, b));
    // A heading leaves room for the handle that resizes its column.
    final List<double> natural = <double>[
      math.max(wide('Report', heading) + 27,
          widest(shown.map((item) => wide(nameOf(item), link))) + 16),
      math.max(
          wide('Folder', heading) + 27,
          widest(shown.map((item) => editable(item) && _api != null
                  ? folderBox
                  : wide(
                      text(item, 'folder').isEmpty
                          ? 'No folder'
                          : text(item, 'folder'),
                      cell))) +
              16),
      math.max(
          wide('Owner', heading) + 27,
          widest(shown.map((item) => text(item, 'ownerName').isEmpty
                  ? wide('None', none)
                  : wide(text(item, 'ownerName'), cell))) +
              16),
      math.max(wide('Who can see', heading) + 27,
          widest(shown.map((item) => wide(seenBy(item), cell))) + 16),
      math.max(27, shown.any(editable) ? edit + share + 22 : 0),
    ];
    final double total =
        natural.fold<double>(0, (double a, double b) => a + b);
    final double asked = smartNumber(report.rowHeight, 0);
    double heightOf(Map<String, Object?> item) =>
        math.max(asked, editable(item) ? 50.5 : 40.5);
    return Container(
      decoration: _tableDecoration,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(
            math.max(0, smartNumber(report.tableRadius, 10, maximum: 600) - 1)),
        child: LayoutBuilder(
          builder: (BuildContext context, BoxConstraints box) {
            final double content = shown.fold<double>(headingHeight,
                (double sum, Map<String, Object?> item) => sum + heightOf(item));
            final double bar = content > box.maxHeight + 0.5
                ? smartScrollbarWidth()
                : 0;
            final double room = math.max(0, box.maxWidth - bar);
            final double grow = math.max(1, room / total);
            final List<double> widths = <double>[
              for (final double width in natural) width * grow,
            ];
            Widget at(int column, Widget child, {bool right = false}) =>
                SizedBox(
                  width: widths[column],
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: Align(
                      alignment:
                          right ? Alignment.centerRight : Alignment.centerLeft,
                      child: child,
                    ),
                  ),
                );
            Widget words(String value, TextStyle style) => WebText(value,
                maxLines: 1, overflow: TextOverflow.ellipsis, style: style);
            final Widget grid = SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: SizedBox(
                width: math.max(room, total),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      height: headingHeight,
                      decoration: const SmartDecoration(
                        border:
                            Border(bottom: BorderSide(color: Color(0xFFE5E5EA))),
                      ),
                      child: Row(
                        children: [
                          for (final (int column, String label) in const [
                            'Report',
                            'Folder',
                            'Owner',
                            'Who can see',
                            '',
                          ].indexed)
                            at(column, words(label, heading)),
                        ],
                      ),
                    ),
                    Expanded(
                      child: ListView.builder(
                        controller: _tableScroll,
                        itemCount: shown.length,
                        itemBuilder: (BuildContext context, int index) {
                          final Map<String, Object?> item = shown[index];
                          final String folder = text(item, 'folder');
                          final String owner = text(item, 'ownerName');
                          return Container(
                            height: heightOf(item),
                            decoration: SmartDecoration(
                              border: Border(
                                  bottom: BorderSide(
                                      color: smartColor(
                                              report.rowBorderColor) ??
                                          const Color(0xFFF0F0F2))),
                            ),
                            child: Row(
                              children: [
                                at(
                                    0,
                                    _button(nameOf(item), link: true,
                                        onTap: () {
                                      setState(() => _picked = item);
                                      if (_api != null) {
                                        _openReport('${item['name']}');
                                      }
                                    })),
                                at(
                                    1,
                                    editable(item) && _api != null
                                        ? _folderSelect(item, folder, folders,
                                            folderBox, control)
                                        : folder.isEmpty
                                            ? words('No folder', none)
                                            : words(folder, cell)),
                                at(
                                    2,
                                    owner.isEmpty
                                        ? words('None', none)
                                        : words(owner, cell)),
                                at(3, words(seenBy(item), cell)),
                                at(
                                    4,
                                    editable(item)
                                        ? Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              _button('Edit',
                                                  onTap: _api == null
                                                      ? null
                                                      : () => _openEditor(
                                                          '${item['name']}')),
                                              const SizedBox(width: 6),
                                              _button('Share',
                                                  onTap: _api == null
                                                      ? null
                                                      : () => _openShare(item)),
                                            ],
                                          )
                                        : const SizedBox.shrink(),
                                    right: true),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                  ],
                ),
              ),
            );
            if (bar == 0) return grid;
            return Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: smartWithoutOwnBar(context, grid)),
                SmartScrollbar(controller: _tableScroll, width: bar),
              ],
            );
          },
        ),
      ),
    );
  }

  /// A browser's drop-down with the folders to move a report to.
  Widget _folderSelect(Map<String, Object?> item, String folder,
          List<String> folders, double width, TextStyle style) =>
      Semantics(
        button: true,
        label: 'Folder of ${item['label'] ?? item['name']}',
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => _menu(
            <(String, String)>[
              ('', 'No folder'),
              for (final String name in folders) (name, name),
            ],
            (String to) async {
              try {
                await _api!.moveToFolder('${item['name']}', to);
                _loadList();
              } catch (error) {
                if (mounted) setState(() => _listError = _errorText(error));
              }
            },
          ),
          child: Container(
            width: width,
            height: _touch ? 36 : 32,
            padding: const EdgeInsets.only(left: 12, right: 3),
            decoration: SmartDecoration(
              color: const Color(0xFFFFFFFF),
              border: Border.all(color: _inputBorder),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: WebText(folder.isEmpty ? 'No folder' : folder,
                        maxLines: 1,
                        overflow: TextOverflow.clip,
                        style: style),
                  ),
                ),
                const CustomPaint(
                    size: Size(10, 6), painter: _ReportArrowPainter()),
              ],
            ),
          ),
        ),
      );

  Widget _library() {
    final List<Map<String, Object?>> reports = _reports;
    final List<String> folders = _list?.folders ??
        <String>{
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
        // Like the page, by the width of the screen, not of the report.
        final bool narrow = MediaQuery.sizeOf(context).width <= 640;
        final List<Widget> folderRows = <Widget>[
          for (final (String key, String text) in <(String, String)>[
            ('', 'All reports'),
            (_unfiled, 'No folder'),
            for (final String folder in folders) (folder, folder),
          ])
            _folderRow(key, text, countFor(key), narrow),
        ];
        final Widget newFolder = _button('+ New folder',
            link: true,
            onTap: _api == null
                ? null
                : () => _prompt('Folder name', (String name) async {
                      if (name.trim().isEmpty) return;
                      try {
                        final String folder =
                            await _api!.createFolder(name.trim());
                        if (!mounted) return;
                        setState(() => _folder = folder);
                        _loadList();
                      } catch (error) {
                        if (mounted) {
                          setState(() => _listError = _errorText(error));
                        }
                      }
                    }));
        final Widget folderNav = narrow
            ? Wrap(
                spacing: 2,
                runSpacing: 2,
                children: [...folderRows, if (_canCreate) newFolder],
              )
            : Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (final (int index, Widget row) in folderRows.indexed) ...[
                    if (index > 0) const SizedBox(height: 2),
                    row,
                  ],
                  if (_canCreate) ...[
                    const SizedBox(height: 2),
                    Align(alignment: Alignment.centerLeft, child: newFolder),
                  ],
                ],
              );
        final Widget main = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _searchBox('Search reports', _searchController, _searchFocus,
                (String value) => setState(() => _search = value)),
            const SizedBox(height: 8),
            if (_listError.isNotEmpty)
              Text(_listError,
                  style: smartTextStyle(
                      fontSize: 13, color: const Color(0xFFC4161C))),
            _errorLine(),
            if (bound.error != null && bound.error!.isNotEmpty)
              const SizedBox(height: 8),
            Expanded(
              child: bound.working == true || (_api != null && !_listLoaded)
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
                      : _reportTable(shown, folders),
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

  Widget _datesControl(String reportName) {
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
                        onTap: () {
                          setState(() {
                            _datePreset = value;
                            _datesOpen = false;
                          });
                          if (_api != null && reportName.isNotEmpty) {
                            _setInput('DatePreset', value, reportName);
                          }
                        },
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
            : '${_definition?['label'] ?? _fixedName}')
        : (picked?['label']?.toString() ?? picked?['name']?.toString() ?? '');
    final bool canEdit = _definitionCanEdit || picked?['canEdit'] == true;
    final String reportName = fixed ? _fixedName : '${picked?['name'] ?? ''}';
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
                _button('Edit',
                    onTap: _api == null ? null : () => _openEditor(reportName)),
                const SizedBox(width: 6),
                if (!fixed) ...[
                  _button('Share',
                      onTap: _api == null || picked == null
                          ? null
                          : () => _openShare(picked)),
                  const SizedBox(width: 6)
                ],
              ],
              _button(
                  _exporting || bound.working == true
                      ? 'Exporting…'
                      : 'Export Excel',
                  onTap: _api == null || reportName.isEmpty || _exporting
                      ? null
                      : () => _export(reportName, 'xlsx')),
              const SizedBox(width: 6),
              _button('CSV',
                  onTap: _api == null || reportName.isEmpty || _exporting
                      ? null
                      : () => _export(reportName, 'csv')),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            _datesControl(reportName),
            if (_datePreset == 'custom') ...[
              SizedBox(
                  width: 130,
                  child: _textField('From', '${_inputs['From'] ?? ''}',
                      (String value) => _setInput('From', value, reportName))),
              SizedBox(
                  width: 130,
                  child: _textField('To', '${_inputs['To'] ?? ''}',
                      (String value) => _setInput('To', value, reportName))),
            ],
            for (final String inputName in _inputNames)
              SizedBox(
                  width: 150,
                  child: _textField(inputName, '${_inputs[inputName] ?? ''}',
                      (String value) => _setInput(inputName, value, reportName),
                      placeholder: 'All')),
          ],
        ),
        const SizedBox(height: 10),
        if (_runError.isNotEmpty)
          Text(_runError,
              style:
                  smartTextStyle(fontSize: 13, color: const Color(0xFFC4161C))),
        _errorLine(),
        if (bound.error != null && bound.error!.isNotEmpty)
          const SizedBox(height: 8),
        Expanded(
          child: _running || (bound.working == true && !fixed)
              ? Align(
                  alignment: Alignment.topLeft,
                  child: Text('Loading…', style: _muted))
              : _result != null
                  ? _liveResult(_result!)
                  : fixed && _api == null
                      ? _resultTable()
                      : _emptyState('No rows',
                          'Nothing matches these dates and filters.'),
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
              _button('New report',
                  primary: true,
                  onTap: _api == null ? null : () => _openEditor(null)),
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
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: _api == null
                            ? null
                            : () => _openEditor('${item['name']}'),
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
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  List<String> get _inputNames => <String>[
        for (final String name in _inputs.keys)
          if (name != 'DatePreset' && name != 'From' && name != 'To') name,
      ];

  Widget _textField(String label, String value, ValueChanged<String> onChanged,
      {String? placeholder}) {
    return _ReportTextField(
      label: label,
      value: value,
      placeholder: placeholder,
      onChanged: onChanged,
    );
  }

  Widget _selectField(String label, String value,
      List<(String, String)> choices, ValueChanged<String> onChanged) {
    String shown = value;
    for (final (String choiceValue, String choiceLabel) in choices) {
      if (choiceValue == value) shown = choiceLabel;
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: _muted),
        const SizedBox(height: 2),
        _button('$shown ▾', onTap: () => _menu(choices, onChanged)),
      ],
    );
  }

  Widget _liveResult(SmartReportResult result) {
    if (result.rows.isEmpty) {
      return _emptyState('No rows', 'Nothing matches these dates and filters.');
    }
    if (result.showAs == 'tiles') {
      return ListView(
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final SmartReportRow row in result.rows)
                for (final SmartReportColumn column in result.columns)
                  Container(
                    width: 170,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF5F5F7),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(column.label, style: _muted),
                        Text(
                            _formatCell(
                                row[column.key], column.type == 'number'),
                            style: _titleStyle),
                      ],
                    ),
                  ),
            ],
          ),
        ],
      );
    }
    final List<SmartReportColumn> columns = result.columns;
    final int shownCount = math.min(500, result.rows.length);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (result.cut) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF6E0),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              'Showing $shownCount of ${result.total} '
              '${result.kind == 'summary' ? 'groups' : 'rows'}. '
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
                  for (final SmartReportColumn column in columns)
                    (
                      column.label,
                      column.type == 'number' ? 1 : 2,
                      column.type == 'number'
                    ),
                ]),
                Expanded(
                  child: ListView.builder(
                    itemCount: shownCount,
                    itemBuilder: (BuildContext context, int index) {
                      final SmartReportRow row = result.rows[index];
                      final bool subtotal = row['_subtotal'] == true;
                      return Container(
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
                            for (final SmartReportColumn column in columns)
                              Expanded(
                                flex: column.type == 'number' ? 1 : 2,
                                child: Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 8),
                                  child: Text(
                                    _formatCell(row[column.key],
                                        column.type == 'number'),
                                    textAlign: column.type == 'number'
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
                if (result.showTotals != false && result.totals.isNotEmpty)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    color: smartColor(report.summaryBackgroundColor) ??
                        const Color(0xFFF5F5F7),
                    child: Row(
                      children: [
                        for (int i = 0; i < columns.length; i++)
                          Expanded(
                            flex: columns[i].type == 'number' ? 1 : 2,
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Text(
                                result.totals.containsKey(columns[i].key)
                                    ? _formatCell(
                                        result.totals[columns[i].key], true)
                                    : i == 0
                                        ? 'Total'
                                        : '',
                                textAlign: columns[i].type == 'number'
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

  List<Map<String, Object?>> _draftBlocks(Map<String, Object?> draft) {
    final Object? blocks = draft['blocks'];
    if (blocks is List) {
      return <Map<String, Object?>>[
        for (final Object? block in blocks)
          if (block is Map) block.cast<String, Object?>(),
      ];
    }
    return <Map<String, Object?>>[];
  }

  Widget _editor() {
    final Map<String, Object?> draft = _draft!;
    final List<Map<String, Object?>> blocks = _draftBlocks(draft);
    final List<(String, String)> objectChoices = <(String, String)>[
      for (final SmartReportRow object in _catalog)
        (
          '${object['name'] ?? object['apiName'] ?? ''}',
          '${object['label'] ?? object['name'] ?? object['apiName'] ?? ''}',
        ),
    ];
    void update(VoidCallback change) => setState(change);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                  _draftIsNew
                      ? 'New report'
                      : 'Edit ${draft['label'] ?? draft['name']}',
                  style: _titleStyle),
            ),
            _button('Cancel',
                onTap: _editorBusy
                    ? null
                    : () => setState(() {
                          _draft = null;
                          _preview = null;
                        })),
            const SizedBox(width: 6),
            _button('Preview', onTap: _editorBusy ? null : _previewDraft),
            const SizedBox(width: 6),
            _button(_editorBusy ? 'Saving…' : 'Save report',
                primary: true, onTap: _editorBusy ? null : _saveDraft),
          ],
        ),
        const SizedBox(height: 6),
        Text(
            '@Reports.${_api?.app ?? ''}.'
            '${'${draft['name'] ?? ''}'.isNotEmpty ? draft['name'] : _nameFromLabel('${draft['label'] ?? ''}')}',
            style: _muted),
        if (_editorError.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(_editorError,
              style:
                  smartTextStyle(fontSize: 13, color: const Color(0xFFC4161C))),
        ],
        const SizedBox(height: 10),
        Expanded(
          child: ListView(
            children: [
              Wrap(spacing: 12, runSpacing: 10, children: [
                SizedBox(
                    width: 260,
                    child: _textField(
                        'Report name',
                        '${draft['label'] ?? ''}',
                        (String value) =>
                            update(() => draft['label'] = value))),
                SizedBox(
                    width: 260,
                    child: _textField(
                        'Description',
                        '${draft['description'] ?? ''}',
                        (String value) =>
                            update(() => draft['description'] = value))),
                _selectField(
                    'Type',
                    '${draft['kind'] ?? 'summary'}',
                    const [('summary', 'Summary'), ('table', 'Table')],
                    (String value) => update(() => draft['kind'] = value)),
                _selectField(
                    'Show as',
                    '${draft['showAs'] ?? 'table'}',
                    const [
                      ('table', 'Table'),
                      ('bar', 'Bar chart'),
                      ('line', 'Line chart'),
                      ('donut', 'Donut chart'),
                      ('tiles', 'Tiles'),
                    ],
                    (String value) => update(() => draft['showAs'] = value)),
                _selectField(
                    'Dates',
                    '${draft['datePreset'] ?? 'all'}',
                    _datePresets,
                    (String value) =>
                        update(() => draft['datePreset'] = value)),
                _selectField(
                    'Bucket',
                    '${draft['bucket'] ?? ''}',
                    const [
                      ('', 'None'),
                      ('day', 'Day'),
                      ('week', 'Week'),
                      ('month', 'Month'),
                    ],
                    (String value) => update(() => draft['bucket'] = value)),
                _selectField(
                    'Sort direction',
                    '${draft['sortDir'] ?? 'asc'}',
                    const [('asc', 'Ascending'), ('desc', 'Descending')],
                    (String value) => update(() => draft['sortDir'] = value)),
                if (_draftIsNew)
                  _selectField(
                      'Folder',
                      '${draft['folder'] ?? ''}',
                      <(String, String)>[
                        ('', 'No folder'),
                        for (final String folder in _list?.folders ?? const [])
                          (folder, folder),
                      ],
                      (String value) => update(() => draft['folder'] = value)),
              ]),
              const SizedBox(height: 14),
              for (int blockIndex = 0; blockIndex < blocks.length; blockIndex++)
                _editorBlock(draft, blocks, blockIndex, objectChoices),
              if (blocks.length < 4)
                Align(
                  alignment: Alignment.centerLeft,
                  child: _button('+ Add object',
                      onTap: () => update(() {
                            (draft['blocks'] as List).add(<String, Object?>{
                              'object': objectChoices.isEmpty
                                  ? ''
                                  : objectChoices.first.$1,
                              'label': '',
                              'dateField': '',
                              'groupBy': '',
                              'columns': <Object?>[
                                <String, Object?>{
                                  'field': '',
                                  'summary': 'COUNT',
                                  'label': '',
                                },
                              ],
                              'filters': <Object?>[],
                            });
                          })),
                ),
              if (!_draftIsNew) ...[
                const SizedBox(height: 14),
                Align(
                  alignment: Alignment.centerLeft,
                  child: _button('Delete report',
                      link: true,
                      onTap: _editorBusy
                          ? null
                          : () => _confirm(
                                  'Delete this report? This cannot be undone.',
                                  () async {
                                try {
                                  await _api!.remove('${draft['name']}');
                                  if (!mounted) return;
                                  setState(() {
                                    _draft = null;
                                    _picked = null;
                                    _tab = 'reports';
                                  });
                                  _loadList();
                                } catch (error) {
                                  if (mounted) {
                                    setState(
                                        () => _editorError = _errorText(error));
                                  }
                                }
                              })),
                ),
              ],
              if (_preview != null) ...[
                const SizedBox(height: 14),
                Text('Preview', style: _titleStyle),
                const SizedBox(height: 6),
                SizedBox(height: 260, child: _liveResult(_preview!)),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _editorBlock(
      Map<String, Object?> draft,
      List<Map<String, Object?>> blocks,
      int blockIndex,
      List<(String, String)> objectChoices) {
    final Map<String, Object?> block = blocks[blockIndex];
    final List<Map<String, Object?>> columns = <Map<String, Object?>>[
      if (block['columns'] is List)
        for (final Object? column in block['columns'] as List)
          if (column is Map) column.cast<String, Object?>(),
    ];
    final List<Map<String, Object?>> filters = <Map<String, Object?>>[
      if (block['filters'] is List)
        for (final Object? filter in block['filters'] as List)
          if (filter is Map) filter.cast<String, Object?>(),
    ];
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: const Color(0xFFE5E5EA)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(spacing: 12, runSpacing: 10, children: [
            if (objectChoices.isNotEmpty)
              _selectField('Object', '${block['object'] ?? ''}', objectChoices,
                  (String value) => setState(() => block['object'] = value))
            else
              SizedBox(
                  width: 200,
                  child: _textField(
                      'Object',
                      '${block['object'] ?? ''}',
                      (String value) =>
                          setState(() => block['object'] = value))),
            SizedBox(
                width: 200,
                child: _textField(
                    'Date field',
                    '${block['dateField'] ?? ''}',
                    (String value) =>
                        setState(() => block['dateField'] = value))),
            SizedBox(
                width: 200,
                child: _textField(
                    'Group by',
                    '${block['groupBy'] ?? ''}',
                    (String value) =>
                        setState(() => block['groupBy'] = value))),
            if (blocks.length > 1)
              _button('Remove object',
                  link: true,
                  onTap: () => setState(
                      () => (draft['blocks'] as List).removeAt(blockIndex))),
          ]),
          const SizedBox(height: 10),
          Text('Columns', style: _muted),
          for (int i = 0; i < columns.length; i++)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(spacing: 8, runSpacing: 6, children: [
                SizedBox(
                    width: 200,
                    child: _textField(
                        'Field',
                        '${columns[i]['field'] ?? ''}',
                        (String value) =>
                            setState(() => columns[i]['field'] = value))),
                _selectField(
                    'Summary',
                    '${columns[i]['summary'] ?? 'COUNT'}',
                    const [
                      ('COUNT', 'Count'),
                      ('SUM', 'Sum'),
                      ('AVG', 'Average'),
                      ('MIN', 'Minimum'),
                      ('MAX', 'Maximum'),
                    ],
                    (String value) =>
                        setState(() => columns[i]['summary'] = value)),
                SizedBox(
                    width: 200,
                    child: _textField(
                        'Heading',
                        '${columns[i]['label'] ?? ''}',
                        (String value) =>
                            setState(() => columns[i]['label'] = value))),
                _button('↑',
                    onTap: i == 0
                        ? null
                        : () => setState(() {
                              final List<dynamic> list =
                                  block['columns'] as List<dynamic>;
                              final Object? moved = list.removeAt(i);
                              list.insert(i - 1, moved);
                            })),
                _button('↓',
                    onTap: i == columns.length - 1
                        ? null
                        : () => setState(() {
                              final List<dynamic> list =
                                  block['columns'] as List<dynamic>;
                              final Object? moved = list.removeAt(i);
                              list.insert(i + 1, moved);
                            })),
                _button('Remove',
                    link: true,
                    onTap: () =>
                        setState(() => (block['columns'] as List<dynamic>).removeAt(i))),
              ]),
            ),
          if (columns.length < 20)
            Align(
              alignment: Alignment.centerLeft,
              child: _button('+ Add column',
                  link: true,
                  onTap: () => setState(
                      () => (block['columns'] as List).add(<String, Object?>{
                            'field': '',
                            'summary': 'COUNT',
                            'label': '',
                          }))),
            ),
          const SizedBox(height: 10),
          Text('Filters', style: _muted),
          for (int i = 0; i < filters.length; i++)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(spacing: 8, runSpacing: 6, children: [
                SizedBox(
                    width: 180,
                    child: _textField(
                        'Field',
                        '${filters[i]['field'] ?? ''}',
                        (String value) =>
                            setState(() => filters[i]['field'] = value))),
                _selectField(
                    'Operator',
                    '${filters[i]['operator'] ?? 'eq'}',
                    const [
                      ('eq', 'is'),
                      ('ne', 'is not'),
                      ('lt', 'less than'),
                      ('lte', 'at most'),
                      ('gt', 'more than'),
                      ('gte', 'at least'),
                      ('contains', 'contains'),
                      ('startsWith', 'starts with'),
                      ('in', 'is one of'),
                      ('isBlank', 'is blank'),
                      ('isNotBlank', 'is not blank'),
                    ],
                    (String value) =>
                        setState(() => filters[i]['operator'] = value)),
                SizedBox(
                    width: 180,
                    child: _textField(
                        'Value',
                        '${filters[i]['value'] ?? ''}',
                        (String value) =>
                            setState(() => filters[i]['value'] = value))),
                SizedBox(
                    width: 160,
                    child: _textField(
                        'Input name',
                        '${filters[i]['input'] ?? ''}',
                        (String value) =>
                            setState(() => filters[i]['input'] = value))),
                _button('Remove',
                    link: true,
                    onTap: () =>
                        setState(() => (block['filters'] as List).removeAt(i))),
              ]),
            ),
          if (filters.length < 10)
            Align(
              alignment: Alignment.centerLeft,
              child: _button('+ Add filter',
                  link: true,
                  onTap: () => setState(
                      () => (block['filters'] as List).add(<String, Object?>{
                            'field': '',
                            'operator': 'eq',
                            'value': '',
                            'input': '',
                          }))),
            ),
        ],
      ),
    );
  }

  Widget _sharePanel() {
    final Map<String, Object?> item = _shareItem!;
    final SmartReportPrincipals? principals = _principals;
    List<(String, String)> choicesFor(String type) {
      if (principals == null) return const <(String, String)>[];
      final List<SmartReportPrincipalChoice> choices = type == 'user'
          ? principals.users
          : type == 'permission_set'
              ? principals.permissionSets
              : principals.roles;
      return <(String, String)>[
        ('', 'Choose…'),
        for (final SmartReportPrincipalChoice choice in choices)
          (choice.value, choice.label),
      ];
    }

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFFFF),
        border: Border.all(color: const Color(0xFFE5E5EA)),
        borderRadius: BorderRadius.circular(14),
        boxShadow: const [
          BoxShadow(
              color: Color(0x33000000), offset: Offset(0, 10), blurRadius: 28),
        ],
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text('Share ${item['label'] ?? item['name']}',
                      style: _titleStyle),
                ),
                _button('Close',
                    link: true,
                    onTap: _shareBusy
                        ? null
                        : () => setState(() => _shareItem = null)),
              ],
            ),
            const SizedBox(height: 10),
            if (_shareBusy && _sharing == null)
              Text('Loading…', style: _muted)
            else ...[
              _selectField(
                  'Who can see',
                  _shareVisibility,
                  const [
                    ('app', 'Everyone who can open this app'),
                    ('private', 'Only owner, report managers and people below'),
                  ],
                  (String value) => setState(() => _shareVisibility = value)),
              const SizedBox(height: 10),
              for (int i = 0; i < _shareRows.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Wrap(spacing: 8, runSpacing: 6, children: [
                    _selectField(
                        'Type',
                        _shareRows[i]['type'] ?? 'role',
                        const [
                          ('role', 'Role'),
                          ('permission_set', 'Permission set'),
                          ('user', 'Person'),
                        ],
                        (String value) => setState(() {
                              _shareRows[i]['type'] = value;
                              _shareRows[i]['principal'] = '';
                            })),
                    _selectField(
                        'Who',
                        _shareRows[i]['principal'] ?? '',
                        choicesFor(_shareRows[i]['type'] ?? 'role'),
                        (String value) =>
                            setState(() => _shareRows[i]['principal'] = value)),
                    _selectField(
                        'Access',
                        _shareRows[i]['access'] ?? 'read',
                        const [('read', 'Can view'), ('edit', 'Can edit')],
                        (String value) =>
                            setState(() => _shareRows[i]['access'] = value)),
                    _button('Remove',
                        link: true,
                        onTap: () => setState(() => _shareRows.removeAt(i))),
                  ]),
                ),
              if (_shareRows.length < 50)
                Align(
                  alignment: Alignment.centerLeft,
                  child: _button('+ Add share',
                      link: true,
                      onTap: () =>
                          setState(() => _shareRows.add(<String, String>{
                                'type': 'role',
                                'principal': '',
                                'access': 'read',
                              }))),
                ),
              const SizedBox(height: 10),
              if (_canManage || item['isOwner'] == true)
                _selectField(
                    'Owner',
                    _shareOwner,
                    <(String, String)>[
                      ('', 'No owner'),
                      if (principals != null)
                        for (final SmartReportPrincipalChoice choice
                            in principals.users)
                          (choice.value, choice.label),
                    ],
                    (String value) => setState(() => _shareOwner = value))
              else
                Text('Owner: ${_sharing?.ownerName ?? 'None'}', style: _muted),
            ],
            if (_shareError.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(_shareError,
                  style: smartTextStyle(
                      fontSize: 13, color: const Color(0xFFC4161C))),
            ],
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerRight,
              child: _button(_shareBusy ? 'Saving…' : 'Save sharing',
                  primary: true, onTap: _shareBusy ? null : _saveShare),
            ),
          ],
        ),
      ),
    );
  }

  Widget _overlayCard(Widget child) {
    return Positioned.fill(
      child: ColoredBox(
        color: const Color(0x66000000),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560, maxHeight: 640),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: child,
            ),
          ),
        ),
      ),
    );
  }

  Widget _simpleCard(List<Widget> children) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFFFF),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: children,
      ),
    );
  }

  String _errorText(Object error) =>
      error is StateError ? error.message : '$error';

  Future<void> _loadList() async {
    final SmartReportApi? api = _api;
    if (api == null || !mounted) return;
    try {
      final SmartReportList list = await api.list();
      if (!mounted) return;
      setState(() {
        _list = list;
        _listLoaded = true;
        _listError = '';
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _listLoaded = true;
        _listError = _errorText(error);
      });
    }
    _maybeLoadFixed();
  }

  Map<String, Object?> get _pageInputs {
    // Filter Formula result: "Till=TILL1; Status=Paid" (; & newline).
    final Map<String, Object?> out = <String, Object?>{};
    for (final String part
        in report.filterFormula.split(RegExp(r'[;\n&]'))) {
      final int at = part.indexOf('=');
      if (at < 1) continue;
      final String name = part.substring(0, at).trim();
      if (RegExp(r'^[A-Za-z][A-Za-z0-9_]{0,39}$').hasMatch(name)) {
        out[name] = part.substring(at + 1).trim();
      }
    }
    return out;
  }

  void _maybeLoadFixed() {
    final String fixed = _fixedName;
    if (_api != null && fixed.isNotEmpty && _loadedName != fixed) {
      _loadedName = fixed;
      _openReport(fixed);
    }
  }

  Future<void> _openReport(String name) async {
    final SmartReportApi? api = _api;
    if (api == null) return;
    setState(() {
      _runError = '';
      _result = null;
      _definition = null;
    });
    try {
      final SmartReportGetResult got = await api.get(name);
      if (!mounted) return;
      final SmartReportRow definition = got.report;
      final Map<String, Object?> inputs = <String, Object?>{
        'DatePreset': definition['datePreset'] ?? 'all',
        'From': definition['dateFrom'] ?? '',
        'To': definition['dateTo'] ?? '',
      };
      final Object? blocks = definition['blocks'];
      if (blocks is List) {
        for (final Object? block in blocks) {
          if (block is Map && block['filters'] is List) {
            for (final Object? filter in block['filters'] as List) {
              if (filter is Map && '${filter['input'] ?? ''}'.isNotEmpty) {
                inputs['${filter['input']}'] = '';
              }
            }
          }
        }
      }
      inputs.addAll(_pageInputs);
      setState(() {
        _definition = definition;
        _definitionCanEdit = got.canEdit;
        _inputs = inputs;
        _datePreset = '${inputs['DatePreset'] ?? 'all'}';
      });
      _scheduleRun(name);
    } catch (error) {
      if (!mounted) return;
      setState(() => _runError = _errorText(error));
    }
  }

  void _scheduleRun(String name) {
    _runTimer?.cancel();
    _runTimer = Timer(const Duration(milliseconds: 250), () => _run(name));
  }

  Future<void> _run(String name) async {
    final SmartReportApi? api = _api;
    if (api == null || !mounted) return;
    setState(() {
      _running = true;
      _runError = '';
    });
    try {
      final SmartReportResult result = await api.run(
        name,
        SmartReportRunOptions(inputs: _inputs, timeZone: bound.timeZone),
      );
      if (!mounted) return;
      setState(() {
        _result = result;
        _running = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _result = null;
        _running = false;
        _runError = _errorText(error);
      });
    }
  }

  void _setInput(String name, Object? value, String reportName) {
    setState(() => _inputs = <String, Object?>{..._inputs, name: value});
    _scheduleRun(reportName);
  }

  Future<void> _export(String name, String format) async {
    final SmartReportApi? api = _api;
    if (api == null || _exporting) return;
    setState(() {
      _exporting = true;
      _runError = '';
    });
    try {
      await api.exportFile(
        name,
        SmartReportRunOptions(inputs: _inputs, timeZone: bound.timeZone),
        format,
      );
      if (!mounted) return;
      setState(() => _exporting = false);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _exporting = false;
        _runError = _errorText(error);
      });
    }
  }

  Future<void> _openShare(Map<String, Object?> item) async {
    final SmartReportApi? api = _api;
    if (api == null) return;
    setState(() {
      _shareItem = item;
      _sharing = null;
      _principals = null;
      _shareError = '';
      _shareBusy = true;
    });
    try {
      final List<Object> answers = await Future.wait<Object>([
        api.access('${item['name']}'),
        api.principals(),
      ]);
      if (!mounted) return;
      final SmartReportSharing sharing = answers[0] as SmartReportSharing;
      setState(() {
        _sharing = sharing;
        _principals = answers[1] as SmartReportPrincipals;
        _shareVisibility = sharing.visibility;
        _shareOwner = sharing.ownerId;
        _shareRows = [
          for (final SmartReportShare share in sharing.shares)
            <String, String>{
              'type': share.type,
              'principal': share.principal,
              'access': share.access,
            },
        ];
        _shareBusy = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _shareBusy = false;
        _shareError = _errorText(error);
      });
    }
  }

  Future<void> _saveShare() async {
    final SmartReportApi? api = _api;
    final Map<String, Object?>? item = _shareItem;
    if (api == null || item == null) return;
    setState(() {
      _shareBusy = true;
      _shareError = '';
    });
    try {
      await api.setAccess(
        '${item['name']}',
        SmartReportSharing(
          visibility: _shareVisibility,
          shares: [
            for (final Map<String, String> row in _shareRows)
              if ((row['principal'] ?? '').isNotEmpty)
                SmartReportShare(
                  type: row['type'] ?? 'role',
                  principal: row['principal']!,
                  access: row['access'] ?? 'read',
                ),
          ],
        ),
      );
      if ((_canManage || item['isOwner'] == true) &&
          _shareOwner != (_sharing?.ownerId ?? '')) {
        await api.setOwner('${item['name']}', _shareOwner);
      }
      if (!mounted) return;
      setState(() {
        _shareItem = null;
        _shareBusy = false;
      });
      _loadList();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _shareBusy = false;
        _shareError = _errorText(error);
      });
    }
  }

  Future<void> _openEditor(String? existingName) async {
    final SmartReportApi? api = _api;
    if (api == null) return;
    setState(() {
      _editorBusy = true;
      _editorError = '';
      _preview = null;
      _tab = 'builder';
    });
    try {
      if (_catalog.isEmpty) _catalog = await api.catalog();
      SmartReportRow draft;
      if (existingName != null) {
        final SmartReportGetResult got = await api.get(existingName);
        draft = jsonDecode(jsonEncode(got.report)) as Map<String, dynamic>;
      } else {
        final String object = _catalog.isEmpty
            ? ''
            : '${_catalog.first['name'] ?? _catalog.first['apiName'] ?? ''}';
        draft = <String, Object?>{
          'name': '',
          'label': '',
          'description': '',
          'kind': 'summary',
          'datePreset': 'all',
          'dateFrom': '',
          'dateTo': '',
          'bucket': '',
          'sortBy': '',
          'sortDir': 'asc',
          'showAs': 'table',
          if (_folder.isNotEmpty && _folder != _unfiled) 'folder': _folder,
          'blocks': <Object?>[
            <String, Object?>{
              'object': object,
              'label': '',
              'dateField': '',
              'groupBy': '',
              'columns': <Object?>[
                <String, Object?>{
                  'field': '',
                  'summary': 'COUNT',
                  'label': '',
                },
              ],
              'filters': <Object?>[],
            },
          ],
        };
      }
      if (!mounted) return;
      setState(() {
        _draft = draft.cast<String, Object?>();
        _draftIsNew = existingName == null;
        _editorBusy = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _editorBusy = false;
        _editorError = _errorText(error);
      });
    }
  }

  String _nameFromLabel(String label) {
    final List<String> words = label
        .replaceAll(RegExp(r'[^A-Za-z0-9 ]+'), ' ')
        .trim()
        .split(RegExp(r'\s+'))
        .where((String word) => word.isNotEmpty)
        .toList();
    String name = words
        .map((String word) => word[0].toUpperCase() + word.substring(1))
        .join();
    if (!RegExp(r'^[A-Za-z]').hasMatch(name)) name = 'Report$name';
    return name.length > 60 ? name.substring(0, 60) : name;
  }

  Future<void> _saveDraft() async {
    final SmartReportApi? api = _api;
    final Map<String, Object?>? draft = _draft;
    if (api == null || draft == null) return;
    final String name = '${draft['name'] ?? ''}'.isNotEmpty
        ? '${draft['name']}'
        : _nameFromLabel('${draft['label'] ?? ''}');
    setState(() {
      _editorBusy = true;
      _editorError = '';
    });
    try {
      final SmartReportRow saved =
          await api.save(name, <String, Object?>{...draft, 'name': name});
      if (!mounted) return;
      setState(() {
        _draft = null;
        _editorBusy = false;
        _tab = 'reports';
        _picked = <String, Object?>{
          'name': saved['name'] ?? name,
          'label': saved['label'] ?? draft['label'],
          'canEdit': true,
        };
      });
      _loadList();
      _openReport('${saved['name'] ?? name}');
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _editorBusy = false;
        _editorError = _errorText(error);
      });
    }
  }

  Future<void> _previewDraft() async {
    final SmartReportApi? api = _api;
    final Map<String, Object?>? draft = _draft;
    if (api == null || draft == null) return;
    final String name = '${draft['name'] ?? ''}'.isNotEmpty
        ? '${draft['name']}'
        : _nameFromLabel('${draft['label'] ?? ''}');
    setState(() {
      _editorBusy = true;
      _editorError = '';
    });
    try {
      final SmartReportResult result = await api.preview(
        <String, Object?>{...draft, 'name': name},
        SmartReportRunOptions(timeZone: bound.timeZone),
      );
      if (!mounted) return;
      setState(() {
        _preview = result;
        _editorBusy = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _editorBusy = false;
        _editorError = _errorText(error);
      });
    }
  }

  void _prompt(String title, void Function(String) done) {
    setState(() {
      _promptTitle = title;
      _promptDone = done;
      _promptController.text = '';
    });
  }

  void _confirm(String text, VoidCallback done) {
    setState(() {
      _confirmText = text;
      _confirmDone = done;
    });
  }

  void _menu(List<(String, String)> choices, void Function(String) done) {
    setState(() {
      _menuChoices = choices;
      _menuDone = done;
    });
  }

  @override
  Widget build(BuildContext context) {
    final bool hasRows = bound.rows != null || _api != null;
    final bool fixed = _fixedName.isNotEmpty;
    if (_api != null && fixed) _maybeLoadFixed();
    Widget content;
    if (_draft != null) {
      content = _editor();
    } else if (!hasRows &&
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
          // Inside the line round the report (always 1px, often unseen).
          padding: const EdgeInsets.all(15),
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
                                child: WebText(text,
                                    style: smartTextStyle(
                                      fontSize: 13,
                                      height: 1.5,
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
    final Widget stacked = Stack(
      children: [
        root,
        if (_shareItem != null) _overlayCard(_sharePanel()),
        if (_menuChoices != null)
          _overlayCard(_simpleCard([
            for (final (String value, String label) in _menuChoices!)
              _button(label, link: true, onTap: () {
                final void Function(String)? done = _menuDone;
                setState(() {
                  _menuChoices = null;
                  _menuDone = null;
                });
                done?.call(value);
              }),
            _button('Cancel',
                link: true,
                onTap: () => setState(() {
                      _menuChoices = null;
                      _menuDone = null;
                    })),
          ])),
        if (_promptDone != null)
          _overlayCard(_simpleCard([
            Text(_promptTitle, style: _titleStyle),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
              decoration: BoxDecoration(
                border: Border.all(color: const Color(0xFFD2D2D7)),
                borderRadius: BorderRadius.circular(8),
              ),
              child: EditableText(
                controller: _promptController,
                focusNode: _promptFocus,
                autofocus: true,
                style: smartInputStyle(context, smartTextStyle(
                    fontSize: 14, color: const Color(0xFF1D1D1F))),
                cursorColor: const Color(0xFF007AFF),
                backgroundCursorColor: const Color(0xFF8E8E93),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                _button('Cancel',
                    onTap: () => setState(() => _promptDone = null)),
                const SizedBox(width: 6),
                _button('OK', primary: true, onTap: () {
                  final void Function(String)? done = _promptDone;
                  final String value = _promptController.text;
                  setState(() => _promptDone = null);
                  done?.call(value);
                }),
              ],
            ),
          ])),
        if (_confirmDone != null)
          _overlayCard(_simpleCard([
            Text(_confirmText, style: _base),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                _button('Cancel',
                    onTap: () => setState(() => _confirmDone = null)),
                const SizedBox(width: 6),
                _button('OK', primary: true, onTap: () {
                  final VoidCallback? done = _confirmDone;
                  setState(() => _confirmDone = null);
                  done?.call();
                }),
              ],
            ),
          ])),
      ],
    );
    return Semantics(container: true, label: 'Reports', child: stacked);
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

/// The arrow of a browser's drop-down.
class _ReportArrowPainter extends CustomPainter {
  const _ReportArrowPainter();

  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
        Path()
          ..moveTo(1, 1)
          ..lineTo(5, 5)
          ..lineTo(9, 1),
        Paint()
          ..color = const Color(0xFF1D1D1F)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );

  @override
  bool shouldRepaint(_ReportArrowPainter old) => false;
}

/// The cross that removes a folder.
class _CrossPainter extends CustomPainter {
  const _CrossPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final Offset middle = size.center(const Offset(0, 0.25));
    final Paint paint = Paint()
      ..color = const Color(0xFF1D1D1F)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.7;
    canvas.drawLine(middle + const Offset(-3.4, -3.4),
        middle + const Offset(3.4, 3.4), paint);
    canvas.drawLine(middle + const Offset(3.4, -3.4),
        middle + const Offset(-3.4, 3.4), paint);
  }

  @override
  bool shouldRepaint(_CrossPainter old) => false;
}

/// Small labelled text field for report filters and the editor.
class _ReportTextField extends StatefulWidget {
  const _ReportTextField({
    required this.label,
    required this.value,
    required this.onChanged,
    this.placeholder,
  });

  final String label;
  final String value;
  final ValueChanged<String> onChanged;
  final String? placeholder;

  @override
  State<_ReportTextField> createState() => _ReportTextFieldState();
}

class _ReportTextFieldState extends State<_ReportTextField> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.value);
  final FocusNode _focusNode = FocusNode();

  @override
  void didUpdateWidget(_ReportTextField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != _controller.text && !_focusNode.hasFocus) {
      _controller.text = widget.value;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(widget.label,
            style:
                smartTextStyle(fontSize: 12, color: const Color(0xFF6E6E73))),
        const SizedBox(height: 2),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: const Color(0xFFFFFFFF),
            border: Border.all(color: const Color(0xFFD2D2D7)),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Stack(
            children: [
              if (_controller.text.isEmpty && widget.placeholder != null)
                Text(widget.placeholder!,
                    style: smartTextStyle(
                        fontSize: 13, color: const Color(0xFF8E8E93))),
              EditableText(
                controller: _controller,
                focusNode: _focusNode,
                style: smartInputStyle(context, smartTextStyle(
                    fontSize: 13, color: const Color(0xFF1D1D1F))),
                cursorColor: const Color(0xFF007AFF),
                backgroundCursorColor: const Color(0xFF8E8E93),
                onChanged: (String value) {
                  setState(() {});
                  widget.onChanged(value);
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}
