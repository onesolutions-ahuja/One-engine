// Hand-written reportApi host channel for SmartReportBuilder.
// Not generated.
//
// The web page injects `reportApi` into smart_report_builder
// (apps/web/src/core/pages/PageRuntime/pageReports.ts createReportApi,
// used by smart_report_builder/SmartComponent.jsx). This is that exact
// object in Dart: same method names, same argument and result shapes,
// with the JSON maps typed where the web types them. The host (shell
// part B / Agent 3 generated code) implements it against the app's
// report routes as the signed-in person and passes it on the binding:
//
//   SmartBinding(reportApi: hostReportApi, timeZone: companyTimeZone)
//
// Every rule and every number comes from the server; the widget never
// invents a result. With no reportApi the widget renders the web
// no-api state exactly (SampleReport, as builderPreview/no-api does
// on the web) and no editor/run/export/share action can fire.

/// One report definition / catalog object / result row, as JSON.
typedef SmartReportRow = Map<String, Object?>;

/// Options for run/preview/exportFile (web ReportRunOptions).
class SmartReportRunOptions {
  const SmartReportRunOptions({this.inputs, this.timeZone});

  /// Viewer inputs by name (DatePreset, From, To, filter inputs).
  final Map<String, Object?>? inputs;

  /// The business time zone (Company Settings), as the web sends.
  final String? timeZone;

  Map<String, Object?> toMap() => <String, Object?>{
        if (inputs != null) 'inputs': inputs,
        if (timeZone != null) 'timeZone': timeZone,
      };
}

/// One column of a report result (web ReportColumn).
class SmartReportColumn {
  const SmartReportColumn({
    required this.key,
    required this.label,
    required this.type,
    this.block = 0,
  });

  factory SmartReportColumn.fromMap(SmartReportRow map) => SmartReportColumn(
        key: '${map['key'] ?? ''}',
        label: '${map['label'] ?? ''}',
        type: '${map['type'] ?? ''}',
        block: map['block'] is num ? (map['block'] as num).toInt() : 0,
      );

  final String key;
  final String label;

  /// 'number', 'date', 'datetime', 'boolean' or text.
  final String type;
  final int block;
}

/// A run/preview answer (web ReportResult, answer.result).
class SmartReportResult {
  const SmartReportResult({
    required this.name,
    required this.label,
    required this.kind,
    required this.showAs,
    required this.columns,
    required this.rows,
    required this.totals,
    required this.total,
    required this.cut,
    this.showTotals,
    this.levels,
  });

  factory SmartReportResult.fromMap(SmartReportRow map) {
    List<SmartReportRow> rowsOf(Object? value) => value is List
        ? value
            .whereType<Map<dynamic, dynamic>>()
            .map((Map<dynamic, dynamic> row) => row.map(
                (dynamic key, dynamic cell) =>
                    MapEntry<String, Object?>('$key', cell)))
            .toList()
        : const <SmartReportRow>[];
    return SmartReportResult(
      name: '${map['name'] ?? ''}',
      label: '${map['label'] ?? ''}',
      kind: '${map['kind'] ?? ''}',
      showAs: '${map['showAs'] ?? ''}',
      columns: rowsOf(map['columns']).map(SmartReportColumn.fromMap).toList(),
      rows: rowsOf(map['rows']),
      totals: map['totals'] is Map
          ? (map['totals'] as Map).map((dynamic key, dynamic cell) =>
              MapEntry<String, Object?>('$key', cell))
          : const <String, Object?>{},
      total: map['total'] is num ? (map['total'] as num).toInt() : 0,
      cut: map['cut'] == true,
      showTotals: map['showTotals'] is bool ? map['showTotals'] as bool : null,
      levels: map['levels'] is num ? (map['levels'] as num).toInt() : null,
    );
  }

  final String name;
  final String label;

  /// 'summary' or 'table'.
  final String kind;

  /// 'table', 'bar', 'line', 'donut' or 'tiles'.
  final String showAs;
  final List<SmartReportColumn> columns;

  /// At most 500 rows on screen; [cut] says there are more.
  final List<SmartReportRow> rows;
  final SmartReportRow totals;
  final int total;
  final bool cut;

  /// False hides the totals row; null is the server default (shown).
  final bool? showTotals;

  /// Pivot row-group columns; subtotal rows carry _subtotal.
  final int? levels;
}

/// One report in the library list (web ReportListItem).
class SmartReportListItem {
  const SmartReportListItem({
    required this.name,
    required this.label,
    this.description = '',
    this.inputs = const <String>[],
    this.folder = '',
    this.visibility = 'app',
    this.ownerId = '',
    this.ownerName = '',
    this.isOwner = false,
    this.canEdit = false,
    this.updatedAt = '',
  });

  factory SmartReportListItem.fromMap(SmartReportRow map) =>
      SmartReportListItem(
        name: '${map['name'] ?? ''}',
        label: '${map['label'] ?? ''}',
        description: '${map['description'] ?? ''}',
        inputs: map['inputs'] is List
            ? (map['inputs'] as List).map((Object? item) => '$item').toList()
            : const <String>[],
        folder: '${map['folder'] ?? ''}',
        visibility: '${map['visibility'] ?? 'app'}',
        ownerId: '${map['ownerId'] ?? ''}',
        ownerName: '${map['ownerName'] ?? ''}',
        isOwner: map['isOwner'] == true,
        canEdit: map['canEdit'] == true,
        updatedAt: '${map['updatedAt'] ?? ''}',
      );

  SmartReportRow toMap() => <String, Object?>{
        'name': name,
        'label': label,
        'description': description,
        'inputs': inputs,
        'folder': folder,
        'visibility': visibility,
        'ownerId': ownerId,
        'ownerName': ownerName,
        'isOwner': isOwner,
        'canEdit': canEdit,
        'updatedAt': updatedAt,
      };

  final String name;
  final String label;
  final String description;
  final List<String> inputs;
  final String folder;

  /// 'app' (everyone who can open the app) or 'private'.
  final String visibility;
  final String ownerId;
  final String ownerName;
  final bool isOwner;
  final bool canEdit;
  final String updatedAt;
}

/// The list() answer: visible reports, folders, what this person may do.
class SmartReportList {
  const SmartReportList({
    this.reports = const <SmartReportListItem>[],
    this.folders = const <String>[],
    this.canManage = false,
    this.canCreate = false,
    this.canBuild = false,
  });

  final List<SmartReportListItem> reports;
  final List<String> folders;
  final bool canManage;
  final bool canCreate;
  final bool canBuild;
}

/// The get() answer: one report definition and whether it may be edited.
class SmartReportGetResult {
  const SmartReportGetResult({
    required this.report,
    this.inputs = const <String>[],
    this.canEdit = false,
  });

  final SmartReportRow report;
  final List<String> inputs;
  final bool canEdit;
}

/// One share (web ReportShare): type user|role|permission_set,
/// access read|edit.
class SmartReportShare {
  const SmartReportShare({
    required this.type,
    required this.principal,
    required this.access,
  });

  factory SmartReportShare.fromMap(SmartReportRow map) => SmartReportShare(
        type: '${map['type'] ?? 'role'}',
        principal: '${map['principal'] ?? ''}',
        access: '${map['access'] ?? 'read'}',
      );

  Map<String, Object?> toMap() => <String, Object?>{
        'type': type,
        'principal': principal,
        'access': access,
      };

  final String type;
  final String principal;
  final String access;
}

/// Who can see one report (web ReportSharing).
class SmartReportSharing {
  const SmartReportSharing({
    required this.visibility,
    this.ownerId = '',
    this.ownerName = '',
    this.shares = const <SmartReportShare>[],
  });

  final String visibility;
  final String ownerId;
  final String ownerName;
  final List<SmartReportShare> shares;
}

/// One principal choice for sharing (user id / role apiName /
/// permission-set apiName, with its display label).
class SmartReportPrincipalChoice {
  const SmartReportPrincipalChoice({required this.value, required this.label});

  final String value;
  final String label;
}

/// The principals() answer (web ReportPrincipals), already shaped as
/// choices: users {id,name}, roles/permissionSets {apiName,label}.
class SmartReportPrincipals {
  const SmartReportPrincipals({
    this.users = const <SmartReportPrincipalChoice>[],
    this.roles = const <SmartReportPrincipalChoice>[],
    this.permissionSets = const <SmartReportPrincipalChoice>[],
  });

  final List<SmartReportPrincipalChoice> users;
  final List<SmartReportPrincipalChoice> roles;
  final List<SmartReportPrincipalChoice> permissionSets;
}

/// The exportFile() answer. On the web the browser saves the file and
/// the call returns {fileName, rows, total, cut}; here the host saves
/// or shares the file itself (there is no browser download) and
/// returns the same shape.
class SmartReportExportResult {
  const SmartReportExportResult({
    required this.fileName,
    required this.rows,
    required this.total,
    required this.cut,
  });

  final String fileName;
  final int rows;
  final int total;
  final bool cut;
}

/// The reportApi object, exactly as the web page builds it
/// (pageReports.ts). Errors are thrown; the widget shows the error's
/// message like the web (error instanceof Error ? message : ...).
abstract class SmartReportApi {
  /// The app apiName these reports belong to (web api.app, shown in
  /// the editor as @Reports.<app>.<Name>).
  String get app;

  Future<SmartReportList> list();
  Future<SmartReportGetResult> get(String name);

  /// Save a definition; returns the saved report (answer.report).
  /// Editing sends expectedVersion inside [report], as the web does.
  Future<SmartReportRow> save(String name, SmartReportRow report);

  /// Delete a report; returns answer.deleted.
  Future<bool> remove(String name);

  Future<SmartReportResult> run(String name, SmartReportRunOptions options);
  Future<SmartReportResult> preview(
      SmartReportRow report, SmartReportRunOptions options);

  /// The objects (with fields) the builder may pick from.
  Future<List<SmartReportRow>> catalog();

  Future<List<String>> folders();

  /// Create a folder; returns the folder name (answer.folder).
  Future<String> createFolder(String name);

  /// Delete a folder; returns answer.deleted.
  Future<bool> deleteFolder(String name);

  /// Move a report to a folder ('' = no folder); returns the folder.
  Future<String> moveToFolder(String name, String folder);

  Future<SmartReportSharing> access(String name);
  Future<SmartReportSharing> setAccess(String name, SmartReportSharing sharing);
  Future<SmartReportSharing> setOwner(String name, String ownerId);
  Future<SmartReportPrincipals> principals();

  /// Every row as .xlsx or .csv. The host saves/shares the file.
  Future<SmartReportExportResult> exportFile(
      String name, SmartReportRunOptions options, String format);
}
