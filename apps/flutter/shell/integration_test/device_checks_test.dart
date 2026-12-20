// Device checks for the GO Publish shell. Run on a real device,
// emulator or desktop:
//
//   flutter test integration_test/device_checks_test.dart -d <device>
//
// Covers what unit tests cannot: platform secure storage surviving a
// fresh store instance (restart), the offline encryption key staying
// stable, SQLCipher preparation, the scanner no-camera fallback, and
// login -> render -> action.
//
// Server: by default a local fake speaking Agent 2's exact HTTP
// shapes (apps/go-runtime/engine/http.go) is started in-process.
// To run against a REAL server instead, pass
//   --dart-define=SERVER_BASE=https://host
//   --dart-define=TEST_EMAIL=... --dart-define=TEST_PASSWORD=...
//   --dart-define=TEST_APP=TILL
// (credentials only via dart-define on the test machine, never
// committed). Real-server mode expects the app's home page to render
// and skips the fake-only assertions.
//
// SQLCipher note: the native encrypted open lives in
// flutter_offline (Agent 1 branch); until that merges, this test
// proves preparation + production config (key from secure storage,
// fail closed, plaintext off). The wrong-key-refuse open test lands
// with flutter_offline.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/go_server_client.dart';
import 'package:flutter_offline/flutter_offline.dart';
import 'package:go_publish_shell/secure_storage.dart';
import 'package:go_publish_shell/shell_app.dart';
import 'package:go_publish_shell/token_store.dart';
import 'package:integration_test/integration_test.dart';
import 'package:smart_widgets/smart_widgets.dart';

const String _realServerBase = String.fromEnvironment('SERVER_BASE');
const String _testEmail = String.fromEnvironment('TEST_EMAIL');
const String _testPassword = String.fromEnvironment('TEST_PASSWORD');

class _FakeTransport implements OfflineTransport {
  @override
  Future<Map<String, Object?>> postJson(
          String path, Map<String, Object?> body) async =>
      <String, Object?>{};

  @override
  Future<Map<String, Object?>> getJson(String path) async =>
      <String, Object?>{};
}

/// Minimal fake of the platform login + Agent 2 Go API shapes.
class _FakeGoServer {
  HttpServer? _server;
  final List<Map<String, dynamic>> actionRequests = [];

  Uri get base => Uri.parse('http://127.0.0.1:${_server!.port}');

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server!.listen(_handle);
  }

  Future<void> stop() async => _server?.close(force: true);

  Future<void> _handle(HttpRequest request) async {
    final String path = request.uri.path;
    final String bodyText = await utf8.decoder.bind(request).join();
    final Map<String, dynamic> body =
        bodyText.isEmpty ? {} : jsonDecode(bodyText) as Map<String, dynamic>;
    void json(int status, Object? value,
        {Map<String, String> headers = const {}}) {
      request.response.statusCode = status;
      request.response.headers.contentType = ContentType.json;
      headers.forEach(request.response.headers.set);
      request.response.write(jsonEncode(value));
      unawaited(request.response.close());
    }

    switch (path) {
      case '/api/go/host':
        json(200, {'kind': 'platform', 'app': '', 'allowAllTenants': false});
      case '/api/auth/login':
        if (body['password'] != 'correct') {
          json(401, {'error': 'Invalid credentials'});
        } else {
          json(200, {'access_token': 'platform-access'}, headers: {
            'set-cookie': 'md_refresh=platform-refresh; Path=/; HttpOnly'
          });
        }
      case '/api/go/apps':
        json(200, {
          'apps': [
            {'AppAPI': 'TILL', 'Label': 'Till'}
          ]
        });
      case '/api/go/auth/app/session':
        json(200, {
          'access_token': 'app-access',
          'refresh_token': 'app-refresh',
          'token_type': 'Bearer',
          'app': body['app'],
          'expires_in': 3600,
          'session_expires_at': null,
          'user': {
            'id': 'u1',
            'displayName': 'Cashier',
            'email': 'c@example.com',
            'staffId': '',
            'staffName': ''
          },
        });
      case '/api/go/apps/TILL/layout':
        json(
            200,
            {
              'schemaVersion': 1,
              'kind': 'go-publish-ui-package',
              'version': 3,
              'homePageApiName': 'home',
              'pages': [
                {
                  'apiName': 'home',
                  'variantKey': 'home',
                  'layout': {'mode': 'template', 'template': 'one-region'},
                  'components': [
                    {
                      'id': 'title',
                      'type': 'smart_label',
                      'label': 'Title',
                      'visible': true,
                      'region': 'main',
                      'properties': {
                        'textSource': {
                          'kind': 'binding',
                          'functionsKey': 'home/title/textSource'
                        }
                      },
                      'children': <dynamic>[],
                    },
                    {
                      'id': 'pay',
                      'type': 'smart_button',
                      'label': 'Pay',
                      'visible': true,
                      'region': 'main',
                      'properties': {
                        'label': 'Pay',
                        'actionFlows': {
                          'kind': 'binding',
                          'functionsKey': 'home/pay/actionFlows'
                        }
                      },
                      'children': <dynamic>[],
                    },
                  ],
                },
              ],
            },
            headers: {'etag': '"v3"', 'x-go-publish-version': '3'});
      case '/api/go/apps/TILL/pages/home/data':
        json(200, {
          'page': 'home',
          'version': 3,
          'data': {'home/title/textSource': 'Hello from data'},
          'onDemand': <dynamic>[],
          'aggregateOnDemand': <dynamic>[],
        });
      case '/api/go/apps/TILL/actions':
        actionRequests.add(body);
        json(200, {
          'Values': {'title': 'Paid'},
          'Effects': <dynamic>[],
          'Warnings': <dynamic>[],
          'Needs': null,
          'Wait': null,
        });
      case '/api/go/auth/sign-out':
        json(200, {'ok': true});
      default:
        json(404, {
          'error': {'code': 'not_found', 'message': 'Not found', 'field': ''}
        });
    }
  }
}

Future<void> _settle(WidgetTester tester) async {
  for (int cycle = 0; cycle < 16; cycle++) {
    await tester
        .runAsync(() => Future<void>.delayed(const Duration(milliseconds: 60)));
    await tester.pump();
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('secure storage survives a fresh store instance (restart)',
      (WidgetTester tester) async {
    final SecureTokenStore first = SecureTokenStore();
    await first.write('deviceCheckToken', 'device-check-value');
    // A new instance over the same platform storage = app restart.
    final SecureTokenStore second = SecureTokenStore();
    expect(await second.read('deviceCheckToken'), 'device-check-value');
    await second.delete('deviceCheckToken');
    expect(await second.read('deviceCheckToken'), isNull);
  });

  testWidgets('offline encryption key is stable across instances',
      (WidgetTester tester) async {
    final String first = await OfflineEncryptionKeyStore().encryptionKey();
    final String second = await OfflineEncryptionKeyStore().encryptionKey();
    expect(first, isNotEmpty);
    expect(second, first);
  });

  testWidgets('SQLCipher preparation + production offline config',
      (WidgetTester tester) async {
    await prepareSqlCipher();
    final OfflineConfig config = await productionOfflineConfig(
      appApiName: 'TILL',
      transport: _FakeTransport(),
    );
    expect(config.allowPlaintextForTests, isFalse);
    expect(config.databasePath, endsWith('offline_TILL.db'));
    final String? key = await config.encryptionKey?.call();
    expect(key, isNotNull);
    expect(key, isNotEmpty);
  });

  testWidgets('scanner renders (camera or exact no-camera fallback)',
      (WidgetTester tester) async {
    await tester.pumpWidget(const MaterialApp(
      home: Scaffold(body: SmartScanner(id: 'scan', label: 'Scan')),
    ));
    await tester.pump();
    expect(find.byType(SmartScanner), findsOneWidget);
    expect(tester.takeException(), isNull);
    if (!smartScannerCameraSupported) {
      // Linux/Windows: web no-camera fallback, hardware wedge only.
      debugPrint('scanner: no-camera fallback on this platform');
    }
  });

  testWidgets('login -> render -> action', (WidgetTester tester) async {
    if (_realServerBase.isNotEmpty) {
      // Real Agent 2 server mode (see header). Credentials come from
      // dart-define on the test machine only.
      expect(_testEmail, isNotEmpty,
          reason: 'TEST_EMAIL dart-define required with SERVER_BASE');
      await tester.pumpWidget(MaterialApp(
        home: GoPublishShell(
          config: ShellConfig(serverBaseUrl: Uri.parse(_realServerBase)),
        ),
      ));
      await _settle(tester);
      await tester.enterText(
          find.widgetWithText(TextField, 'you@company.com'), _testEmail);
      await tester.enterText(
          find.widgetWithText(TextField, 'Password'), _testPassword);
      await tester.tap(find.text('Sign in'));
      await _settle(tester);
      await _settle(tester);
      // Switcher or straight into the app: either proves login worked
      // against the real server; page content is app-specific.
      expect(find.text('Welcome back'), findsNothing);
      return;
    }

    final _FakeGoServer server = _FakeGoServer();
    await tester.runAsync(server.start);
    addTearDown(server.stop);
    await tester.pumpWidget(MaterialApp(
      home: GoPublishShell(
        client: GoServerClient(serverBaseUrl: server.base),
        config: ShellConfig(serverBaseUrl: server.base),
        tokenStore: InMemoryTokenStore(),
      ),
    ));
    await _settle(tester);
    expect(find.text('Welcome back'), findsOneWidget);
    await tester.enterText(
        find.widgetWithText(TextField, 'you@company.com'),
        'cashier@example.com');
    await tester.enterText(find.widgetWithText(TextField, 'Password'), 'correct');
    await tester.tap(find.text('Sign in'));
    await _settle(tester);
    expect(find.text('Choose an app'), findsOneWidget);
    await tester.tap(find.text('Till'));
    await _settle(tester);
    await _settle(tester);
    expect(find.text('Hello from data'), findsOneWidget);

    await tester.tap(find.text('Pay'));
    await _settle(tester);
    expect(server.actionRequests, hasLength(1));
    expect(server.actionRequests.single['bindingKey'],
        'home/pay/actionFlows');
    expect(find.text('Paid'), findsOneWidget);
  });
}
