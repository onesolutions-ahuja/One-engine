// The report routes of an app's GO server, as SmartReportApi (the web's
// createReportApi, core/pages/PageRuntime/pageReports.ts). Not generated.
import 'smart_report_api.dart';

/// Asks the app's server: [path] is under the app.
typedef SmartReportCall = Future<Map<String, Object?>> Function(
    String method, String path, Map<String, Object?>? body);

/// Saves a finished file on this device.
typedef SmartReportSave = Future<void> Function(
    String fileName, String contentType, String base64);

class SmartServerReportApi implements SmartReportApi {
  SmartServerReportApi({
    required this.app,
    required this.call,
    required this.saveFile,
  });

  @override
  final String app;
  final SmartReportCall call;
  final SmartReportSave saveFile;

  static String _one(String name) => 'reports/${Uri.encodeComponent(name)}';

  static SmartReportRow _map(Object? value) => value is Map
      ? value.map((Object? key, Object? item) =>
          MapEntry<String, Object?>('$key', item))
      : <String, Object?>{};

  static List<SmartReportRow> _maps(Object? value) => value is List
      ? value.whereType<Map<Object?, Object?>>().map(_map).toList()
      : <SmartReportRow>[];

  static List<String> _texts(Object? value) => value is List
      ? value.map((Object? item) => '$item').toList()
      : <String>[];

  static SmartReportSharing _sharing(SmartReportRow answer) =>
      SmartReportSharing(
        visibility: '${answer['visibility'] ?? 'app'}',
        ownerId: '${answer['ownerId'] ?? ''}',
        ownerName: '${answer['ownerName'] ?? ''}',
        shares: _maps(answer['shares']).map(SmartReportShare.fromMap).toList(),
      );

  @override
  Future<SmartReportList> list() async {
    final SmartReportRow answer = await call('GET', 'reports', null);
    return SmartReportList(
      reports:
          _maps(answer['reports']).map(SmartReportListItem.fromMap).toList(),
      folders: _texts(answer['folders']),
      canManage: answer['canManage'] == true,
      canCreate: answer['canCreate'] == true,
      canBuild: answer['canBuild'] == true,
    );
  }

  @override
  Future<SmartReportGetResult> get(String name) async {
    final SmartReportRow answer = await call('GET', _one(name), null);
    return SmartReportGetResult(
      report: _map(answer['report']),
      inputs: _texts(answer['inputs']),
      canEdit: answer['canEdit'] == true,
    );
  }

  @override
  Future<SmartReportRow> save(String name, SmartReportRow report) async =>
      _map((await call('PUT', _one(name), report))['report']);

  @override
  Future<bool> remove(String name) async =>
      (await call('DELETE', _one(name), null))['deleted'] == true;

  @override
  Future<SmartReportResult> run(
          String name, SmartReportRunOptions options) async =>
      SmartReportResult.fromMap(_map((await call(
          'POST', '${_one(name)}/run', options.toMap()))['result']));

  @override
  Future<SmartReportResult> preview(
          SmartReportRow report, SmartReportRunOptions options) async =>
      SmartReportResult.fromMap(
          _map((await call('POST', 'report-preview', <String, Object?>{
        'report': report,
        'name': report['name'],
        ...options.toMap(),
      }))['result']));

  @override
  Future<List<SmartReportRow>> catalog() async =>
      _maps((await call('GET', 'report-catalog', null))['objects']);

  @override
  Future<List<String>> folders() async =>
      _texts((await call('GET', 'report-folders', null))['folders']);

  @override
  Future<String> createFolder(String name) async =>
      '${(await call('POST', 'report-folders', <String, Object?>{'name': name}))['folder'] ?? name}';

  @override
  Future<bool> deleteFolder(String name) async =>
      (await call('DELETE', 'report-folders/${Uri.encodeComponent(name)}',
          null))['deleted'] ==
      true;

  @override
  Future<String> moveToFolder(String name, String folder) async =>
      '${(await call('PUT', '${_one(name)}/folder', <String, Object?>{'folder': folder}))['folder'] ?? ''}';

  @override
  Future<SmartReportSharing> access(String name) async =>
      _sharing(await call('GET', '${_one(name)}/access', null));

  @override
  Future<SmartReportSharing> setAccess(
          String name, SmartReportSharing sharing) async =>
      _sharing(await call('PUT', '${_one(name)}/access', <String, Object?>{
        'visibility': sharing.visibility,
        'shares': <Map<String, Object?>>[
          for (final SmartReportShare share in sharing.shares) share.toMap(),
        ],
      }));

  @override
  Future<SmartReportSharing> setOwner(String name, String ownerId) async =>
      _sharing(await call('PUT', '${_one(name)}/owner',
          <String, Object?>{'ownerId': ownerId}));

  @override
  Future<SmartReportPrincipals> principals() async {
    final SmartReportRow answer = await call('GET', 'report-principals', null);
    List<SmartReportPrincipalChoice> choices(
            Object? value, String key, String label) =>
        <SmartReportPrincipalChoice>[
          for (final SmartReportRow item in _maps(value))
            SmartReportPrincipalChoice(
                value: '${item[key] ?? ''}', label: '${item[label] ?? ''}'),
        ];
    return SmartReportPrincipals(
      users: choices(answer['users'], 'id', 'name'),
      roles: choices(answer['roles'], 'apiName', 'label'),
      permissionSets: choices(answer['permissionSets'], 'apiName', 'label'),
    );
  }

  @override
  Future<SmartReportExportResult> exportFile(
      String name, SmartReportRunOptions options, String format) async {
    final SmartReportRow answer = await call('POST', '${_one(name)}/export',
        <String, Object?>{...options.toMap(), 'format': format});
    final String fileName = '${answer['fileName'] ?? '$name.$format'}';
    await saveFile(fileName, '${answer['contentType'] ?? ''}',
        '${answer['base64'] ?? ''}');
    int number(String key) =>
        answer[key] is num ? (answer[key]! as num).toInt() : 0;
    return SmartReportExportResult(
      fileName: fileName,
      rows: number('rows'),
      total: number('total'),
      cut: answer['cut'] == true,
    );
  }
}
