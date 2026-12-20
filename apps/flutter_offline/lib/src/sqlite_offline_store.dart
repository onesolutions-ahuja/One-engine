import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:sqlite3/sqlite3.dart';

import '../flutter_offline.dart';

/// Open the SQLite-backed offline store (SQLCipher when the shell
/// supplies a key and ships the SQLCipher native library).
Future<OfflineStore> openOfflineStore(OfflineConfig config) async {
  final key = await config.encryptionKey?.call();
  if ((key == null || key.isEmpty) && !config.allowPlaintextForTests) {
    throw StateError('offline store refused: no encryption key (fail closed)');
  }
  final database = sqlite3.open(config.databasePath);
  if (key != null && key.isNotEmpty) {
    // SQLCipher: key must be the first statement.
    database.execute("PRAGMA key = '${key.replaceAll("'", "''")}'");
    final cipher = database.select('PRAGMA cipher_version');
    final hasCipher =
        cipher.isNotEmpty &&
        (cipher.first.values.first?.toString().isNotEmpty ?? false);
    if (!hasCipher && !config.allowPlaintextForTests) {
      database.dispose();
      throw StateError(
        'offline store refused: native library has no SQLCipher '
        '(fail closed)',
      );
    }
  }
  database.execute('PRAGMA journal_mode = WAL');
  database.execute('''
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY, body TEXT NOT NULL,
      fetched_at INTEGER NOT NULL, version INTEGER);
    CREATE TABLE IF NOT EXISTS queue (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
      binding_key TEXT NOT NULL, event TEXT NOT NULL,
      values_json TEXT NOT NULL, answers_json TEXT NOT NULL,
      queued_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS failed (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
      binding_key TEXT NOT NULL, event TEXT NOT NULL,
      values_json TEXT NOT NULL, answers_json TEXT NOT NULL,
      queued_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      code TEXT NOT NULL, message TEXT NOT NULL, failed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  ''');
  return SqliteOfflineStore._(config, database);
}

class SqliteOfflineStore implements OfflineStore {
  SqliteOfflineStore._(this._config, this._database) {
    _status = _readStatus(SyncState.idle);
  }

  final OfflineConfig _config;
  final Database _database;
  final _statusController = StreamController<SyncStatus>.broadcast();
  late SyncStatus _status;
  bool _syncing = false;
  String? _failureReasonSuffix;

  String get _appPath =>
      '/api/go/apps/${Uri.encodeComponent(_config.appApiName)}';

  @override
  SyncStatus get status => _status;

  @override
  Stream<SyncStatus> get statusChanges => _statusController.stream;

  SyncStatus _readStatus(SyncState state, {String? lastError}) {
    int count(String table) =>
        _database.select('SELECT COUNT(*) AS n FROM $table').first['n'] as int;
    final lastSync = _meta('lastSyncAt');
    return SyncStatus(
      state: state,
      queuedCount: count('queue'),
      failedCount: count('failed'),
      lastSyncAt: lastSync == null
          ? null
          : DateTime.fromMillisecondsSinceEpoch(int.parse(lastSync)),
      lastError: lastError,
    );
  }

  void _emit(SyncState state, {String? lastError}) {
    _status = _readStatus(state, lastError: lastError);
    _statusController.add(_status);
  }

  String? _meta(String key) {
    final rows = _database.select('SELECT value FROM meta WHERE key = ?', [
      key,
    ]);
    return rows.isEmpty ? null : rows.first['value'] as String?;
  }

  void _setMeta(String key, String? value) {
    if (value == null) {
      _database.execute('DELETE FROM meta WHERE key = ?', [key]);
    } else {
      _database.execute(
        'INSERT INTO meta(key, value) VALUES(?, ?) '
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, value],
      );
    }
  }

  @override
  Future<bool> noteServerState({
    int? appVersion,
    String? permissionsFingerprint,
  }) async {
    var cleared = false;
    if (appVersion != null) {
      final known = _meta('appVersion');
      if (known != null && known != '$appVersion') cleared = true;
      _setMeta('appVersion', '$appVersion');
    }
    if (permissionsFingerprint != null) {
      final known = _meta('permissionsFingerprint');
      if (known != null && known != permissionsFingerprint) cleared = true;
      _setMeta('permissionsFingerprint', permissionsFingerprint);
    }
    if (cleared) {
      _database.execute('DELETE FROM cache');
      _emit(_status.state);
    }
    return cleared;
  }

  Future<CachedData> _fetch(
    String key,
    String path,
    Map<String, Object?> body,
  ) async {
    final response = await _config.transport.postJson(path, body);
    return _storeResponse(key, response);
  }

  Future<CachedData> _storeResponse(
    String key,
    Map<String, Object?> response,
  ) async {
    final version = response['version'];
    // Version change: replay queued actions against the old version
    // first (we are online — this response just arrived), then
    // switch layout/cache. Permanent failures land in the failed
    // list with the version-change reason; a transient stop keeps
    // the old layout/cache and the queue untouched.
    final knownVersion = _meta('appVersion');
    if (version is int &&
        knownVersion != null &&
        knownVersion != '$version' &&
        (_database.select('SELECT COUNT(*) AS n FROM queue').first['n']
                as int) >
            0) {
      _failureReasonSuffix =
          ' (queued on app version $knownVersion, app updated to $version)';
      try {
        final report = await syncNow();
        if (report.remaining > 0) {
          throw OfflineTransportException(
            'app updated to version $version but '
            '${report.remaining} queued action(s) could not replay yet: '
            '${report.stoppedBy}',
          );
        }
      } finally {
        _failureReasonSuffix = null;
      }
    }
    await noteServerState(
      appVersion: version is int ? version : null,
      permissionsFingerprint:
          (response['permissionsVersion'] ?? response['permissionsHash'])
              ?.toString(),
    );
    final fetchedAt = DateTime.now();
    _database.execute(
      'INSERT INTO cache(key, body, fetched_at, version) VALUES(?, ?, ?, ?) '
      'ON CONFLICT(key) DO UPDATE SET body = excluded.body, '
      'fetched_at = excluded.fetched_at, version = excluded.version',
      [
        key,
        jsonEncode(response),
        fetchedAt.millisecondsSinceEpoch,
        version is int ? version : null,
      ],
    );
    return CachedData(
      key: key,
      body: response,
      fetchedAt: fetchedAt,
      version: version is int ? version : null,
    );
  }

  CachedData? _readCache(String key) {
    final rows = _database.select(
      'SELECT body, fetched_at, version FROM cache WHERE key = ?',
      [key],
    );
    if (rows.isEmpty) return null;
    final row = rows.first;
    return CachedData(
      key: key,
      body: (jsonDecode(row['body'] as String) as Map).cast<String, Object?>(),
      fetchedAt: DateTime.fromMillisecondsSinceEpoch(row['fetched_at'] as int),
      version: row['version'] as int?,
    );
  }

  @override
  Future<CachedData> fetchAndCachePageData(
    String page, {
    Map<String, Object?> values = const {},
  }) => _fetch(
    'page:$page',
    '$_appPath/pages/${Uri.encodeComponent(page)}/data',
    {'values': values},
  );

  @override
  Future<CachedData?> readCachedPageData(String page) async =>
      _readCache('page:$page');

  @override
  Future<CachedData> fetchAndCacheLayout() async {
    try {
      final response = await _config.transport.getJson('$_appPath/layout');
      // Version in the ui.json header clears stale cache first
      // (inside _storeResponse), then the new layout is stored.
      return _storeResponse('layout', response);
    } on OfflineTransportException catch (error) {
      if (error.statusCode == 304) {
        final cached = _readCache('layout');
        if (cached != null) return cached;
      }
      rethrow;
    }
  }

  @override
  Future<CachedData?> readCachedLayout() async => _readCache('layout');

  @override
  Future<CachedData> fetchAndCacheQuery(
    String queryId, {
    Map<String, Object?> values = const {},
  }) => _fetch('query:$queryId', '$_appPath/data/query', {
    'queryId': queryId,
    'values': values,
  });

  @override
  Future<CachedData?> readCachedQuery(String queryId) async =>
      _readCache('query:$queryId');

  String _newId() {
    final random = Random.secure();
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  @override
  Future<QueuedAction> enqueueAction({
    required String bindingKey,
    String event = 'click',
    Map<String, Object?> values = const {},
    Map<String, Object?> answers = const {},
  }) async {
    final action = QueuedAction(
      id: _newId(),
      bindingKey: bindingKey,
      event: event,
      values: values,
      answers: answers,
      queuedAt: DateTime.now(),
    );
    _database.execute(
      'INSERT INTO queue(id, binding_key, event, values_json, answers_json, queued_at) '
      'VALUES(?, ?, ?, ?, ?, ?)',
      [
        action.id,
        bindingKey,
        event,
        jsonEncode(values),
        jsonEncode(answers),
        action.queuedAt.millisecondsSinceEpoch,
      ],
    );
    _emit(_status.state);
    return action;
  }

  QueuedAction _actionFromRow(Row row) => QueuedAction(
    id: row['id'] as String,
    bindingKey: row['binding_key'] as String,
    event: row['event'] as String,
    values: (jsonDecode(row['values_json'] as String) as Map)
        .cast<String, Object?>(),
    answers: (jsonDecode(row['answers_json'] as String) as Map)
        .cast<String, Object?>(),
    queuedAt: DateTime.fromMillisecondsSinceEpoch(row['queued_at'] as int),
    attempts: row['attempts'] as int,
  );

  @override
  Future<List<QueuedAction>> queuedActions() async => _database
      .select('SELECT * FROM queue ORDER BY seq')
      .map(_actionFromRow)
      .toList();

  @override
  Future<List<FailedAction>> failedActions() async => _database
      .select('SELECT * FROM failed ORDER BY seq')
      .map(
        (row) => FailedAction(
          action: _actionFromRow(row),
          code: row['code'] as String,
          message: row['message'] as String,
          failedAt: DateTime.fromMillisecondsSinceEpoch(
            row['failed_at'] as int,
          ),
        ),
      )
      .toList();

  @override
  Future<void> dismissFailedAction(String id) async {
    _database.execute('DELETE FROM failed WHERE id = ?', [id]);
    _emit(_status.state);
  }

  @override
  Future<SyncReport> syncNow() async {
    if (_syncing) {
      return SyncReport(
        replayed: 0,
        failed: const [],
        remaining: _status.queuedCount,
        stoppedBy: 'sync already running',
      );
    }
    _syncing = true;
    _emit(SyncState.syncing);
    var replayed = 0;
    final failed = <FailedAction>[];
    String? stoppedBy;
    try {
      while (true) {
        final rows = _database.select(
          'SELECT * FROM queue ORDER BY seq LIMIT 1',
        );
        if (rows.isEmpty) break;
        final action = _actionFromRow(rows.first);
        try {
          await _config.transport.postJson('$_appPath/actions', {
            'bindingKey': action.bindingKey,
            'event': action.event,
            'values': action.values,
            'answers': action.answers,
            'requestId': action.id,
          });
          _database.execute('DELETE FROM queue WHERE id = ?', [action.id]);
          replayed++;
        } on OfflineTransportException catch (error) {
          _database.execute(
            'UPDATE queue SET attempts = attempts + 1 WHERE id = ?',
            [action.id],
          );
          if (error.isTransient) {
            stoppedBy = error.message;
            break; // order preserved; retry when online/refreshed
          }
          final failure = FailedAction(
            action: action,
            code: error.code ?? 'rejected',
            message: '${error.message}${_failureReasonSuffix ?? ''}',
            failedAt: DateTime.now(),
          );
          _database.execute('BEGIN');
          try {
            _database.execute(
              'INSERT INTO failed(id, binding_key, event, values_json, answers_json, '
              'queued_at, attempts, code, message, failed_at) '
              'VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              [
                action.id,
                action.bindingKey,
                action.event,
                jsonEncode(action.values),
                jsonEncode(action.answers),
                action.queuedAt.millisecondsSinceEpoch,
                action.attempts + 1,
                failure.code,
                failure.message,
                failure.failedAt.millisecondsSinceEpoch,
              ],
            );
            _database.execute('DELETE FROM queue WHERE id = ?', [action.id]);
            _database.execute('COMMIT');
          } catch (_) {
            _database.execute('ROLLBACK');
            rethrow;
          }
          failed.add(failure);
        }
      }
      if (stoppedBy == null) {
        _setMeta('lastSyncAt', '${DateTime.now().millisecondsSinceEpoch}');
      }
      final remaining =
          _database.select('SELECT COUNT(*) AS n FROM queue').first['n'] as int;
      _emit(
        stoppedBy == null ? SyncState.idle : SyncState.offline,
        lastError: stoppedBy,
      );
      return SyncReport(
        replayed: replayed,
        failed: failed,
        remaining: remaining,
        stoppedBy: stoppedBy,
      );
    } finally {
      _syncing = false;
    }
  }

  @override
  Future<void> clearAll() async {
    _database.execute(
      'DELETE FROM cache; DELETE FROM queue; DELETE FROM failed; DELETE FROM meta',
    );
    _emit(SyncState.idle);
  }

  @override
  Future<void> close() async {
    await _statusController.close();
    _database.dispose();
  }
}
