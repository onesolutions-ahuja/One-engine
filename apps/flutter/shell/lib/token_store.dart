// Where the shell keeps session refresh tokens between runs. Only
// session tokens are stored, never passwords or PINs.
//
// Production default is SecureTokenStore (secure_storage.dart,
// flutter_secure_storage: Keychain / Keystore), so sign-in survives
// restart. InMemoryTokenStore remains for tests.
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

  /// Which till this phone is; kept when a person signs out.
  static const String deviceKey = 'deviceKey';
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

/// Last fetched ui.json, so the shell can open offline. Production
/// default is FileLayoutCache (secure_storage.dart, app documents).
/// flutter_offline now also caches layout (fetchAndCacheLayout);
/// that takes over when the offline branch merges.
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
