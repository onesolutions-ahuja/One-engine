import 'dart:io';

import 'package:flutter_offline/flutter_offline.dart';
import 'package:test/test.dart';

class FakeTransport extends OfflineTransport {
  bool online = true;
  int version = 1;
  String? permissionsVersion;
  final sent = <Map<String, Object?>>[];
  final rejectBindingKeys = <String, OfflineTransportException>{};

  @override
  Future<Map<String, Object?>> postJson(
    String path,
    Map<String, Object?> body,
  ) async {
    if (!online) throw OfflineTransportException('network unreachable');
    if (path.endsWith('/data')) {
      return {
        'page': 'home',
        'version': version,
        if (permissionsVersion != null)
          'permissionsVersion': permissionsVersion,
        'data': {'products': 3},
      };
    }
    if (path.endsWith('/data/query')) {
      return {
        'rows': [
          {'id': 'p1'},
        ],
      };
    }
    if (path.endsWith('/actions')) {
      sent.add(body);
      final rejection = rejectBindingKeys[body['bindingKey']];
      if (rejection != null) throw rejection;
      return {'ok': true};
    }
    throw StateError('unexpected path $path');
  }

  bool layoutUnchanged = false;

  @override
  Future<Map<String, Object?>> getJson(String path) async {
    if (!online) throw OfflineTransportException('network unreachable');
    if (layoutUnchanged) {
      throw OfflineTransportException('not modified', statusCode: 304);
    }
    return {
      'schemaVersion': 1,
      'kind': 'go-publish-ui-package',
      'version': version,
      'pages': [
        {'key': 'home'},
      ],
    };
  }
}

void main() {
  late Directory dir;
  late FakeTransport transport;
  late OfflineStore store;

  Future<OfflineStore> open({bool encrypted = false}) => openOfflineStore(
    OfflineConfig(
      databasePath: '${dir.path}/offline.db',
      appApiName: 'TILL',
      transport: transport,
      encryptionKey: encrypted ? () async => 'test-key' : null,
      allowPlaintextForTests: true,
    ),
  );

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('flutter_offline_test');
    transport = FakeTransport();
    store = await open();
  });

  tearDown(() async {
    await store.close();
    await dir.delete(recursive: true);
  });

  test('cache: fetch stores, offline read returns same body', () async {
    final fresh = await store.fetchAndCachePageData('home');
    expect(fresh.version, 1);
    transport.online = false;
    final cached = await store.readCachedPageData('home');
    expect(cached!.body['data'], {'products': 3});
    expect(await store.readCachedPageData('never'), isNull);
    await store.fetchAndCacheQuery('q1').then((_) {}, onError: (_) {});
    transport.online = true;
    await store.fetchAndCacheQuery('q1');
    expect((await store.readCachedQuery('q1'))!.body['rows'], [
      {'id': 'p1'},
    ]);
  });

  test('version change clears cache, queue replayed first', () async {
    await store.fetchAndCachePageData('home');
    await store.enqueueAction(bindingKey: 'home/pay');
    transport.version = 2;
    await store.fetchAndCachePageData('other');
    expect(await store.readCachedPageData('home'), isNull);
    expect(transport.sent.single['bindingKey'], 'home/pay');
    expect(await store.queuedActions(), isEmpty);
  });

  test('permissions change clears cache via noteServerState', () async {
    transport.permissionsVersion = 'perm-a';
    await store.fetchAndCachePageData('home');
    expect(
      await store.noteServerState(permissionsFingerprint: 'perm-a'),
      isFalse,
    );
    expect(
      await store.noteServerState(permissionsFingerprint: 'perm-b'),
      isTrue,
    );
    expect(await store.readCachedPageData('home'), isNull);
  });

  test(
    'offline queue replays in order when online, stable requestId',
    () async {
      transport.online = false;
      final first = await store.enqueueAction(bindingKey: 'till/add');
      final second = await store.enqueueAction(bindingKey: 'till/pay');
      var report = await store.syncNow();
      expect(report.replayed, 0);
      expect(report.remaining, 2);
      expect(report.stoppedBy, isNotNull);
      expect(store.status.state, SyncState.offline);

      transport.online = true;
      report = await store.syncNow();
      expect(report.replayed, 2);
      expect(report.remaining, 0);
      expect(transport.sent.map((body) => body['bindingKey']), [
        'till/add',
        'till/pay',
      ]);
      expect(transport.sent.map((body) => body['requestId']), [
        first.id,
        second.id,
      ]);
      expect(store.status.state, SyncState.idle);
      expect(store.status.lastSyncAt, isNotNull);
    },
  );

  test('conflict moves to failed and replay continues', () async {
    await store.enqueueAction(bindingKey: 'till/stale');
    await store.enqueueAction(bindingKey: 'till/pay');
    transport.rejectBindingKeys['till/stale'] = OfflineTransportException(
      'record changed',
      statusCode: 409,
      code: 'conflict',
    );
    final report = await store.syncNow();
    expect(report.replayed, 1);
    expect(report.failed.single.code, 'conflict');
    expect(report.remaining, 0);
    final failed = await store.failedActions();
    expect(failed.single.action.bindingKey, 'till/stale');
    await store.dismissFailedAction(failed.single.action.id);
    expect(await store.failedActions(), isEmpty);
  });

  test('session expiry stops replay, order preserved for retry', () async {
    await store.enqueueAction(bindingKey: 'till/add');
    await store.enqueueAction(bindingKey: 'till/pay');
    transport.rejectBindingKeys['till/add'] = OfflineTransportException(
      'expired',
      statusCode: 401,
      code: 'session-expired',
    );
    var report = await store.syncNow();
    expect(report.replayed, 0);
    expect(report.remaining, 2);
    transport.rejectBindingKeys.clear();
    report = await store.syncNow();
    expect(report.replayed, 2);
  });

  test('queue survives reopen; encrypted open works', () async {
    await store.enqueueAction(bindingKey: 'till/add');
    await store.close();
    store = await open(encrypted: true);
    expect((await store.queuedActions()).single.bindingKey, 'till/add');
  });

  test('fail closed: no key and no dev flag refuses to open', () async {
    await expectLater(
      openOfflineStore(
        OfflineConfig(
          databasePath: '${dir.path}/prod.db',
          appApiName: 'TILL',
          transport: transport,
        ),
      ),
      throwsStateError,
    );
  });

  test('encrypted file cannot be read without the key', () async {
    // With SQLCipher present (device): create encrypted, then opening
    // without/with wrong key must fail to read. Without SQLCipher
    // (this test box): opening with a key must refuse (fail closed)
    // rather than silently writing plaintext.
    try {
      final encrypted = await openOfflineStore(
        OfflineConfig(
          databasePath: '${dir.path}/encrypted.db',
          appApiName: 'TILL',
          transport: transport,
          encryptionKey: () async => 'correct-key',
        ),
      );
      await encrypted.enqueueAction(bindingKey: 'till/secret');
      await encrypted.close();
      // No key: refused before reading anything.
      await expectLater(
        openOfflineStore(
          OfflineConfig(
            databasePath: '${dir.path}/encrypted.db',
            appApiName: 'TILL',
            transport: transport,
          ),
        ),
        throwsStateError,
      );
      // Wrong key: SQLCipher cannot decrypt; open/read must throw.
      await expectLater(
        openOfflineStore(
          OfflineConfig(
            databasePath: '${dir.path}/encrypted.db',
            appApiName: 'TILL',
            transport: transport,
            encryptionKey: () async => 'wrong-key',
          ),
        ).then((s) => s.queuedActions()),
        throwsA(anything),
      );
      // File header is not a plain SQLite header.
      final header = await File(
        '${dir.path}/encrypted.db',
      ).openRead(0, 16).first;
      expect(String.fromCharCodes(header), isNot(startsWith('SQLite format')));
    } on StateError catch (error) {
      expect(error.message, contains('no SQLCipher'));
    }
  });

  test('layout cache: fetch, offline read, 304 keeps cached', () async {
    final fresh = await store.fetchAndCacheLayout();
    expect(fresh.version, 1);
    transport.online = false;
    expect(
      (await store.readCachedLayout())!.body['kind'],
      'go-publish-ui-package',
    );
    transport.online = true;
    transport.layoutUnchanged = true;
    expect((await store.fetchAndCacheLayout()).version, 1);
  });

  test('layout version change clears page data cache', () async {
    await store.fetchAndCacheLayout();
    await store.fetchAndCachePageData('home');
    transport.version = 2;
    final fresh = await store.fetchAndCacheLayout();
    expect(fresh.version, 2);
    expect(await store.readCachedPageData('home'), isNull);
    expect((await store.readCachedLayout())!.version, 2);
  });

  test(
    'version change replays queue first, failures get clear reason',
    () async {
      await store.fetchAndCacheLayout();
      await store.enqueueAction(bindingKey: 'till/add');
      await store.enqueueAction(bindingKey: 'till/gone');
      transport.rejectBindingKeys['till/gone'] = OfflineTransportException(
        'unknown binding',
        statusCode: 400,
        code: 'validation',
      );
      transport.version = 2;
      final fresh = await store.fetchAndCacheLayout();
      expect(fresh.version, 2);
      // Both actions replayed before the switch.
      expect(transport.sent.map((body) => body['bindingKey']), [
        'till/add',
        'till/gone',
      ]);
      expect(await store.queuedActions(), isEmpty);
      final failed = await store.failedActions();
      expect(failed.single.action.bindingKey, 'till/gone');
      expect(
        failed.single.message,
        contains('queued on app version 1, app updated to 2'),
      );
      expect((await store.readCachedLayout())!.version, 2);
    },
  );

  test(
    'version change with transient replay failure keeps old layout',
    () async {
      await store.fetchAndCacheLayout();
      await store.enqueueAction(bindingKey: 'till/add');
      transport.rejectBindingKeys['till/add'] = OfflineTransportException(
        'expired',
        statusCode: 401,
        code: 'session-expired',
      );
      transport.version = 2;
      await expectLater(
        store.fetchAndCacheLayout(),
        throwsA(isA<OfflineTransportException>()),
      );
      expect((await store.readCachedLayout())!.version, 1);
      expect((await store.queuedActions()).length, 1);
      // After refresh, replay succeeds and the switch happens.
      transport.rejectBindingKeys.clear();
      expect((await store.fetchAndCacheLayout()).version, 2);
      expect(await store.queuedActions(), isEmpty);
    },
  );

  test('clearAll wipes cache and queue', () async {
    await store.fetchAndCachePageData('home');
    await store.enqueueAction(bindingKey: 'till/add');
    await store.clearAll();
    expect(await store.readCachedPageData('home'), isNull);
    expect(await store.queuedActions(), isEmpty);
    expect(store.status.queuedCount, 0);
  });
}
