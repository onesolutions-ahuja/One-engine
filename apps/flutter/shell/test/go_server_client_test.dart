// Manifest asset paths: runtime asset:<uuid> record values resolve
// through the Go manifest route (id -> assets/<uuid>.<ext>), joining
// onto the asset route base. Unsafe/absent paths are dropped.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/go_server_client.dart';

class _FakeTransport implements ShellHttpTransport {
  _FakeTransport(this.body);
  final Object? body;
  String? method;
  Uri? url;
  Map<String, String> headers = const {};

  @override
  Future<ShellHttpResponse> send(String method, Uri url,
      {Map<String, String> headers = const {}, String? body}) async {
    this.method = method;
    this.url = url;
    this.headers = headers;
    return ShellHttpResponse(statusCode: 200, body: jsonEncode(this.body));
  }
}

void main() {
  test('fetchAssetPaths maps manifest ids to package paths', () async {
    final _FakeTransport transport = _FakeTransport({
      'app': 'TILL',
      'assets': [
        {
          'id': '123E4567-E89B-12D3-A456-426614174000',
          'path': 'assets/123e4567-e89b-12d3-a456-426614174000.jpg',
          'url':
              '/api/go/apps/TILL/assets/123e4567-e89b-12d3-a456-426614174000.jpg',
        },
        {'id': 'bad-path', 'path': '../secret.txt'},
        {'id': 'no-path'},
        'junk',
      ],
    });
    final GoServerClient client = GoServerClient(
        serverBaseUrl: Uri.parse('https://host.example'),
        transport: transport);
    final Map<String, String> paths =
        await client.fetchAssetPaths('TILL', 'app-access');
    expect(transport.method, 'GET');
    expect(transport.url.toString(),
        'https://host.example/api/go/apps/TILL/manifest');
    expect(transport.headers['Authorization'], 'Bearer app-access');
    expect(paths, {
      '123e4567-e89b-12d3-a456-426614174000':
          'assets/123e4567-e89b-12d3-a456-426614174000.jpg',
    });
    // Joined onto the asset base this is the Go asset route.
    expect(
        '${client.assetBaseUrl('TILL')}${paths.values.single}',
        'https://host.example/api/go/apps/TILL/assets/'
        '123e4567-e89b-12d3-a456-426614174000.jpg');
  });

  test('fetchAssetPaths with no assets is empty, not an error', () async {
    final GoServerClient client = GoServerClient(
        serverBaseUrl: Uri.parse('https://host.example'),
        transport: _FakeTransport({'app': 'TILL', 'assets': <dynamic>[]}));
    expect(await client.fetchAssetPaths('TILL', 'app-access'), isEmpty);
  });
}
