// Client for the Agent 2 Go runtime HTTP API
// (apps/go-runtime/engine/http.go on go-publish/runtime) plus the one
// platform login call that API does not provide: the main platform
// server's POST /api/auth/login (apps/server server.ts, web
// loginView.tsx), whose md_refresh cookie is the platform refresh
// token the Go app-session endpoint exchanges. No endpoint here is
// invented; gaps are reported, not filled.
//
// Exact shapes (http.go):
// - GET  /api/go/host?host=            -> {kind, app, allowAllTenants}
// - POST /api/go/auth/app/session      {app, platformRefreshToken}
// - POST /api/go/auth/app/refresh      {app, refreshToken}
// - POST /api/go/auth/refresh          {refreshToken} (platform)
// - POST /api/go/auth/sign-out         Bearer -> {ok:true}
// - GET  /api/go/apps                  Bearer -> {apps:[{AppAPI,Label}]}
// - GET  /api/go/apps/{app}/layout     Bearer -> raw ui.json (+ETag)
// - GET  /api/go/apps/{app}/translations Bearer
// - POST /api/go/apps/{app}/pages/{page}/data {values}
//     -> {page, version, data:{bindingKey: QueryResult|number},
//         onDemand, aggregateOnDemand}
//     QueryResult has no JSON tags in Go: {Records, Total, NextCursor}.
// - POST /api/go/apps/{app}/data/query {queryId, values} -> QueryResult
//     or {value} for an aggregate.
// - POST /api/go/apps/{app}/actions
//     {bindingKey, event, values, answers, requestId}
//     -> ActionResult {Values, Effects, Warnings, Needs, Wait}
//     (PascalCase, no Go JSON tags; a SIGNIN wraps it as
//     {result, access_token?, refresh_token?, staff?}).
// - GET  /api/go/apps/{app}/manifest Bearer -> {assets:[{id,path,url,...}]}
// - GET  /api/go/apps/{app}/assets/{path...} Bearer -> file bytes.
// - POST /api/go/apps/{app}/sync       -> unavailable error (replay
//     queued actions through the actions endpoint instead).
// Errors: {error:{code,message,field}}; codes not_found,
// permission_denied, session_invalid, session_expired, validation,
// conflict, unavailable. The platform login instead answers
// {error:"message"} and sets the md_refresh cookie.
import 'dart:convert';
import 'dart:io';

import 'package:smart_widgets/smart_widgets.dart' show SmartPageSession;

/// One HTTP response, transport-neutral so tests can inject a fake or
/// a real local HttpServer.
class ShellHttpResponse {
  const ShellHttpResponse({
    required this.statusCode,
    required this.body,
    this.headers = const {},
  });

  final int statusCode;
  final String body;

  /// Lowercase header names; set-cookie keeps every value.
  final Map<String, List<String>> headers;

  String? header(String name) => headers[name.toLowerCase()]?.firstOrNull;
}

extension _FirstOrNull<T> on List<T> {
  T? get firstOrNull => isEmpty ? null : first;
}

/// Injectable HTTP transport. Default is dart:io (no http package).
abstract interface class ShellHttpTransport {
  Future<ShellHttpResponse> send(
    String method,
    Uri url, {
    Map<String, String> headers = const {},
    String? body,
  });
}

class IoShellHttpTransport implements ShellHttpTransport {
  IoShellHttpTransport({HttpClient? client}) : _client = client ?? HttpClient();

  final HttpClient _client;

  @override
  Future<ShellHttpResponse> send(
    String method,
    Uri url, {
    Map<String, String> headers = const {},
    String? body,
  }) async {
    final HttpClientRequest request = await _client.openUrl(method, url);
    headers.forEach(request.headers.set);
    if (body != null) {
      request.headers.contentType = ContentType.json;
      request.write(body);
    }
    final HttpClientResponse response = await request.close();
    final String text = await response.transform(utf8.decoder).join();
    final Map<String, List<String>> responseHeaders = {};
    response.headers.forEach((String name, List<String> values) {
      responseHeaders[name.toLowerCase()] = values;
    });
    return ShellHttpResponse(
        statusCode: response.statusCode, body: text, headers: responseHeaders);
  }
}

/// A server or network failure, with the server's own code/message
/// when it sent one. Never a fabricated result.
class ShellServerException implements Exception {
  ShellServerException(this.message, {this.statusCode, this.code, this.field});

  final String message;
  final int? statusCode;

  /// Go error code (session_expired, permission_denied, ...), or
  /// 'network' when the server could not be reached at all.
  final String? code;
  final String? field;

  bool get isNetwork => code == 'network';
  bool get isSession =>
      code == 'session_invalid' ||
      code == 'session_expired' ||
      statusCode == 401;

  @override
  String toString() => message;
}

class ShellTokens {
  const ShellTokens({
    required this.accessToken,
    required this.refreshToken,
    this.app = '',
    this.expiresInSeconds,
    this.user = const {},
  });

  final String accessToken;
  final String refreshToken;
  final String app;
  final int? expiresInSeconds;
  final Map<String, dynamic> user;

  factory ShellTokens.fromJson(Map<String, dynamic> json) => ShellTokens(
        accessToken: json['access_token'] as String? ?? '',
        refreshToken: json['refresh_token'] as String? ?? '',
        app: json['app'] as String? ?? '',
        expiresInSeconds: (json['expires_in'] as num?)?.toInt(),
        user: json['user'] as Map<String, dynamic>? ?? const {},
      );
}

/// Platform login result: access token in the body, platform refresh
/// token in the md_refresh cookie (main server truth).
class PlatformLoginResult {
  const PlatformLoginResult({
    this.accessToken,
    this.platformRefreshToken,
    this.mfaChallengeToken,
    this.mfaEnrollmentRequired = false,
    this.mfaSetupSecret,
  });

  final String? accessToken;
  final String? platformRefreshToken;

  /// Set instead of tokens when MFA is required.
  final String? mfaChallengeToken;
  final bool mfaEnrollmentRequired;
  final String? mfaSetupSecret;

  bool get needsMfa => mfaChallengeToken != null;
}

class HostBindingResult {
  const HostBindingResult(
      {required this.kind, this.app = '', this.allowAllTenants = false});

  /// platform (app switcher) | tenant | app (custom domain, one app).
  final String kind;
  final String app;
  final bool allowAllTenants;

  bool get isCustomDomainApp => kind == 'app' && app.isNotEmpty;
}

class AppSummaryResult {
  const AppSummaryResult({required this.appApiName, required this.label});

  final String appApiName;
  final String label;
}

class GoServerClient {
  GoServerClient({
    required this.serverBaseUrl,
    Uri? platformBaseUrl,
    ShellHttpTransport? transport,
  })  : platformBaseUrl = platformBaseUrl ?? serverBaseUrl,
        transport = transport ?? IoShellHttpTransport();

  /// Go runtime base, e.g. https://tenant.example (routes /api/go/...).
  final Uri serverBaseUrl;

  /// Main platform server base for /api/auth/login. Same host by
  /// default; set separately when the Go runtime runs elsewhere.
  final Uri platformBaseUrl;
  final ShellHttpTransport transport;

  Uri _go(String path, [Map<String, String>? query]) => serverBaseUrl.replace(
      path: '${serverBaseUrl.path}$path', queryParameters: query);

  Uri _platform(String path) =>
      platformBaseUrl.replace(path: '${platformBaseUrl.path}$path');

  Future<ShellHttpResponse> _send(
    String method,
    Uri url, {
    String? accessToken,
    Map<String, Object?>? jsonBody,
    Map<String, String> headers = const {},
  }) async {
    try {
      return await transport.send(method, url,
          headers: {
            if (accessToken != null && accessToken.isNotEmpty)
              'Authorization': 'Bearer $accessToken',
            ...headers,
          },
          body: jsonBody == null ? null : jsonEncode(jsonBody));
    } on SocketException catch (error) {
      throw ShellServerException('Cannot connect to the server. $error',
          code: 'network');
    } on HttpException catch (error) {
      throw ShellServerException('Cannot connect to the server. $error',
          code: 'network');
    }
  }

  /// Decode one response or throw ShellServerException with the
  /// server's code/message. Also used by the offline transport.
  Map<String, dynamic> decodeJsonObject(ShellHttpResponse response) {
    Object? decoded;
    try {
      decoded = response.body.isEmpty ? null : jsonDecode(response.body);
    } on FormatException {
      decoded = null;
    }
    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (decoded is Map<String, dynamic>) return decoded;
      throw ShellServerException('The server sent an unreadable answer',
          statusCode: response.statusCode, code: 'unavailable');
    }
    // Go shape {error:{code,message,field}}; platform {error:"msg"}.
    if (decoded is Map<String, dynamic>) {
      final Object? error = decoded['error'];
      if (error is Map<String, dynamic>) {
        throw ShellServerException(
          error['message'] as String? ?? 'The request failed',
          statusCode: response.statusCode,
          code: error['code'] as String?,
          field: error['field'] as String?,
        );
      }
      if (error is String && error.isNotEmpty) {
        throw ShellServerException(error,
            statusCode: response.statusCode,
            code:
                response.statusCode == 401 ? 'session_invalid' : 'validation');
      }
    }
    throw ShellServerException('The request failed (${response.statusCode})',
        statusCode: response.statusCode);
  }

  /// Platform login (main server): email + password, one parent login
  /// for every app. MFA answers a challenge instead of tokens.
  Future<PlatformLoginResult> platformLogin({
    required String email,
    required String password,
  }) async {
    final ShellHttpResponse response = await _send(
        'POST', _platform('/api/auth/login'),
        jsonBody: {'email': email, 'password': password});
    return _loginResult(response);
  }

  Future<PlatformLoginResult> platformMfaVerify({
    required String challengeToken,
    required String code,
  }) async {
    final ShellHttpResponse response = await _send(
        'POST', _platform('/api/auth/mfa/verify'),
        jsonBody: {'challenge_token': challengeToken, 'code': code});
    return _loginResult(response);
  }

  PlatformLoginResult _loginResult(ShellHttpResponse response) {
    final Map<String, dynamic> json = decodeJsonObject(response);
    if (json['mfa_required'] == true) {
      return PlatformLoginResult(
        mfaChallengeToken: json['challenge_token'] as String?,
        mfaEnrollmentRequired: json['enrollment_required'] == true,
        mfaSetupSecret: json['setup_secret'] as String?,
      );
    }
    String? refreshToken;
    for (final String cookie
        in response.headers['set-cookie'] ?? const <String>[]) {
      final RegExpMatch? match =
          RegExp(r'(?:^|;\s*)md_refresh=([^;]*)').firstMatch(cookie);
      if (match != null) refreshToken = Uri.decodeComponent(match.group(1)!);
    }
    final String? accessToken = json['access_token'] as String?;
    if (accessToken == null || refreshToken == null || refreshToken.isEmpty) {
      throw ShellServerException(
          'Sign-in did not return a session the shell can use',
          statusCode: response.statusCode,
          code: 'unavailable');
    }
    return PlatformLoginResult(
        accessToken: accessToken, platformRefreshToken: refreshToken);
  }

  Future<HostBindingResult> resolveHost(String host) async {
    final ShellHttpResponse response =
        await _send('GET', _go('/api/go/host', {'host': host}));
    final Map<String, dynamic> json = decodeJsonObject(response);
    return HostBindingResult(
      kind: json['kind'] as String? ?? 'platform',
      app: json['app'] as String? ?? '',
      allowAllTenants: json['allowAllTenants'] == true,
    );
  }

  Future<ShellTokens> signInToApp({
    required String appApiName,
    required String platformRefreshToken,
  }) async {
    final ShellHttpResponse response =
        await _send('POST', _go('/api/go/auth/app/session'), jsonBody: {
      'app': appApiName,
      'platformRefreshToken': platformRefreshToken,
    });
    return ShellTokens.fromJson(decodeJsonObject(response));
  }

  Future<ShellTokens> refreshAppSession({
    required String appApiName,
    required String refreshToken,
  }) async {
    final ShellHttpResponse response =
        await _send('POST', _go('/api/go/auth/app/refresh'), jsonBody: {
      'app': appApiName,
      'refreshToken': refreshToken,
    });
    return ShellTokens.fromJson(decodeJsonObject(response));
  }

  Future<ShellTokens> refreshPlatformSession(String refreshToken) async {
    final ShellHttpResponse response = await _send(
        'POST', _go('/api/go/auth/refresh'),
        jsonBody: {'refreshToken': refreshToken});
    return ShellTokens.fromJson(decodeJsonObject(response));
  }

  Future<void> signOut(String accessToken) async {
    final ShellHttpResponse response = await _send(
        'POST', _go('/api/go/auth/sign-out'),
        accessToken: accessToken, jsonBody: const {});
    decodeJsonObject(response);
  }

  /// App switcher list. Go AppSummary has no JSON tags: {AppAPI, Label}.
  Future<List<AppSummaryResult>> listApps(String platformAccessToken) async {
    final ShellHttpResponse response = await _send('GET', _go('/api/go/apps'),
        accessToken: platformAccessToken);
    final Map<String, dynamic> json = decodeJsonObject(response);
    return [
      for (final dynamic app in json['apps'] as List<dynamic>? ?? const [])
        if (app is Map<String, dynamic>)
          AppSummaryResult(
            appApiName:
                app['AppAPI'] as String? ?? app['appApiName'] as String? ?? '',
            label: app['Label'] as String? ?? app['label'] as String? ?? '',
          ),
    ];
  }

  /// Raw ui.json for the app, with its published version (ETag "v<n>").
  Future<({Map<String, dynamic> uiPackage, int? version, String? etag})>
      fetchLayout(String appApiName, String accessToken,
          {String? ifNoneMatch}) async {
    final ShellHttpResponse response = await _send(
        'GET', _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/layout'),
        accessToken: accessToken,
        headers: {if (ifNoneMatch != null) 'If-None-Match': ifNoneMatch});
    if (response.statusCode == 304) {
      return (uiPackage: <String, dynamic>{}, version: null, etag: ifNoneMatch);
    }
    final Map<String, dynamic> json = decodeJsonObject(response);
    final int? version =
        int.tryParse(response.header('x-go-publish-version') ?? '') ??
            (json['version'] as num?)?.toInt();
    return (uiPackage: json, version: version, etag: response.header('etag'));
  }

  /// Page preload data: {page, version, data, onDemand, ...}.
  Future<Map<String, dynamic>> fetchPageData({
    required String appApiName,
    required String pageApiName,
    required String accessToken,
    Map<String, Object?> values = const {},
    List<String> changed = const [],
    List<String> live = const [],
    List<String> objects = const [],
  }) async {
    final ShellHttpResponse response = await _send(
        'POST',
        _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/pages/'
            '${Uri.encodeComponent(pageApiName)}/data'),
        accessToken: accessToken,
        jsonBody: {
          'values': values,
          // Only what reads these page values comes back.
          if (changed.isNotEmpty) 'changed': changed,
          if (live.isNotEmpty) 'live': live,
          if (objects.isNotEmpty) 'objects': objects,
          'hold': true,
        });
    return decodeJsonObject(response);
  }

  /// Anything else the app asks: [path] is under the app, or under
  /// /api/go when it starts with /.
  Future<Map<String, dynamic>> sendToApp({
    required String appApiName,
    required String path,
    required String accessToken,
    required Map<String, Object?> body,
  }) async =>
      decodeJsonObject(await _send(
          'POST',
          _go(path.startsWith('/')
              ? '/api/go$path'
              : '/api/go/apps/${Uri.encodeComponent(appApiName)}/$path'),
          accessToken: accessToken,
          jsonBody: body));

  /// What a page's actions and formulas are (taps that show at once).
  Future<Map<String, dynamic>> fetchPagePlan({
    required String appApiName,
    required String pageApiName,
    required String accessToken,
  }) async =>
      decodeJsonObject(await _send(
          'GET',
          _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/pages/'
              '${Uri.encodeComponent(pageApiName)}/plan'),
          accessToken: accessToken));

  /// The rows a page's own actions read.
  Future<Map<String, dynamic>> fetchPageHeld({
    required String appApiName,
    required String pageApiName,
    required String accessToken,
    required Map<String, Object?> values,
    required Map<String, List<String>> shown,
  }) async =>
      decodeJsonObject(await _send(
          'POST',
          _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/pages/'
              '${Uri.encodeComponent(pageApiName)}/held'),
          accessToken: accessToken,
          jsonBody: {'values': values, 'shown': shown}));

  /// One shared query by id (table sort refetch path).
  Future<Map<String, dynamic>> fetchDataQuery({
    required String appApiName,
    required String queryId,
    required String accessToken,
    Map<String, Object?> values = const {},
  }) async {
    final ShellHttpResponse response = await _send('POST',
        _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/data/query'),
        accessToken: accessToken,
        jsonBody: {'queryId': queryId, 'values': values});
    return decodeJsonObject(response);
  }

  /// Run one action binding. Returns the ActionResult map exactly as
  /// sent ({Values, Effects, Warnings, Needs, Wait}, or the SIGNIN
  /// wrapper {result, access_token, ...}).
  Future<Map<String, dynamic>> runAction({
    required String appApiName,
    required String accessToken,
    required String bindingKey,
    String event = 'click',
    String? page,
    Map<String, Object?> values = const {},
    Map<String, Object?> answers = const {},
    List<String> changed = const [],
    required String requestId,
  }) async {
    final ShellHttpResponse response = await _send(
        'POST', _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/actions'),
        accessToken: accessToken,
        jsonBody: {
          'bindingKey': bindingKey,
          'event': event,
          // Only this page's changed components come back.
          if (page != null) 'page': page,
          'values': values,
          'answers': answers,
          if (changed.isNotEmpty) 'changed': changed,
          'hold': true,
          'client': SmartPageSession.client,
          'requestId': requestId,
        });
    return decodeJsonObject(response);
  }

  /// Package root the asset route serves from: asset paths in ui.json
  /// (assets/<uuid>.<ext>) join onto this.
  Uri assetBaseUrl(String appApiName) =>
      _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/');

  /// Manifest asset id -> package path (assets/<uuid>.<ext>), so a
  /// runtime record value `asset:<uuid>` (a photo field, never named
  /// in ui.json) resolves to the Go asset route. Entries without a
  /// safe package path are dropped, never guessed.
  Future<Map<String, String>> fetchAssetPaths(
      String appApiName, String accessToken) async {
    final ShellHttpResponse response = await _send(
        'GET', _go('/api/go/apps/${Uri.encodeComponent(appApiName)}/manifest'),
        accessToken: accessToken);
    final Map<String, dynamic> json = decodeJsonObject(response);
    final Map<String, String> paths = {};
    final Object? assets = json['assets'];
    if (assets is List) {
      for (final Object? asset in assets) {
        if (asset is! Map) continue;
        final Object? id = asset['id'];
        final Object? path = asset['path'];
        if (id is String &&
            id.isNotEmpty &&
            path is String &&
            RegExp(r'^assets/[A-Za-z0-9._-]+$').hasMatch(path)) {
          paths[id.toLowerCase()] = path;
        }
      }
    }
    return paths;
  }
}
