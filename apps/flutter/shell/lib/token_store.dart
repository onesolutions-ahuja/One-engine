// Where the shell keeps session refresh tokens between runs. Only
// session tokens are stored, never passwords or PINs.
//
// The production implementation should use platform secure storage
// (Keychain / Keystore). That needs the flutter_secure_storage
// package, which is NOT approved yet (proposed in the shell README),
// so the default here is in-memory: sign-in lasts for the run, tests
// inject their own. The host app supplies a secure TokenStore once
// the dependency is approved; nothing else changes.
abstract interface class TokenStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
  Future<void> clear();
}

/// Token keys the shell uses.
abstract final class ShellTokenKeys {
  static const String platformRefreshToken = 'platformRefreshToken';
  static const String appRefreshToken = 'appRefreshToken';
  static const String appApiName = 'appApiName';
}

class InMemoryTokenStore implements TokenStore {
  InMemoryTokenStore([Map<String, String>? initial]) : _values = {...?initial};

  final Map<String, String> _values;

  @override
  Future<String?> read(String key) async => _values[key];

  @override
  Future<void> write(String key, String value) async => _values[key] = value;

  @override
  Future<void> delete(String key) async => _values.remove(key);

  @override
  Future<void> clear() async => _values.clear();
}

/// Last fetched ui.json, so the shell can open offline. The offline
/// package (apps/flutter_offline) caches page data and queues actions
/// but has no layout/ui.json cache method yet, so the host supplies
/// this (a file in the app documents dir in production); the default
/// is in-memory. Reported as an offline-API gap in the README.
abstract interface class LayoutCache {
  Future<Map<String, dynamic>?> read(String appApiName);
  Future<void> write(String appApiName, Map<String, dynamic> uiPackage);
  Future<void> clear();
}

class InMemoryLayoutCache implements LayoutCache {
  final Map<String, Map<String, dynamic>> _byApp = {};

  @override
  Future<Map<String, dynamic>?> read(String appApiName) async =>
      _byApp[appApiName];

  @override
  Future<void> write(String appApiName, Map<String, dynamic> uiPackage) async {
    _byApp[appApiName] = uiPackage;
  }

  @override
  Future<void> clear() async => _byApp.clear();
}
