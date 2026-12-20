// Production storage wiring (approved deps: flutter_secure_storage,
// sqlcipher_flutter_libs, path_provider).
//
// - Session refresh tokens live in platform secure storage
//   (Keychain / Keystore), so sign-in survives a restart. Only
//   session tokens are stored, never passwords or PINs.
// - The offline database encryption key is generated once, kept in
//   secure storage, and handed to flutter_offline through
//   OfflineConfig.encryptionKey. Fail closed: if secure storage
//   cannot supply a key, opening the offline store is refused —
//   plaintext is only ever the explicit test/dev flag on
//   OfflineConfig, never a fallback here.
// - Database/layout files live under the app documents directory
//   (path_provider); no hardcoded paths.
// - sqlcipher_flutter_libs ships the SQLCipher native library;
//   prepareSqlCipher() applies its Android workaround before any
//   sqlite3 use. The sqlite3 loader override
//   (open.overrideFor(OperatingSystem.android, openCipherOnAndroid))
//   needs package:sqlite3, which arrives with flutter_offline when
//   that branch merges; flutter_offline itself refuses to open when
//   the native library has no SQLCipher (fail closed).
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/services.dart' show MissingPluginException;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path_provider/path_provider.dart';
import 'package:sqlcipher_flutter_libs/sqlcipher_flutter_libs.dart';

import 'package:flutter_offline/flutter_offline.dart';
import 'token_store.dart';

/// TokenStore backed by platform secure storage. This is the shell
/// default; tests inject InMemoryTokenStore or a fake platform
/// channel behind a real FlutterSecureStorage.
class SecureTokenStore implements TokenStore {
  SecureTokenStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);

  @override
  Future<void> clear() async {
    // Only the shell's own keys: secure storage may hold the offline
    // encryption key, which must survive sign-out (the offline store
    // is wiped with clearAll, the key stays for the next sign-in).
    for (final String key in const [
      ShellTokenKeys.platformRefreshToken,
      ShellTokenKeys.appRefreshToken,
      ShellTokenKeys.appApiName,
    ]) {
      await _storage.delete(key: key);
    }
  }
}

/// Secure-storage key for the offline database encryption key.
const String offlineEncryptionKeyStorageKey = 'offlineEncryptionKey';

/// Generates and stores the offline encryption key on first use,
/// then returns the same key every run. Throws (fail closed) when
/// secure storage is unavailable or returns nothing usable.
class OfflineEncryptionKeyStore {
  OfflineEncryptionKeyStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  Future<String> encryptionKey() async {
    final String? existing =
        await _storage.read(key: offlineEncryptionKeyStorageKey);
    if (existing != null && existing.isNotEmpty) return existing;
    final Random random = Random.secure();
    final List<int> keyBytes =
        List<int>.generate(32, (_) => random.nextInt(256));
    final String generated = base64UrlEncode(keyBytes);
    await _storage.write(
        key: offlineEncryptionKeyStorageKey, value: generated);
    final String? stored =
        await _storage.read(key: offlineEncryptionKeyStorageKey);
    if (stored == null || stored.isEmpty) {
      throw StateError(
          'offline store refused: secure storage did not keep the '
          'encryption key (fail closed)');
    }
    return stored;
  }
}

/// App-documents paths for shell-owned files (path_provider).
/// [documentsDirectory] is injectable for tests.
class ShellPaths {
  ShellPaths({Future<Directory> Function()? documentsDirectory})
      : _documentsDirectory =
            documentsDirectory ?? getApplicationDocumentsDirectory;

  final Future<Directory> Function() _documentsDirectory;

  Future<Directory> shellDirectory() async {
    final Directory documents = await _documentsDirectory();
    final Directory directory =
        Directory('${documents.path}/go_publish_shell');
    await directory.create(recursive: true);
    return directory;
  }

  /// One offline database file per tenant app.
  Future<String> offlineDatabasePath(String appApiName) async {
    final Directory directory = await shellDirectory();
    return '${directory.path}/offline_${_safeName(appApiName)}.db';
  }

  Future<File> layoutCacheFile(String appApiName) async {
    final Directory directory = await shellDirectory();
    return File('${directory.path}/layout_${_safeName(appApiName)}.json');
  }

  static String _safeName(String appApiName) =>
      appApiName.replaceAll(RegExp(r'[^A-Za-z0-9_.-]'), '_');
}

/// LayoutCache backed by a JSON file in app documents, so the last
/// ui.json survives restart (offline open). The flutter_offline
/// layout cache (Agent 1) takes over when that branch merges; this
/// host cache keeps the same contract until then.
class FileLayoutCache implements LayoutCache {
  FileLayoutCache({ShellPaths? paths}) : _paths = paths ?? ShellPaths();

  final ShellPaths _paths;

  // Layout caching is an offline convenience, never a correctness
  // gate: where path_provider has no platform implementation (unit
  // tests, unsupported host) it degrades to in-memory instead of
  // breaking sign-in. Tokens and the offline key never degrade.
  final InMemoryLayoutCache _fallback = InMemoryLayoutCache();

  @override
  Future<Map<String, dynamic>?> read(String appApiName) async {
    try {
      final File file = await _paths.layoutCacheFile(appApiName);
      if (!await file.exists()) return _fallback.read(appApiName);
      final Object? decoded = jsonDecode(await file.readAsString());
      return decoded is Map<String, dynamic> ? decoded : null;
    } on MissingPluginException {
      return _fallback.read(appApiName);
    } on FormatException {
      return null;
    }
  }

  @override
  Future<void> write(
      String appApiName, Map<String, dynamic> uiPackage) async {
    try {
      final File file = await _paths.layoutCacheFile(appApiName);
      await file.writeAsString(jsonEncode(uiPackage), flush: true);
    } on MissingPluginException {
      await _fallback.write(appApiName, uiPackage);
    }
  }

  @override
  Future<void> clear() async {
    await _fallback.clear();
    final Directory directory;
    try {
      directory = await _paths.shellDirectory();
    } on MissingPluginException {
      return;
    }
    await for (final FileSystemEntity entity in directory.list()) {
      if (entity is File &&
          entity.uri.pathSegments.last.startsWith('layout_')) {
        await entity.delete();
      }
    }
  }
}

/// Call once at startup, before any sqlite3 use: applies the
/// SQLCipher Android workaround from sqlcipher_flutter_libs (no-op
/// off Android). The native SQLCipher library itself ships with the
/// app through that package's platform builds.
Future<void> prepareSqlCipher() =>
    applyWorkaroundToOpenSqlCipherOnOldAndroidVersions();

/// Production OfflineConfig for one tenant app: database under app
/// documents, encryption key from secure storage, fail closed.
/// [allowPlaintextForTests] is the test/dev-only escape hatch from
/// flutter_offline and must never be set in production.
Future<OfflineConfig> productionOfflineConfig({
  required String appApiName,
  required OfflineTransport transport,
  ShellPaths? paths,
  OfflineEncryptionKeyStore? keyStore,
  bool allowPlaintextForTests = false,
}) async {
  final ShellPaths shellPaths = paths ?? ShellPaths();
  final OfflineEncryptionKeyStore keys =
      keyStore ?? OfflineEncryptionKeyStore();
  return OfflineConfig(
    databasePath: await shellPaths.offlineDatabasePath(appApiName),
    appApiName: appApiName,
    transport: transport,
    encryptionKey: keys.encryptionKey,
    allowPlaintextForTests: allowPlaintextForTests,
  );
}
