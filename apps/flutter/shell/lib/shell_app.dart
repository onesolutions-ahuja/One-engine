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
import 'token_store.dart';
import 'ui_page_renderer.dart';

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

  @override
  State<GoPublishShell> createState() => _GoPublishShellState();
}

class _GoPublishShellState extends State<GoPublishShell>
    with WidgetsBindingObserver {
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
  String? _currentPageApiName;
  final Map<String, SmartBindingController> _bindings = {};
  final Map<String, Object?> _pageValues = {};
  OfflineStore? _offlineStore;
  int? _layoutVersion;
  int _queuedCount = 0;
  int _requestCounter = 0;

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
    for (final SmartBindingController controller in _bindings.values) {
      controller.dispose();
    }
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
    _appApiName = appApiName;
    _appLabel = label;
    _appAccessToken = tokens.accessToken;
    _manifestAssetPaths = const {};
    await _tokenStore.write(
        ShellTokenKeys.appRefreshToken, tokens.refreshToken);
    await _tokenStore.write(ShellTokenKeys.appApiName, appApiName);
    _clearBindings();
    _pageValues.clear();
    await _openOfflineStore(appApiName);
    await _loadLayout();
    await _loadAssetPaths();
    _currentPageApiName =
        _uiPackage?['homePageApiName'] as String? ?? _firstPageApiName();
    if (mounted) setState(() => _phase = _Phase.app);
    await _loadPageData();
    await _syncOffline(showMessage: false);
  }

  String? _firstPageApiName() {
    final List<dynamic> pages =
        _uiPackage?['pages'] as List<dynamic>? ?? const [];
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
  /// bindings built from the old layout, keep the current page when
  /// it still exists.
  void _swapLayout(Map<String, dynamic> uiPackage, int? version) {
    final bool changed = version != _layoutVersion || _uiPackage == null;
    _uiPackage = uiPackage;
    _layoutVersion = version ?? _layoutVersion;
    if (!changed) return;
    _clearBindings();
    final List<dynamic> pages =
        uiPackage['pages'] as List<dynamic>? ?? const [];
    final bool pageExists = pages.any((dynamic page) =>
        page is Map<String, dynamic> && page['apiName'] == _currentPageApiName);
    if (!pageExists) {
      _currentPageApiName =
          uiPackage['homePageApiName'] as String? ?? _firstPageApiName();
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
      await _loadPageData();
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

  Future<void> _loadPageData() async {
    final String? page = _currentPageApiName;
    if (page == null) return;
    try {
      late final Map<String, dynamic> body;
      final OfflineStore? store = _offlineStore;
      if (store != null) {
        try {
          final CachedData cached = await store.fetchAndCachePageData(page,
              values: Map<String, Object?>.of(_pageValues));
          body = cached.body.cast<String, dynamic>();
        } on OfflineTransportException catch (error) {
          final CachedData? cached = await store.readCachedPageData(page);
          if (cached == null) {
            _showMessage('Could not load page data. ${error.message}');
            return;
          }
          body = cached.body.cast<String, dynamic>();
          _showMessage('Offline: showing saved page data.');
        }
      } else {
        body = await _withAppToken((String token) => _client.fetchPageData(
            appApiName: _appApiName,
            pageApiName: page,
            accessToken: token,
            values: Map<String, Object?>.of(_pageValues)));
      }
      _applyPageData(body);
    } on ShellServerException catch (error) {
      _showMessage('Could not load page data. ${error.message}');
    }
  }

  /// Page data keys are bindingKeys "<variantKey>/<componentId>/<property>".
  /// A QueryResult ({Records, Total}) becomes rows (+ options for
  /// choice components, totalRows for the table footer); a scalar
  /// becomes the value (visible/disabled/readonly/error by property
  /// name). Only that component's controller changes.
  void _applyPageData(Map<String, dynamic> body) {
    final Map<String, dynamic> data =
        body['data'] as Map<String, dynamic>? ?? const {};
    data.forEach((String bindingKey, dynamic result) {
      final List<String> parts = bindingKey.split('/');
      if (parts.length < 3) return;
      final String componentId = parts[parts.length - 2];
      final String property = parts.last;
      _applyBindingResult(componentId, property, result);
    });
  }

  void _applyBindingResult(
      String componentId, String property, Object? result) {
    final SmartBindingController? controller = _bindings[componentId];
    if (controller == null) return;
    final String type = _componentType(componentId);
    if (result is Map && result['Records'] is List) {
      final List<Map<String, Object?>?> rows = [
        for (final dynamic record in result['Records'] as List<dynamic>)
          if (record is Map) record.cast<String, Object?>(),
      ];
      controller.update((SmartBinding current) => current.copyWith(
            rows: rows,
            totalRows: (result['Total'] as num?)?.toInt(),
            options: const {'smart_selector', 'smart_lookup', 'smart_tabs'}
                    .contains(type)
                ? [
                    for (final Map<String, Object?>? row in rows)
                      if (row != null)
                        SmartOption(
                          value: row['Id'] ?? row['id'] ?? row['Name'],
                          label:
                              '${row['Name'] ?? row['Label'] ?? row['Title'] ?? row['Id'] ?? ''}',
                          record: row,
                        ),
                  ]
                : current.options,
          ));
      return;
    }
    if (result is List) {
      controller.update((SmartBinding current) => current.copyWith(rows: [
            for (final dynamic row in result)
              row is Map ? row.cast<String, Object?>() : null,
          ]));
      return;
    }
    controller.update((SmartBinding current) {
      final String name = property.toLowerCase();
      if (result is bool &&
          (name.contains('visible') || name.contains('show'))) {
        return current.copyWith(visible: result);
      }
      if (result is bool && name.contains('disabled')) {
        return current.copyWith(disabled: result);
      }
      if (result is bool && name.contains('readonly')) {
        return current.copyWith(readonly: result);
      }
      if (name.contains('error')) {
        return current.copyWith(error: result?.toString());
      }
      return current.copyWith(
          value: result,
          displayText: result is String ? result : current.displayText);
    });
  }

  bool _hasBindingWrapper(String componentId) {
    bool found = false;
    void walk(List<dynamic> components) {
      for (final dynamic component in components) {
        if (component is! Map<String, dynamic>) continue;
        if (component['id'] == componentId) {
          final Map<String, dynamic> properties =
              component['properties'] as Map<String, dynamic>? ?? const {};
          found = properties.values.any(
              (Object? value) => value is Map && value['kind'] == 'binding');
        }
        walk(component['children'] as List<dynamic>? ?? const []);
      }
    }

    for (final dynamic page
        in _uiPackage?['pages'] as List<dynamic>? ?? const []) {
      if (page is Map<String, dynamic> &&
          page['apiName'] == _currentPageApiName) {
        walk(page['components'] as List<dynamic>? ?? const []);
      }
    }
    return found;
  }

  String _componentType(String componentId) {
    String found = '';
    void walk(List<dynamic> components) {
      for (final dynamic component in components) {
        if (component is! Map<String, dynamic>) continue;
        if (component['id'] == componentId) {
          found = component['type'] as String? ?? '';
        }
        walk(component['children'] as List<dynamic>? ?? const []);
      }
    }

    for (final dynamic page
        in _uiPackage?['pages'] as List<dynamic>? ?? const []) {
      if (page is Map<String, dynamic> &&
          page['apiName'] == _currentPageApiName) {
        walk(page['components'] as List<dynamic>? ?? const []);
      }
    }
    return found;
  }

  /// Binding key for one component event: the actionFlows binding
  /// wrapper when saved, else any binding property, else the contract
  /// pattern "<variantKey>/<componentId>/actionFlows".
  String _bindingKeyFor(String componentId, String? functionsKey) {
    if (functionsKey != null && functionsKey.isNotEmpty) return functionsKey;
    String variantKey = _currentPageApiName ?? '';
    Map<String, dynamic>? component;
    void walk(List<dynamic> components) {
      for (final dynamic entry in components) {
        if (entry is! Map<String, dynamic>) continue;
        if (entry['id'] == componentId) component = entry;
        walk(entry['children'] as List<dynamic>? ?? const []);
      }
    }

    for (final dynamic page
        in _uiPackage?['pages'] as List<dynamic>? ?? const []) {
      if (page is Map<String, dynamic> &&
          page['apiName'] == _currentPageApiName) {
        variantKey = page['variantKey'] as String? ?? variantKey;
        walk(page['components'] as List<dynamic>? ?? const []);
      }
    }
    final Map<String, dynamic> properties =
        component?['properties'] as Map<String, dynamic>? ?? const {};
    for (final String name in ['actionFlows', ...properties.keys]) {
      final Object? value = properties[name];
      if (value is Map && value['kind'] == 'binding') {
        final Object? key = value['functionsKey'];
        if (key is String && key.isNotEmpty) return key;
      }
    }
    return '$variantKey/$componentId/actionFlows';
  }

  Future<void> _runAction({
    required String componentId,
    required String bindingKey,
    required String event,
    Object? value,
    Map<String, Object?> answers = const {},
  }) async {
    final SmartBindingController? controller = _bindings[componentId];
    controller
        ?.update((SmartBinding current) => current.copyWith(working: true));
    final Map<String, Object?> values = {
      ..._pageValues,
      if (value != null) componentId: value,
    };
    try {
      final Map<String, dynamic> result =
          await _withAppToken((String token) => _client.runAction(
                appApiName: _appApiName,
                accessToken: token,
                bindingKey: bindingKey,
                event: event,
                values: values,
                answers: answers,
                requestId: 'shell-${++_requestCounter}-'
                    '${DateTime.now().millisecondsSinceEpoch}',
              ));
      await _applyActionResult(componentId, bindingKey, result);
    } on ShellServerException catch (error) {
      final OfflineStore? store = _offlineStore;
      if (error.isNetwork && store != null) {
        await store.enqueueAction(
            bindingKey: bindingKey,
            event: event,
            values: values,
            answers: answers);
        _queuedCount = store.status.queuedCount;
        if (mounted) setState(() {});
        _showMessage('Offline: action saved and will send when back online.');
      } else {
        _showMessage(error.message);
      }
    } finally {
      controller
          ?.update((SmartBinding current) => current.copyWith(working: false));
    }
  }

  Future<void> _applyActionResult(
      String componentId, String bindingKey, Map<String, dynamic> raw) async {
    // SIGNIN wrapper: {result, access_token?, refresh_token?, staff?}.
    Map<String, dynamic> result = raw;
    if (raw['result'] is Map<String, dynamic>) {
      result = raw['result'] as Map<String, dynamic>;
      final String? access = raw['access_token'] as String?;
      final String? refresh = raw['refresh_token'] as String?;
      if (access != null && access.isNotEmpty) _appAccessToken = access;
      if (refresh != null && refresh.isNotEmpty) {
        await _tokenStore.write(ShellTokenKeys.appRefreshToken, refresh);
      }
    }
    final Map<String, dynamic> values =
        result['Values'] as Map<String, dynamic>? ?? const {};
    bool overlayChanged = false;
    values.forEach((String name, dynamic value) {
      if (_pageValues[name] != value && name == 'basketOpen') {
        overlayChanged = true;
      }
      _pageValues[name] = value;
      // A value named for a component updates only that component.
      _bindings[name]?.update((SmartBinding current) => current.copyWith(
          value: value,
          displayText: value is String ? value : current.displayText));
    });
    if (overlayChanged && mounted) setState(() {});
    for (final dynamic warning
        in result['Warnings'] as List<dynamic>? ?? const []) {
      _showMessage('$warning');
    }
    final Object? needs = result['Needs'];
    if (needs is Map<String, dynamic>) {
      _showMessage('This action needs ${needs['Kind']}, which the shell cannot '
          'provide yet. Nothing was saved.');
    }
    for (final dynamic effect
        in result['Effects'] as List<dynamic>? ?? const []) {
      if (effect is Map<String, dynamic>) {
        await _applyEffect(componentId, bindingKey, effect);
      }
    }
  }

  Future<void> _applyEffect(String componentId, String bindingKey,
      Map<String, dynamic> effect) async {
    final String kind = effect['Kind'] as String? ?? '';
    switch (kind) {
      case 'set-value':
      case 'set-property':
        final String target = effect['Component'] as String? ?? componentId;
        final String property = effect['Property'] as String? ?? 'value';
        _applyBindingResult(target, property, effect['Value']);
      case 'page-value':
        _pageValues[effect['Property'] as String? ?? ''] = effect['Value'];
        if (effect['Property'] == 'basketOpen' && mounted) setState(() {});
      case 'info-screen':
        await _showInfo(effect);
        // Branch re-run after the box, like the web (event ok).
        await _runAction(
            componentId: componentId, bindingKey: bindingKey, event: 'ok');
      case 'confirm-screen':
        final bool yes = await _showConfirm(effect);
        await _runAction(
            componentId: componentId,
            bindingKey: bindingKey,
            event: yes ? 'yes' : 'no');
      case 'navigate':
      case 'screen':
        final String page = effect['Page'] as String? ?? '';
        final String mode = effect['Mode'] as String? ?? 'current';
        if (page.isEmpty) return;
        if (mode == 'popup' || mode == 'fullscreen' || mode == 'forced') {
          await _showPageDialog(page, fullscreen: mode != 'popup');
        } else {
          _clearBindings();
          setState(() => _currentPageApiName = page);
          await _loadPageData();
        }
      case 'close-screen':
        if (mounted) Navigator.of(context).maybePop();
      case 'filter':
        await _loadPageData();
      default:
        // device, print, flow, lock-screen, pair-*, run-on-page:
        // host hook or a clear message, never a fake success.
        if (!(widget.onEffect?.call(effect) ?? false)) {
          _showMessage('"$kind" is not available in the shell yet.');
        }
    }
  }

  Future<void> _showPageDialog(String pageApiName,
      {required bool fullscreen}) async {
    if (!mounted || _uiPackage == null) return;
    await showDialog<void>(
      context: context,
      builder: (BuildContext dialogContext) => Dialog.fullscreen(
        child: Stack(children: [
          _pageRenderer(pageApiName),
          Positioned(
            top: 8,
            right: 8,
            child: IconButton(
              icon: const Icon(Icons.close),
              onPressed: () => Navigator.of(dialogContext).pop(),
            ),
          ),
        ]),
      ),
    );
  }

  Future<void> _showInfo(Map<String, dynamic> effect) async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (BuildContext dialogContext) => AlertDialog(
        content: Text(effect['Message'] as String? ?? ''),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('OK')),
        ],
      ),
    );
  }

  Future<bool> _showConfirm(Map<String, dynamic> effect) async {
    if (!mounted) return false;
    final bool? yes = await showDialog<bool>(
      context: context,
      builder: (BuildContext dialogContext) => AlertDialog(
        content: Text(effect['Message'] as String? ?? ''),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('No')),
          FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: const Text('Yes')),
        ],
      ),
    );
    return yes ?? false;
  }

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
    _clearBindings();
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

  void _clearBindings() {
    for (final SmartBindingController controller in _bindings.values) {
      controller.dispose();
    }
    _bindings.clear();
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

  Widget _pageRenderer(String pageApiName) {
    return UiPageRenderer(
      uiPackage: _uiPackage ?? const {},
      pageApiName: pageApiName,
      bindings: _bindings,
      assets: _assets(),
      reportApi: UnavailableReportApi(_appApiName),
      timeZone: widget.config.timeZone,
      overlayOpen: _pageValues['basketOpen'] == true,
      onAction: (String componentId, String event, Object? value) {
        // Widgets fire both the saved event and the binding
        // onTap/onChange for one tap. When the component has a
        // binding wrapper, onBindingAction below is the one route
        // (it carries the functionsKey); saved click/change would
        // double-run the action. Other saved events (customButton1,
        // scan, ...) have no binding route and run here.
        if ((event == 'click' || event == 'change') &&
            _hasBindingWrapper(componentId)) {
          return;
        }
        unawaited(_runAction(
          componentId: componentId,
          bindingKey: _bindingKeyFor(componentId, null),
          event: event,
          value: value,
        ));
      },
      onBindingAction: (String componentId, String? functionsKey, String event,
          Object? value) {
        // Accept the value locally into this component only, then run
        // the action; resolved values come back as effects/data.
        if (event == 'change') _bindings[componentId]?.setValue(value);
        unawaited(_runAction(
          componentId: componentId,
          bindingKey: _bindingKeyFor(componentId, functionsKey),
          event: event == 'tap' ? 'click' : event,
          value: value,
        ));
      },
      onTableSortRequest: (String componentId, Map<String, Object?> view) {
        // The Go API has no sort parameter and does not serve the
        // queryId <-> bindingKey map, so the shell refetches page
        // data with the sort in values (server gap, see README).
        _pageValues['sortField'] = view['sortField'];
        _pageValues['sortDirection'] = view['sortDirection'];
        unawaited(_loadPageData());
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
        Positioned.fill(child: _pageRenderer(_currentPageApiName ?? '')),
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
