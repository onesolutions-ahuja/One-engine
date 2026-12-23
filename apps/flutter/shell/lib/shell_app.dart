// GO Publish shell app: platform login (one parent login), app
// switcher or custom-domain single app, fetch ui.json + page data
// from the Agent 2 Go API, render with per-component binding
// controllers, post actions and apply effects, queue actions offline
// through the flutter_offline API. Exact endpoints/shapes live in
// go_server_client.dart; nothing here invents a route.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:smart_widgets/smart_widgets.dart';

import 'go_server_client.dart';
import 'login_screen.dart';
import 'package:flutter_offline/flutter_offline.dart';
import 'report_api_unavailable.dart';
import 'secure_storage.dart';
import 'shell_devices.dart';
import 'shell_page.dart';
import 'token_store.dart';

/// Shell configuration. serverBaseUrl serves both the platform login
/// (/api/auth/login) and the Go runtime (/api/go/...) unless
/// platformBaseUrl points elsewhere. customDomain binds the shell to
/// one app (host resolution decides; no switcher).
class ShellConfig {
  const ShellConfig({
    required this.serverBaseUrl,
    this.platformBaseUrl,
    this.customDomain,
    this.timeZone,
  });

  final Uri serverBaseUrl;
  final Uri? platformBaseUrl;
  final String? customDomain;

  /// Business time zone for calendar/report bindings, when the host
  /// knows it (the Go token answer does not carry it yet).
  final String? timeZone;
}

/// Opens the offline store for one app. Production default:
/// openOfflineStore with database path + encryption key from secure
/// storage (fail closed, no plaintext fallback); tests inject a fake.
typedef ShellOfflineStoreFactory = Future<OfflineStore> Function(
    String appApiName, OfflineTransport transport);

enum _Phase { starting, login, mfa, switcher, app }

class GoPublishShell extends StatefulWidget {
  const GoPublishShell({
    super.key,
    required this.config,
    this.client,
    this.tokenStore,
    this.layoutCache,
    this.offlineStoreFactory,
    this.onEffect,
    this.live = false,
  });

  final ShellConfig config;
  final GoServerClient? client;
  final TokenStore? tokenStore;
  final LayoutCache? layoutCache;
  final ShellOfflineStoreFactory? offlineStoreFactory;

  /// Host hook for effects the shell cannot do itself (device, print,
  /// flow, pair, lock). Return true when handled; unhandled effects
  /// show a clear message, never a fake success.
  final bool Function(Map<String, dynamic> effect)? onEffect;

  /// Follow what other tills save, for as long as the app is open.
  final bool live;

  @override
  State<GoPublishShell> createState() => _GoPublishShellState();
}

class _GoPublishShellState extends State<GoPublishShell>
    with WidgetsBindingObserver
    implements ShellPageHost {
  late final GoServerClient _client = widget.client ??
      GoServerClient(
          serverBaseUrl: widget.config.serverBaseUrl,
          platformBaseUrl: widget.config.platformBaseUrl);
  late final TokenStore _tokenStore = widget.tokenStore ?? SecureTokenStore();
  late final LayoutCache _layoutCache = widget.layoutCache ?? FileLayoutCache();

  _Phase _phase = _Phase.starting;
  String? _message;
  bool _busy = false;

  HostBindingResult? _hostBinding;
  String? _platformAccessToken;
  String? _platformRefreshToken;
  String? _mfaChallengeToken;
  bool _mfaEnrollmentRequired = false;
  String? _mfaSetupSecret;
  List<AppSummaryResult> _apps = const [];

  String _appApiName = '';
  String _appLabel = '';
  String? _appAccessToken;
  Map<String, dynamic>? _uiPackage;
  // Manifest asset id -> package path, for runtime asset:<uuid>
  // record values ui.json never names. Empty until fetched; the
  // ui.json scan in _assets() is the fallback.
  Map<String, String> _manifestAssetPaths = const {};
  // One app-token refresh at a time: refresh rotates the refresh
  // token, so parallel session errors must share one refresh or
  // the loser presents the just-revoked token and fails.
  Future<String>? _appRefreshInFlight;
  // The page in this window; a new visit is a new page.
  SmartScreenRequest _current = const SmartScreenRequest();
  int _visit = 0;
  OfflineStore? _offlineStore;
  int? _layoutVersion;
  int _queuedCount = 0;

  bool get _customDomain => _hostBinding?.isCustomDomainApp ?? false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_start());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Resume: check for a newly published version (ETag), swap
    // layout if changed, then replay anything queued offline.
    if (state == AppLifecycleState.resumed && _phase == _Phase.app) {
      unawaited(_refreshLayout());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    devices.stop();
    unawaited(_offlineStore?.close() ?? Future<void>.value());
    super.dispose();
  }

  Future<void> _start() async {
    try {
      final String host =
          widget.config.customDomain ?? widget.config.serverBaseUrl.host;
      _hostBinding = await _client.resolveHost(host);
    } on ShellServerException {
      // Host resolution is an optimisation for custom domains; the
      // platform flow still works and the server enforces binding on
      // app sign-in. A configured custom domain stays binding.
      _hostBinding = widget.config.customDomain == null
          ? const HostBindingResult(kind: 'platform')
          : null;
    }
    // Restore a stored platform login, then the last app if any.
    final String? storedPlatform =
        await _tokenStore.read(ShellTokenKeys.platformRefreshToken);
    if (storedPlatform != null && storedPlatform.isNotEmpty) {
      try {
        final ShellTokens platform =
            await _client.refreshPlatformSession(storedPlatform);
        _platformAccessToken = platform.accessToken;
        _platformRefreshToken = platform.refreshToken;
        await _tokenStore.write(
            ShellTokenKeys.platformRefreshToken, platform.refreshToken);
        final String? lastApp =
            await _tokenStore.read(ShellTokenKeys.appApiName);
        final String? appToOpen = _customDomain
            ? _hostBinding!.app
            : (lastApp != null && lastApp.isNotEmpty ? lastApp : null);
        if (appToOpen != null) {
          await _openApp(appToOpen, label: appToOpen);
          return;
        }
        await _showSwitcher();
        return;
      } on ShellServerException {
        await _tokenStore.clear();
      }
    }
    if (mounted) setState(() => _phase = _Phase.login);
  }

  Future<void> _login(String email, String password) async {
    await _run(() async {
      final PlatformLoginResult result =
          await _client.platformLogin(email: email, password: password);
      if (result.needsMfa) {
        _mfaChallengeToken = result.mfaChallengeToken;
        _mfaEnrollmentRequired = result.mfaEnrollmentRequired;
        _mfaSetupSecret = result.mfaSetupSecret;
        _phase = _Phase.mfa;
        return;
      }
      await _acceptPlatformLogin(result);
    });
  }

  Future<void> _mfa(String code) async {
    await _run(() async {
      final PlatformLoginResult result = await _client.platformMfaVerify(
          challengeToken: _mfaChallengeToken ?? '', code: code);
      await _acceptPlatformLogin(result);
    });
  }

  Future<void> _acceptPlatformLogin(PlatformLoginResult result) async {
    _platformAccessToken = result.accessToken;
    _platformRefreshToken = result.platformRefreshToken;
    await _tokenStore.write(
        ShellTokenKeys.platformRefreshToken, result.platformRefreshToken ?? '');
    if (_customDomain) {
      await _openApp(_hostBinding!.app, label: _hostBinding!.app);
    } else {
      await _showSwitcher();
    }
  }

  Future<void> _showSwitcher() async {
    _apps = await _client.listApps(_platformAccessToken ?? '');
    if (_apps.length == 1 && !_customDomain) {
      // Still show the switcher: one app today is not a binding.
    }
    if (mounted) setState(() => _phase = _Phase.switcher);
  }

  Future<void> _openApp(String appApiName, {required String label}) async {
    final ShellTokens tokens = await _client.signInToApp(
        appApiName: appApiName,
        platformRefreshToken: _platformRefreshToken ?? '');
    await _nameDevice();
    _appApiName = appApiName;
    _appLabel = label;
    _appAccessToken = tokens.accessToken;
    _manifestAssetPaths = const {};
    await _tokenStore.write(
        ShellTokenKeys.appRefreshToken, tokens.refreshToken);
    await _tokenStore.write(ShellTokenKeys.appApiName, appApiName);
    await _openOfflineStore(appApiName);
    await _loadLayout();
    await _loadAssetPaths();
    _show(SmartScreenRequest(page: _homePage() ?? ''));
    if (mounted) setState(() => _phase = _Phase.app);
    if (widget.live) devices.watch();
    await _syncOffline(showMessage: false);
  }

  /// This phone's own key, made once: the server knows its till by it.
  Future<void> _nameDevice() async {
    if (SmartPageValues.deviceKey.isNotEmpty) return;
    String? key = await _tokenStore.read(ShellTokenKeys.deviceKey);
    if (key == null || key.isEmpty) {
      key = newSmartDeviceKey();
      await _tokenStore.write(ShellTokenKeys.deviceKey, key);
    }
    SmartPageValues.deviceKey = key;
  }

  @override
  late final SmartDevices devices = SmartDevices(ShellDevices(
    server: server,
    tokenStore: _tokenStore,
    serverHost: widget.config.serverBaseUrl.host,
    appName: () => _appApiName,
    context: () => overlayContext,
    page: _paper,
  ));

  /// The print template called [name], for PRINT and CREATEPDF only.
  WidgetBuilder? _paper(String name, String recordId) {
    for (final dynamic page
        in _uiPackage?['pages'] as List<dynamic>? ?? const []) {
      if (page is! Map ||
          page['pageType'] != 'Print Template' ||
          '${page['apiName']}'.toLowerCase() != name.toLowerCase()) {
        continue;
      }
      return (BuildContext context) => Material(
            type: MaterialType.transparency,
            child: ShellPage(
              uiPackage: _uiPackage ?? const <String, dynamic>{},
              request: SmartScreenRequest(
                  page: '${page['apiName']}', recordId: recordId),
              host: this,
            ),
          );
    }
    return null;
  }

  /// The pages that can be shown. A print template is paper, never a screen.
  static List<dynamic> _screens(Map<String, dynamic>? uiPackage) => [
        for (final dynamic page
            in uiPackage?['pages'] as List<dynamic>? ?? const [])
          if (page is! Map || page['pageType'] != 'Print Template') page,
      ];

  String? _homePage() =>
      _uiPackage?['homePageApiName'] as String? ?? _firstPageApiName();

  void _show(SmartScreenRequest request) {
    _current = request;
    _visit++;
    if (mounted && _phase == _Phase.app) setState(() {});
  }

  /// The screen [name] means, any case; null when the app has none.
  Map<String, dynamic>? _screenNamed(String name) {
    for (final dynamic page in _screens(_uiPackage)) {
      if (page is Map<String, dynamic> &&
          '${page['apiName']}'.toLowerCase() == name.toLowerCase()) {
        return page;
      }
    }
    return null;
  }

  String? _firstPageApiName() {
    final List<dynamic> pages = _screens(_uiPackage);
    if (pages.isEmpty) return null;
    return (pages.first as Map<String, dynamic>)['apiName'] as String?;
  }

  Future<void> _openOfflineStore(String appApiName) async {
    await _offlineStore?.close();
    _offlineStore = null;
    _queuedCount = 0;
    final ShellOfflineStoreFactory factory =
        widget.offlineStoreFactory ?? _productionOfflineStore;
    try {
      _offlineStore =
          await factory(appApiName, _ShellOfflineTransport(this, appApiName));
      _queuedCount = _offlineStore!.status.queuedCount;
      _layoutVersion = (await _offlineStore!.readCachedLayout())?.version;
    } catch (error) {
      // Fail closed: no key / no SQLCipher = no offline cache at all,
      // never plaintext. The app still runs online.
      _offlineStore = null;
      _message = 'Offline cache unavailable: $error';
    }
  }

  Future<void> _loadLayout() async {
    final OfflineStore? store = _offlineStore;
    if (store != null) {
      try {
        // Transport sends If-None-Match "v<known>"; 304 returns the
        // cached layout, 200 swaps atomically inside the offline
        // package (queued actions replay against the old version
        // first, cache clears, new layout stored).
        final CachedData layout = await store.fetchAndCacheLayout();
        _swapLayout(layout.body.cast<String, dynamic>(), layout.version);
        return;
      } on OfflineTransportException catch (error) {
        final CachedData? cached = await store.readCachedLayout();
        if (cached == null) {
          throw ShellServerException(error.message,
              statusCode: error.statusCode, code: error.code);
        }
        _swapLayout(cached.body.cast<String, dynamic>(), cached.version);
        _message = 'Offline: showing the last downloaded app.';
        return;
      }
    }
    try {
      final ({
        Map<String, dynamic> uiPackage,
        int? version,
        String? etag
      }) result = await _withAppToken((String token) => _client.fetchLayout(
          _appApiName, token,
          ifNoneMatch: _layoutVersion == null ? null : '"v$_layoutVersion"'));
      if (result.uiPackage.isEmpty && _uiPackage != null) return; // 304
      _swapLayout(result.uiPackage, result.version);
      await _layoutCache.write(_appApiName, result.uiPackage);
    } on ShellServerException catch (error) {
      final Map<String, dynamic>? cached = await _layoutCache.read(_appApiName);
      if (cached == null) rethrow;
      _swapLayout(cached, (cached['version'] as num?)?.toInt());
      _message = 'Offline: showing the last downloaded app. ${error.message}';
    }
  }

  /// Atomic layout swap: replace package + version together, drop
  /// what the old layout showed, keep the current page when it still
  /// exists.
  void _swapLayout(Map<String, dynamic> uiPackage, int? version) {
    final bool changed = version != _layoutVersion || _uiPackage == null;
    _uiPackage = uiPackage;
    _layoutVersion = version ?? _layoutVersion;
    if (!changed) return;
    if (_phase == _Phase.app) {
      _show(_screenNamed(_current.page) == null
          ? SmartScreenRequest(page: _homePage() ?? '')
          : _current);
    }
    if (mounted && _phase == _Phase.app) setState(() {});
  }

  Future<void> _refreshLayout() async {
    final int? before = _layoutVersion;
    try {
      await _loadLayout();
    } on ShellServerException catch (error) {
      _showMessage('Could not check for app updates. ${error.message}');
      return;
    }
    if (_layoutVersion != before) {
      await _loadAssetPaths();
      _showMessage('App updated to version $_layoutVersion.');
    }
    await _syncOffline(showMessage: false);
  }

  /// Run one app call; on a session error refresh the app session
  /// once and retry (token rotation is server truth).
  Future<T> _withAppToken<T>(Future<T> Function(String token) call) async {
    try {
      return await call(_appAccessToken ?? '');
    } on ShellServerException catch (error) {
      if (!error.isSession) rethrow;
      return call(await _refreshAppToken());
    }
  }

  /// Refresh the app session once, shared by every caller that hit
  /// a session error at the same time (rotation revokes the old
  /// refresh token, so a second parallel refresh would fail).
  Future<String> _refreshAppToken() {
    final Future<String>? inFlight = _appRefreshInFlight;
    if (inFlight != null) return inFlight;
    final Future<String> refresh = () async {
      final String? stored =
          await _tokenStore.read(ShellTokenKeys.appRefreshToken);
      if (stored == null || stored.isEmpty) {
        throw ShellServerException('Sign in again',
            statusCode: 401, code: 'session_invalid');
      }
      final ShellTokens tokens = await _client.refreshAppSession(
          appApiName: _appApiName, refreshToken: stored);
      _appAccessToken = tokens.accessToken;
      await _tokenStore.write(
          ShellTokenKeys.appRefreshToken, tokens.refreshToken);
      if (mounted) setState(() {}); // asset headers carry the new token
      return tokens.accessToken;
    }();
    _appRefreshInFlight = refresh;
    return refresh.whenComplete(() {
      if (identical(_appRefreshInFlight, refresh)) {
        _appRefreshInFlight = null;
      }
    });
  }

  /// Manifest asset paths for runtime asset:<uuid> values. A failed
  /// fetch (offline, older server) keeps what we have; _assets()
  /// still resolves everything ui.json names.
  Future<void> _loadAssetPaths() async {
    try {
      final Map<String, String> paths = await _withAppToken(
          (String token) => _client.fetchAssetPaths(_appApiName, token));
      if (paths.isNotEmpty) _manifestAssetPaths = paths;
    } on ShellServerException {
      // Non-fatal: images named in ui.json still resolve.
    }
  }

  /// Every page open now asks for its data again.
  Future<void> _loadPageData() async {
    for (final SmartPageSession page in SmartPageSession.open.toList()) {
      await page.load();
    }
  }

  // ShellPageHost -----------------------------------------------------

  @override
  late final SmartPageServer server = _ShellPageServer(this);

  @override
  SmartAssets get assets => _assets();

  @override
  SmartReportApi get reportApi => UnavailableReportApi(_appApiName);

  @override
  String? get timeZone => widget.config.timeZone;

  @override
  BuildContext? get overlayContext => mounted ? context : null;

  @override
  void showNote(String message) => _showMessage(message);

  @override
  Future<bool> openScreen(
      SmartPageSession from, SmartScreenRequest request) async {
    final Map<String, dynamic>? page = _screenNamed(request.page);
    if (page == null || !mounted) return false;
    final SmartScreenRequest target = SmartScreenRequest(
      page: page['apiName'] as String,
      recordId: request.recordId,
      popup: request.popup,
      multiPage: request.multiPage,
      tab: request.tab,
    );
    if (request.popup == null) {
      // In this window: pop-ups close and the page takes its place.
      Navigator.of(context, rootNavigator: true)
          .popUntil((Route<dynamic> route) => route.isFirst);
      _show(target);
      return true;
    }
    final Map<dynamic, dynamic> layout =
        page['layout'] as Map<dynamic, dynamic>? ?? const <dynamic, dynamic>{};
    await openSmartScreen(
      context,
      canvasWidth: (layout['canvasWidth'] as num?)?.toDouble() ?? 1920,
      canvasHeight: (layout['canvasHeight'] as num?)?.toDouble() ?? 1080,
      mode: request.popup!,
      page: (BuildContext context) => Material(
        type: MaterialType.transparency,
        child: ShellPage(
          uiPackage: _uiPackage ?? const <String, dynamic>{},
          request: target,
          host: this,
        ),
      ),
    );
    return true;
  }

  @override
  Future<bool> runEffect(
          SmartPageSession from, Map<Object?, Object?> effect) async =>
      (widget.onEffect?.call(effect.cast<String, dynamic>()) ?? false) ||
      await devices.run(from, effect);

  @override
  Future<Object?> answerNeeds(
          SmartPageSession from, Map<Object?, Object?> needs) =>
      devices.answer(from, needs);

  Future<void> _syncOffline({bool showMessage = true}) async {
    final OfflineStore? store = _offlineStore;
    if (store == null) return;
    final SyncReport report = await store.syncNow();
    _queuedCount = store.status.queuedCount;
    if (mounted) setState(() {});
    if (showMessage) {
      _showMessage(report.remaining == 0
          ? 'All saved actions sent (${report.replayed}).'
          : '${report.remaining} action(s) still waiting to send.');
    }
    if (report.replayed > 0) await _loadPageData();
  }

  void _queued(int count) {
    _queuedCount = count;
    if (mounted) setState(() {});
    _showMessage('Offline: action saved and will send when back online.');
  }

  Future<OfflineStore> _productionOfflineStore(
      String appApiName, OfflineTransport transport) async {
    return openOfflineStore(await productionOfflineConfig(
        appApiName: appApiName, transport: transport));
  }

  Future<void> _signOut() async {
    try {
      if (_appAccessToken != null) await _client.signOut(_appAccessToken!);
    } on ShellServerException {
      // Local sign-out still happens; the server session expires.
    }
    await _offlineStore?.clearAll();
    await _layoutCache.clear();
    await _tokenStore.clear();
    setState(() {
      _phase = _Phase.login;
      _platformAccessToken = null;
      _platformRefreshToken = null;
      _appAccessToken = null;
      _uiPackage = null;
      _manifestAssetPaths = const {};
      _message = null;
    });
  }

  Future<void> _run(Future<void> Function() work) async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await work();
    } on ShellServerException catch (error) {
      _message = error.message;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _showMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  SmartAssets _assets() {
    // uuid -> path from the package manifest (every asset the
    // package carries, including runtime asset:<uuid> record
    // values), topped up from the package paths the converter
    // wrote into ui.json (assets/<uuid>.<ext>) when the manifest
    // fetch has not landed. The asset route needs the Bearer
    // token, sent as an image header.
    final Map<String, String> assetPaths = {..._manifestAssetPaths};
    final RegExp pattern =
        RegExp(r'assets/([0-9a-fA-F-]{36})\.([a-z0-9]{1,8})');
    for (final RegExpMatch match
        in pattern.allMatches(jsonEncode(_uiPackage ?? const {}))) {
      assetPaths[match.group(1)!.toLowerCase()] =
          'assets/${match.group(1)}.${match.group(2)}';
    }
    return SmartAssets(
      baseUrl: _client.assetBaseUrl(_appApiName).toString(),
      assetPaths: assetPaths,
      headers: {
        if (_appAccessToken != null) 'Authorization': 'Bearer $_appAccessToken',
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return switch (_phase) {
      _Phase.starting =>
        const Scaffold(body: Center(child: CircularProgressIndicator())),
      _Phase.login => LoginScreen(
          busy: _busy,
          message: _message,
          appLabel: _customDomain ? _hostBinding!.app : null,
          onLogin: (String email, String password) =>
              unawaited(_login(email, password)),
        ),
      _Phase.mfa => LoginScreen(
          busy: _busy,
          message: _message,
          mfa: true,
          mfaEnrollmentRequired: _mfaEnrollmentRequired,
          mfaSetupSecret: _mfaSetupSecret,
          onMfa: (String code) => unawaited(_mfa(code)),
          onBack: () => setState(() => _phase = _Phase.login),
        ),
      _Phase.switcher => _switcher(),
      _Phase.app => _appPage(),
    };
  }

  Widget _switcher() {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Choose an app'),
        actions: [
          IconButton(
              icon: const Icon(Icons.logout),
              tooltip: 'Sign out',
              onPressed: () => unawaited(_signOut())),
        ],
      ),
      body: _apps.isEmpty
          ? const Center(child: Text('No apps are available for your login.'))
          : ListView(
              children: [
                for (final AppSummaryResult app in _apps)
                  ListTile(
                    leading: const Icon(Icons.apps),
                    title: Text(app.label.isEmpty ? app.appApiName : app.label),
                    subtitle: Text(app.appApiName),
                    onTap: () => unawaited(_run(() => _openApp(app.appApiName,
                        label:
                            app.label.isEmpty ? app.appApiName : app.label))),
                  ),
              ],
            ),
    );
  }

  Widget _appPage() {
    return Scaffold(
      body: Stack(children: [
        Positioned.fill(
          child: ShellPage(
            key: ValueKey<int>(_visit),
            uiPackage: _uiPackage ?? const <String, dynamic>{},
            request: _current,
            host: this,
          ),
        ),
        Positioned(
          top: 8,
          right: 8,
          child: SafeArea(
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              if (_queuedCount > 0)
                FilledButton.tonalIcon(
                  icon: const Icon(Icons.sync, size: 18),
                  label: Text('$_queuedCount waiting'),
                  onPressed: () => unawaited(_syncOffline()),
                ),
              if (!_customDomain)
                IconButton(
                  icon: const Icon(Icons.apps),
                  tooltip: 'Switch app (now $_appLabel)',
                  onPressed: () => unawaited(_run(_showSwitcher)),
                ),
              IconButton(
                icon: const Icon(Icons.logout),
                tooltip: 'Sign out',
                onPressed: () => unawaited(_signOut()),
              ),
            ]),
          ),
        ),
        if (_message != null)
          Positioned(
            left: 12,
            right: 12,
            bottom: 12,
            child: Material(
              color: const Color(0xFF192230),
              borderRadius: BorderRadius.circular(10),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(_message!,
                    style: const TextStyle(color: Colors.white)),
              ),
            ),
          ),
      ]),
    );
  }
}

/// Page data and actions for the open pages: the offline copy when there
/// is no connection, and actions kept until there is one.
class _ShellPageServer implements SmartPageServer {
  _ShellPageServer(this._state);

  final _GoPublishShellState _state;

  @override
  Future<SmartPageAnswer> pageData(String page,
      Map<String, Object?> values, List<String> changed,
      {List<String> live = const <String>[],
      List<String> objects = const <String>[]}) async {
    final bool whole = changed.isEmpty && live.isEmpty && objects.isEmpty;
    final OfflineStore? store = _state._offlineStore;
    late final Map<String, Object?> body;
    try {
      if (store != null && whole) {
        try {
          body =
              (await store.fetchAndCachePageData(page, values: values)).body;
        } on OfflineTransportException catch (error) {
          final CachedData? cached = await store.readCachedPageData(page);
          if (cached == null) {
            throw ShellServerException(error.message,
                statusCode: error.statusCode, code: error.code);
          }
          body = cached.body;
          _state._showMessage('Offline: showing saved page data.');
        }
      } else {
        body = await _state._withAppToken((String token) =>
            _state._client.fetchPageData(
                appApiName: _state._appApiName,
                pageApiName: page,
                accessToken: token,
                values: values,
                changed: changed,
                live: live,
                objects: objects));
      }
    } on ShellServerException catch (error) {
      if (whole) {
        _state._showMessage('Could not load page data. ${error.message}');
      }
      throw SmartPageError(error.message);
    }
    return SmartPageAnswer.of(body);
  }

  @override
  Future<Map<String, Object?>> send(
      String path, Map<String, Object?> body) async {
    try {
      return await _state._withAppToken((String token) => _state._client
          .sendToApp(
              appApiName: _state._appApiName,
              path: path,
              accessToken: token,
              body: body));
    } on ShellServerException catch (error) {
      throw SmartPageError(error.message);
    }
  }

  @override
  Future<Map<String, Object?>> plan(String page) async {
    try {
      return await _state._withAppToken((String token) =>
          _state._client.fetchPagePlan(
              appApiName: _state._appApiName,
              pageApiName: page,
              accessToken: token));
    } on ShellServerException catch (error) {
      // Offline, or an older server: taps wait for the server.
      throw SmartPageError(error.message);
    }
  }

  @override
  Future<Map<String, Object?>> held(String page, Map<String, Object?> values,
      Map<String, List<String>> shown) async {
    try {
      return await _state._withAppToken((String token) =>
          _state._client.fetchPageHeld(
              appApiName: _state._appApiName,
              pageApiName: page,
              accessToken: token,
              values: values,
              shown: shown));
    } on ShellServerException catch (error) {
      throw SmartPageError(error.message);
    }
  }

  @override
  Future<Map<String, Object?>> action({
    required String page,
    required String bindingKey,
    required String event,
    required Map<String, Object?> values,
    required List<String> changed,
    required String requestId,
    Map<String, Object?> answers = const <String, Object?>{},
  }) async {
    try {
      final Map<String, dynamic> answer = await _state._withAppToken(
          (String token) => _state._client.runAction(
              appApiName: _state._appApiName,
              accessToken: token,
              bindingKey: bindingKey,
              event: event,
              page: page,
              values: values,
              changed: changed,
              answers: answers,
              requestId: requestId));
      // SIGNIN: the person's own session from now on.
      final Object? access = answer['access_token'];
      if (access is String && access.isNotEmpty) {
        _state._appAccessToken = access;
      }
      final Object? refresh = answer['refresh_token'];
      if (refresh is String && refresh.isNotEmpty) {
        await _state._tokenStore
            .write(ShellTokenKeys.appRefreshToken, refresh);
      }
      return answer;
    } on ShellServerException catch (error) {
      final OfflineStore? store = _state._offlineStore;
      if (!error.isNetwork || store == null) {
        throw SmartPageError(error.message);
      }
      await store.enqueueAction(
          bindingKey: bindingKey, event: event, values: values);
      _state._queued(store.status.queuedCount);
      return const <String, Object?>{};
    }
  }
}

/// OfflineTransport for the offline package: posts to the Go API with
/// the app token (refreshing once on a session error), converting
/// server/network failures to OfflineTransportException so the
/// package's transient/permanent rules apply.
class _ShellOfflineTransport extends OfflineTransport {
  _ShellOfflineTransport(this._state, this._appApiName);

  final _GoPublishShellState _state;
  final String _appApiName;

  @override
  Future<Map<String, Object?>> postJson(
      String path, Map<String, Object?> body) async {
    Future<Map<String, Object?>> attempt(String token) async {
      final ShellHttpResponse response = await _state._client.transport.send(
        'POST',
        _state._client.serverBaseUrl
            .replace(path: '${_state._client.serverBaseUrl.path}$path'),
        headers: {'Authorization': 'Bearer $token'},
        body: jsonEncode(body),
      );
      final Map<String, dynamic> json =
          _state._client.decodeJsonObject(response);
      return json.cast<String, Object?>();
    }

    try {
      return await _state._withAppToken(attempt);
    } on ShellServerException catch (error) {
      throw OfflineTransportException(error.message,
          statusCode: error.statusCode, code: error.code);
    }
  }

  /// GET for the offline layout cache: auth + ETag contract from
  /// flutter_offline (200 body, 304 throws with statusCode 304).
  @override
  Future<Map<String, Object?>> getJson(String path) async {
    Future<Map<String, Object?>> attempt(String token) async {
      final ShellHttpResponse response = await _state._client.transport.send(
        'GET',
        _state._client.serverBaseUrl
            .replace(path: '${_state._client.serverBaseUrl.path}$path'),
        headers: {
          'Authorization': 'Bearer $token',
          if (_state._layoutVersion != null)
            'If-None-Match': '"v${_state._layoutVersion}"',
        },
      );
      if (response.statusCode == 304) {
        throw OfflineTransportException('layout unchanged', statusCode: 304);
      }
      final Map<String, dynamic> json =
          _state._client.decodeJsonObject(response);
      return json.cast<String, Object?>();
    }

    try {
      return await _state._withAppToken(attempt);
    } on ShellServerException catch (error) {
      throw OfflineTransportException(error.message,
          statusCode: error.statusCode, code: error.code);
    }
  }

  String get appApiName => _appApiName;
}
