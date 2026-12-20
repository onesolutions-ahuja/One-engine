// smart_report_builder reportApi for the shell. Agent 2's Go HTTP API
// (engine/http.go) has no report routes yet, so every call fails with
// a clear unavailable error - the widget shows that message exactly
// like a web report error. Nothing is faked. When report endpoints
// land, implement SmartReportApi against them and delete this.
import 'package:smart_widgets/smart_widgets.dart';

class UnavailableReportApi implements SmartReportApi {
  UnavailableReportApi(this.app);

  @override
  final String app;

  Never _unavailable() => throw StateError(
      'Reports are not available in the app yet (no report routes on '
      'the Go server).');

  @override
  Future<SmartReportList> list() async => _unavailable();
  @override
  Future<SmartReportGetResult> get(String name) async => _unavailable();
  @override
  Future<SmartReportRow> save(String name, SmartReportRow report) async =>
      _unavailable();
  @override
  Future<bool> remove(String name) async => _unavailable();
  @override
  Future<SmartReportResult> run(
          String name, SmartReportRunOptions options) async =>
      _unavailable();
  @override
  Future<SmartReportResult> preview(
          SmartReportRow report, SmartReportRunOptions options) async =>
      _unavailable();
  @override
  Future<List<SmartReportRow>> catalog() async => _unavailable();
  @override
  Future<List<String>> folders() async => _unavailable();
  @override
  Future<String> createFolder(String name) async => _unavailable();
  @override
  Future<bool> deleteFolder(String name) async => _unavailable();
  @override
  Future<String> moveToFolder(String name, String folder) async =>
      _unavailable();
  @override
  Future<SmartReportSharing> access(String name) async => _unavailable();
  @override
  Future<SmartReportSharing> setAccess(
          String name, SmartReportSharing sharing) async =>
      _unavailable();
  @override
  Future<SmartReportSharing> setOwner(String name, String ownerId) async =>
      _unavailable();
  @override
  Future<SmartReportPrincipals> principals() async => _unavailable();
  @override
  Future<SmartReportExportResult> exportFile(
          String name, SmartReportRunOptions options, String format) async =>
      _unavailable();
}
