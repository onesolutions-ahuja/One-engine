// Integration: fake HTTP server speaking Agent 2's exact shapes
// (engine/http.go) + the platform login. Login -> app switcher ->
// open app -> layout + page data render -> tap posts the action with
// bindingKey/event/requestId -> Values update only that component.
// Offline: action queued through the flutter_offline API fake, then
// synced on reconnect. Custom domain: one app, no switcher.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_publish_shell/go_server_client.dart';
import 'package:flutter_offline/flutter_offline.dart';
import 'package:go_publish_shell/shell_app.dart';
import 'package:go_publish_shell/token_store.dart';

Map<String, dynamic> uiPackage([int version = 3]) => {
      'schemaVersion': 1,
      'kind': 'go-publish-ui-package',
      'version': version,
      'homePageApiName': 'home',
      'pages': [
        {
          'apiName': 'home',
          'variantKey': 'home',
          'layout': {'mode': 'template', 'template': 'one-region'},
          'components': [
            {
              'id': 'title',
              'stateName': 'Title',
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
              'id': 'other',
              'type': 'smart_label',
              'label': 'Other',
              'visible': true,
              'region': 'main',
              'properties': {'textSource': 'Other stays'},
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
    };

class FakeGoServer {
  HttpServer? _server;
  bool actionsOffline = false;
  int layoutVersion = 3;
  String? lastIfNoneMatch;
  final List<Map<String, dynamic>> actionRequests = [];
  final List<String> paths = [];

  Uri get base => Uri.parse('http://127.0.0.1:${_server!.port}');

  Future<void> start() async {
    _server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _server!.listen(_handle);
  }

  Future<void> stop() async => _server?.close(force: true);

  Future<void> _handle(HttpRequest request) async {
    final String path = request.uri.path;
    paths.add('${request.method} $path');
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

    bool bearer(String token) =>
        request.headers.value('authorization') == 'Bearer $token';

    switch (path) {
      case '/api/go/host':
        final String host = request.uri.queryParameters['host'] ?? '';
        if (host.startsWith('till.')) {
          json(200, {'kind': 'app', 'app': 'TILL', 'allowAllTenants': false});
        } else {
          json(200, {'kind': 'platform', 'app': '', 'allowAllTenants': false});
        }
      case '/api/auth/login':
        if (body['password'] != 'correct') {
          json(401, {'error': 'Invalid credentials'});
        } else if ('${body['email']}'.startsWith('mfa@')) {
          json(200, {
            'mfa_required': true,
            'challenge_token': 'challenge-1',
            'enrollment_required': false,
          });
        } else {
          json(200, {
            'access_token': 'platform-access'
          }, headers: {
            'set-cookie': 'md_refresh=platform-refresh; Path=/; HttpOnly'
          });
        }
      case '/api/auth/mfa/verify':
        if (body['challenge_token'] == 'challenge-1' &&
            body['code'] == '123456') {
          json(200, {
            'access_token': 'platform-access'
          }, headers: {
            'set-cookie': 'md_refresh=platform-refresh; Path=/; HttpOnly'
          });
        } else {
          json(401, {'error': 'Invalid code'});
        }
      case '/api/go/apps':
        if (!bearer('platform-access')) {
          json(401, {
            'error': {
              'code': 'session_invalid',
              'message': 'Session is not valid',
              'field': ''
            }
          });
        } else {
          json(200, {
            'apps': [
              {'AppAPI': 'TILL', 'Label': 'Quidtill (GO)'},
              {'AppAPI': 'STOCK', 'Label': 'Stock'},
            ]
          });
        }
      case '/api/go/auth/app/session':
        if (body['platformRefreshToken'] != 'platform-refresh') {
          json(401, {
            'error': {
              'code': 'session_invalid',
              'message': 'Session is not valid',
              'field': ''
            }
          });
        } else {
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
        }
      case '/api/go/apps/TILL/manifest':
        json(200, {
          'app': 'TILL',
          'assets': [
            {
              'id': '123e4567-e89b-12d3-a456-426614174000',
              'path': 'assets/123e4567-e89b-12d3-a456-426614174000.jpg',
              'url':
                  '/api/go/apps/TILL/assets/123e4567-e89b-12d3-a456-426614174000.jpg',
            }
          ],
        });
      case '/api/go/apps/TILL/layout':
        if (!bearer('app-access')) {
          json(401, {
            'error': {
              'code': 'session_expired',
              'message': 'Session has expired',
              'field': ''
            }
          });
        } else if (request.headers.value('if-none-match') ==
            '"v$layoutVersion"') {
          lastIfNoneMatch = request.headers.value('if-none-match');
          request.response.statusCode = 304;
          unawaited(request.response.close());
        } else {
          lastIfNoneMatch = request.headers.value('if-none-match');
          json(200, uiPackage(layoutVersion), headers: {
            'etag': '"v$layoutVersion"',
            'x-go-publish-version': '$layoutVersion'
          });
        }
      case '/api/go/apps/TILL/pages/home/data':
        json(200, {
          'page': 'home',
          'version': layoutVersion,
          'data': {
            'home/title/textSource': 'Hello from data',
            'home/grid/dataSource': {
              'Records': [
                {'Id': '1', 'Name': 'Tea'}
              ],
              'Total': 1,
              'NextCursor': ''
            },
          },
          'onDemand': <dynamic>[],
          'aggregateOnDemand': <dynamic>[],
        });
      case '/api/go/apps/TILL/actions':
        actionRequests.add(body);
        if (actionsOffline) {
          // Network failure: drop the connection with no answer.
          final Socket socket = await request.response.detachSocket();
          socket.destroy();
        } else {
          json(200, {
            'Effects': [
              {'Kind': 'set-value', 'Component': 'title', 'Value': 'Paid'}
            ],
            'Warnings': <dynamic>[],
            'Needs': null,
            'Wait': null,
          });
        }
      case '/api/go/auth/sign-out':
        json(200, {'ok': true});
      default:
        json(404, {
          'error': {
            'code': 'not_found',
            'message': 'Record not found',
            'field': ''
          }
        });
    }
  }
}

/// Fake implementing the flutter_offline public API exactly: page
/// data fetched+cached through the injected transport, actions
/// queued in order and replayed through the actions endpoint.
class FakeOfflineStore implements OfflineStore {
  FakeOfflineStore(this.transport, this.appApiName);

  final OfflineTransport transport;
  final String appApiName;
  final Map<String, CachedData> _cache = {};
  final List<QueuedAction> _queue = [];
  int _counter = 0;

  @override
  Future<CachedData> fetchAndCachePageData(String page,
      {Map<String, Object?> values = const {}}) async {
    final Map<String, Object?> body = await transport.postJson(
        '/api/go/apps/$appApiName/pages/$page/data', {'values': values});
    final CachedData cached = CachedData(
        key: 'page:$page',
        body: body,
        fetchedAt: DateTime.now(),
        version: (body['version'] as num?)?.toInt());
    _cache[cached.key] = cached;
    return cached;
  }

  @override
  Future<CachedData?> readCachedPageData(String page) async =>
      _cache['page:$page'];

  @override
  Future<CachedData> fetchAndCacheLayout() async {
    try {
      final Map<String, Object?> body =
          await transport.getJson('/api/go/apps/$appApiName/layout');
      final CachedData cached = CachedData(
          key: 'layout',
          body: body,
          fetchedAt: DateTime.now(),
          version: (body['version'] as num?)?.toInt());
      _cache[cached.key] = cached;
      return cached;
    } on OfflineTransportException catch (error) {
      if (error.statusCode == 304 && _cache['layout'] != null) {
        return _cache['layout']!;
      }
      rethrow;
    }
  }

  @override
  Future<CachedData?> readCachedLayout() async => _cache['layout'];

  @override
  Future<CachedData> fetchAndCacheQuery(String queryId,
      {Map<String, Object?> values = const {}}) async {
    final Map<String, Object?> body = await transport.postJson(
        '/api/go/apps/$appApiName/data/query',
        {'queryId': queryId, 'values': values});
    final CachedData cached = CachedData(
        key: 'query:$queryId', body: body, fetchedAt: DateTime.now());
    _cache[cached.key] = cached;
    return cached;
  }

  @override
  Future<CachedData?> readCachedQuery(String queryId) async =>
      _cache['query:$queryId'];

  @override
  Future<QueuedAction> enqueueAction({
    required String bindingKey,
    String event = 'click',
    Map<String, Object?> values = const {},
    Map<String, Object?> answers = const {},
  }) async {
    final QueuedAction action = QueuedAction(
        id: 'queued-${++_counter}',
        bindingKey: bindingKey,
        event: event,
        values: values,
        answers: answers,
        queuedAt: DateTime.now());
    _queue.add(action);
    return action;
  }

  @override
  Future<List<QueuedAction>> queuedActions() async => List.of(_queue);

  @override
  Future<List<FailedAction>> failedActions() async => const [];

  @override
  Future<void> dismissFailedAction(String id) async {}

  @override
  Future<SyncReport> syncNow() async {
    int replayed = 0;
    while (_queue.isNotEmpty) {
      final QueuedAction action = _queue.first;
      try {
        await transport.postJson('/api/go/apps/$appApiName/actions', {
          'bindingKey': action.bindingKey,
          'event': action.event,
          'values': action.values,
          'answers': action.answers,
          'requestId': action.id,
        });
      } on OfflineTransportException catch (error) {
        return SyncReport(
            replayed: replayed,
            failed: const [],
            remaining: _queue.length,
            stoppedBy: error.message);
      }
      _queue.removeAt(0);
      replayed++;
    }
    return SyncReport(replayed: replayed, failed: const [], remaining: 0);
  }

  @override
  SyncStatus get status => SyncStatus(
      state: SyncState.idle, queuedCount: _queue.length, failedCount: 0);

  @override
  Stream<SyncStatus> get statusChanges => const Stream.empty();

  @override
  Future<bool> noteServerState(
          {int? appVersion, String? permissionsFingerprint}) async =>
      false;

  @override
  Future<void> clearAll() async {
    _cache.clear();
    _queue.clear();
  }

  @override
  Future<void> close() async {}
}

/// Default HttpOverrides creates the real client; flutter_test's
/// mock is the subclass that answers 400.
class _RealHttpOverrides extends HttpOverrides {}

Future<void> settleReal(WidgetTester tester) async {
  // Real socket IO completes outside the fake-async zone; alternate
  // real waits with pumps so each chained future can run.
  for (int cycle = 0; cycle < 12; cycle++) {
    await tester
        .runAsync(() => Future<void>.delayed(const Duration(milliseconds: 60)));
    await tester.pump();
  }
}

Future<void> loginAndOpenTill(WidgetTester tester) async {
  await settleReal(tester);
  expect(find.text('Welcome back'), findsOneWidget);
  await tester.enterText(
      find.widgetWithText(TextField, 'you@company.com'), 'cashier@example.com');
  await tester.enterText(find.widgetWithText(TextField, 'Password'), 'correct');
  await tester.tap(find.text('Sign in'));
  await settleReal(tester);
  expect(find.text('Choose an app'), findsOneWidget);
  await tester.tap(find.text('Quidtill (GO)'));
  await settleReal(tester);
  await settleReal(tester);
}

void main() {
  late FakeGoServer server;
  late HttpClient realHttpClient;

  setUp(() async {
    server = FakeGoServer();
    await server.start();
    // flutter_test mocks HttpClient construction with 400s; build one
    // real client outside the mock and inject it as the transport.
    realHttpClient = HttpOverrides.runWithHttpOverrides(
        () => HttpClient(), _RealHttpOverrides());
  });
  tearDown(() => server.stop());

  Future<void> finish(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    realHttpClient.close(force: true);
    await tester.pump(const Duration(seconds: 5));
  }

  Widget shell({String? customDomain, bool offline = false}) => MaterialApp(
        home: GoPublishShell(
          client: GoServerClient(
              serverBaseUrl: server.base,
              transport: IoShellHttpTransport(client: realHttpClient)),
          config: ShellConfig(
              serverBaseUrl: server.base, customDomain: customDomain),
          tokenStore: InMemoryTokenStore(),
          offlineStoreFactory: offline
              ? (String app, OfflineTransport transport) async =>
                  FakeOfflineStore(transport, app)
              : null,
        ),
      );

  testWidgets('login, switcher, layout+data, tap action updates title only',
      (WidgetTester tester) async {
    await tester.pumpWidget(shell());
    await loginAndOpenTill(tester);
    expect(find.text('Hello from data'), findsOneWidget);
    expect(find.text('Other stays'), findsOneWidget);
    expect(find.text('Pay'), findsOneWidget);

    await tester.tap(find.text('Pay'));
    await settleReal(tester);

    expect(server.actionRequests, hasLength(1));
    final Map<String, dynamic> action = server.actionRequests.single;
    expect(action['bindingKey'], 'home/pay/actionFlows');
    expect(action['event'], 'click');
    expect(action['requestId'], isNotEmpty);
    // The page's values travel in the words formulas use.
    expect((action['values'] as Map)['ThisPage'], isA<Map<String, dynamic>>());
    // Resolved value landed in the title component only.
    expect(find.text('Paid'), findsOneWidget);
    expect(find.text('Other stays'), findsOneWidget);
    expect(server.paths, contains('GET /api/go/apps/TILL/layout'));
    expect(server.paths, contains('GET /api/go/apps/TILL/manifest'));
    expect(server.paths, contains('POST /api/go/apps/TILL/pages/home/data'));
    await finish(tester);
  });

  testWidgets('login error shows server message and stays on login',
      (WidgetTester tester) async {
    await tester.pumpWidget(shell());
    await settleReal(tester);
    await tester.enterText(find.widgetWithText(TextField, 'you@company.com'),
        'cashier@example.com');
    await tester.enterText(find.widgetWithText(TextField, 'Password'), 'wrong');
    await tester.tap(find.text('Sign in'));
    await settleReal(tester);
    expect(find.text('Invalid credentials'), findsOneWidget);
    expect(find.text('Welcome back'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('MFA challenge then code signs in', (WidgetTester tester) async {
    await tester.pumpWidget(shell());
    await settleReal(tester);
    await tester.enterText(
        find.widgetWithText(TextField, 'you@company.com'), 'mfa@example.com');
    await tester.enterText(
        find.widgetWithText(TextField, 'Password'), 'correct');
    await tester.tap(find.text('Sign in'));
    await settleReal(tester);
    expect(find.text('Verify your login'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, '123456'), '123456');
    await tester.tap(find.text('Verify'));
    await settleReal(tester);
    expect(find.text('Choose an app'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('custom domain: straight into its one app, no switcher',
      (WidgetTester tester) async {
    await tester.pumpWidget(shell(customDomain: 'till.example.com'));
    await settleReal(tester);
    await tester.enterText(find.widgetWithText(TextField, 'you@company.com'),
        'cashier@example.com');
    await tester.enterText(
        find.widgetWithText(TextField, 'Password'), 'correct');
    await tester.tap(find.text('Sign in'));
    await settleReal(tester);
    await settleReal(tester);
    expect(find.text('Choose an app'), findsNothing);
    expect(find.text('Hello from data'), findsOneWidget);
    expect(find.byTooltip('Switch app (now TILL)'), findsNothing);
    await finish(tester);
  });

  testWidgets('offline action queues, then syncs on reconnect',
      (WidgetTester tester) async {
    await tester.pumpWidget(shell(offline: true));
    await loginAndOpenTill(tester);
    expect(find.text('Hello from data'), findsOneWidget);

    server.actionsOffline = true;
    await tester.tap(find.text('Pay'));
    await settleReal(tester);
    expect(find.textContaining('waiting'), findsOneWidget);
    expect(find.text('Paid'), findsNothing);

    server.actionsOffline = false;
    await tester.tap(find.textContaining('waiting'));
    await settleReal(tester);
    await settleReal(tester);
    // Replayed through the actions endpoint with the stable queued id.
    expect(server.actionRequests.last['bindingKey'], 'home/pay/actionFlows');
    expect(server.actionRequests.last['requestId'], 'queued-1');
    expect(find.textContaining('waiting'), findsNothing);
    await finish(tester);
  });

  testWidgets('resume checks layout ETag, swaps on new version',
      (WidgetTester tester) async {
    await tester.pumpWidget(shell(offline: true));
    await loginAndOpenTill(tester);
    expect(find.text('Hello from data'), findsOneWidget);
    // Resume with same version: If-None-Match sent, 304 keeps layout.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settleReal(tester);
    expect(server.lastIfNoneMatch, '"v3"');
    expect(find.text('Hello from data'), findsOneWidget);
    // Publish v4, resume: 200 swaps layout atomically.
    server.layoutVersion = 4;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settleReal(tester);
    await settleReal(tester);
    expect(find.textContaining('App updated to version 4'), findsOneWidget);
    await finish(tester);
  });

  test('client parses Go error shape and app summary PascalCase', () async {
    final GoServerClient client = GoServerClient(
        serverBaseUrl: server.base,
        transport: IoShellHttpTransport(client: realHttpClient));
    await expectLater(
      client.listApps('bad-token'),
      throwsA(isA<ShellServerException>()
          .having((ShellServerException e) => e.code, 'code', 'session_invalid')
          .having((ShellServerException e) => e.message, 'message',
              'Session is not valid')),
    );
    final List<AppSummaryResult> apps =
        await client.listApps('platform-access');
    expect(apps.first.appApiName, 'TILL');
    expect(apps.first.label, 'Quidtill (GO)');
  });
}
