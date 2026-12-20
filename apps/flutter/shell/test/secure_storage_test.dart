// Secure storage wiring tests. The flutter_secure_storage platform
// channel is faked with an in-memory map (Linux test box has no
// Keychain/Keystore); everything above the channel is the real
// plugin + shell code. SQLCipher native library is not exercised
// here (no device build); prepareSqlCipher is a no-op off Android.
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_offline/flutter_offline.dart';
import 'package:go_publish_shell/secure_storage.dart';
import 'package:go_publish_shell/token_store.dart';

const MethodChannel _secureChannel =
    MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

class _FakeTransport extends OfflineTransport {
  @override
  Future<Map<String, Object?>> postJson(
          String path, Map<String, Object?> body) async =>
      const {};
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late Map<String, String> backing;
  late Directory documents;

  setUp(() async {
    backing = {};
    documents = await Directory.systemTemp.createTemp('shell_secure_test');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_secureChannel, (MethodCall call) async {
      final Map<dynamic, dynamic> arguments =
          (call.arguments as Map<dynamic, dynamic>?) ?? const {};
      switch (call.method) {
        case 'read':
          return backing[arguments['key']];
        case 'write':
          backing[arguments['key'] as String] =
              arguments['value'] as String;
          return null;
        case 'delete':
          backing.remove(arguments['key']);
          return null;
        case 'deleteAll':
          backing.clear();
          return null;
        case 'containsKey':
          return backing.containsKey(arguments['key']);
        case 'readAll':
          return backing;
        default:
          return null;
      }
    });
  });

  tearDown(() async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_secureChannel, null);
    await documents.delete(recursive: true);
  });

  test('session token survives restart (new store, same secure backing)',
      () async {
    final SecureTokenStore firstRun = SecureTokenStore();
    await firstRun.write(
        ShellTokenKeys.platformRefreshToken, 'refresh-token-value');
    await firstRun.write(ShellTokenKeys.appApiName, 'quidtill');

    // Simulated restart: a brand new store instance.
    final SecureTokenStore secondRun = SecureTokenStore();
    expect(await secondRun.read(ShellTokenKeys.platformRefreshToken),
        'refresh-token-value');
    expect(await secondRun.read(ShellTokenKeys.appApiName), 'quidtill');
  });

  test('sign-out clear removes tokens but keeps the offline key', () async {
    final SecureTokenStore tokens = SecureTokenStore();
    await tokens.write(ShellTokenKeys.platformRefreshToken, 'token');
    final String key = await OfflineEncryptionKeyStore().encryptionKey();
    await tokens.clear();
    expect(await tokens.read(ShellTokenKeys.platformRefreshToken), isNull);
    expect(await OfflineEncryptionKeyStore().encryptionKey(), key);
  });

  test('offline key is generated once and stable across runs', () async {
    final String first = await OfflineEncryptionKeyStore().encryptionKey();
    final String second = await OfflineEncryptionKeyStore().encryptionKey();
    expect(first, isNotEmpty);
    expect(second, first);
    expect(backing[offlineEncryptionKeyStorageKey], first);
  });

  test('offline key fails closed when secure storage cannot keep it',
      () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(_secureChannel, (MethodCall call) async {
      if (call.method == 'write') return null; // silently drops
      return null; // read always empty
    });
    expect(
      () => OfflineEncryptionKeyStore().encryptionKey(),
      throwsA(isA<StateError>()),
    );
  });

  test('production offline config: documents path + secure key, no plaintext',
      () async {
    final ShellPaths paths =
        ShellPaths(documentsDirectory: () async => documents);
    final OfflineConfig config = await productionOfflineConfig(
      appApiName: 'quidtill',
      transport: _FakeTransport(),
      paths: paths,
    );
    expect(config.databasePath,
        '${documents.path}/go_publish_shell/offline_quidtill.db');
    expect(config.allowPlaintextForTests, isFalse);
    expect(config.encryptionKey, isNotNull);
    final String key = await config.encryptionKey!();
    expect(key, isNotEmpty);
    expect(key, backing[offlineEncryptionKeyStorageKey]);
  });

  test('file layout cache survives restart and clears only layouts',
      () async {
    final ShellPaths paths =
        ShellPaths(documentsDirectory: () async => documents);
    await FileLayoutCache(paths: paths)
        .write('quidtill', {'kind': 'go-publish-ui-package', 'version': 3});
    final Map<String, dynamic>? readBack =
        await FileLayoutCache(paths: paths).read('quidtill');
    expect(readBack?['version'], 3);
    await FileLayoutCache(paths: paths).clear();
    expect(await FileLayoutCache(paths: paths).read('quidtill'), isNull);
  });

  test('prepareSqlCipher is safe to call on this platform', () async {
    await prepareSqlCipher();
  });
}
