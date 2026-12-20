/// GO Publish offline package (public API — implementation follows
/// owner approval of this shape).
///
/// Server truth (Agent 2, apps/go-runtime/engine/http.go):
/// - `POST /api/go/apps/{app}/pages/{page}/data` {values}
///   -> {page, version, data, onDemand, aggregateOnDemand}
/// - `POST /api/go/apps/{app}/data/query` {queryId, values} -> result
/// - `POST /api/go/apps/{app}/actions`
///   {bindingKey, event, values, answers, requestId} -> ActionResult
/// - `POST /api/go/apps/{app}/sync` -> 501 unavailable; the endpoint
///   itself says queued actions replay through the actions endpoint.
///   So replay = actions endpoint, in queue order, stable requestId
///   per queued action (server request-id dedupe makes retry safe).
/// - Errors: {error: {code, message, field}} with code conflict /
///   validation / permission-denied / session-* / unavailable.
///
/// Only data the server returned for this session is cached, so the
/// cache holds exactly what the user is permitted to see. The session
/// token is never stored by this package; the shell supplies it per
/// call through [OfflineTransport].
library;

export 'src/sqlite_offline_store.dart' show openOfflineStore;

/// One HTTP call the shell performs for this package (adds auth).
/// Returns the decoded JSON body; throws [OfflineTransportException]
/// for network failure or a non-2xx server error body.
abstract class OfflineTransport {
  Future<Map<String, Object?>> postJson(String path, Map<String, Object?> body);

  /// GET JSON (layout). Shell implements with auth + ETag handling:
  /// return the body on 200, throw OfflineTransportException with
  /// statusCode 304 when unchanged.
  Future<Map<String, Object?>> getJson(String path) =>
      throw UnimplementedError('transport must implement getJson');
}

class OfflineTransportException implements Exception {
  OfflineTransportException(this.message, {this.statusCode, this.code});

  final String message;

  /// HTTP status when the server answered; null on network failure.
  final int? statusCode;

  /// Server error code (conflict, validation, ...) when present.
  final String? code;

  /// Retry later without changing order: network failure, 5xx, or
  /// session expiry (shell refreshes the token, then syncs again).
  bool get isTransient =>
      statusCode == null ||
      statusCode! >= 500 ||
      code == 'session-invalid' ||
      code == 'session-expired' ||
      code == 'unavailable';

  @override
  String toString() => 'OfflineTransportException($statusCode $code: $message)';
}

/// A cached server response, with when it was fetched.
class CachedData {
  const CachedData({
    required this.key,
    required this.body,
    required this.fetchedAt,
    this.version,
  });

  /// Cache key: `page:<page>` or `query:<queryId>`.
  final String key;

  /// Exact JSON body the server returned.
  final Map<String, Object?> body;

  final DateTime fetchedAt;

  /// Published app version the data belongs to, when the server sent it.
  final int? version;
}

/// One action queued while offline (actions-endpoint body).
class QueuedAction {
  const QueuedAction({
    required this.id,
    required this.bindingKey,
    this.event = 'click',
    this.values = const {},
    this.answers = const {},
    required this.queuedAt,
    this.attempts = 0,
  });

  /// Stable id, also sent as requestId on every replay attempt.
  final String id;
  final String bindingKey;
  final String event;
  final Map<String, Object?> values;
  final Map<String, Object?> answers;
  final DateTime queuedAt;
  final int attempts;
}

/// An action the server rejected permanently (conflict / validation /
/// permission). Kept for the shell to show; never replayed again
/// unless the shell re-queues it.
class FailedAction {
  const FailedAction({
    required this.action,
    required this.code,
    required this.message,
    required this.failedAt,
  });

  final QueuedAction action;
  final String code;
  final String message;
  final DateTime failedAt;
}

enum SyncState { idle, syncing, offline, blocked }

class SyncStatus {
  const SyncStatus({
    required this.state,
    required this.queuedCount,
    required this.failedCount,
    this.lastSyncAt,
    this.lastError,
  });

  final SyncState state;
  final int queuedCount;
  final int failedCount;
  final DateTime? lastSyncAt;
  final String? lastError;
}

/// Result of one [OfflineStore.syncNow] pass.
class SyncReport {
  const SyncReport({
    required this.replayed,
    required this.failed,
    required this.remaining,
    this.stoppedBy,
  });

  /// Actions accepted by the server, in order.
  final int replayed;

  /// Actions moved to the failed list this pass.
  final List<FailedAction> failed;

  /// Actions still queued (transient stop keeps order).
  final int remaining;

  /// Why replay stopped early (transient error), if it did.
  final String? stoppedBy;
}

/// How the shell opens a store. One store per tenant app + user;
/// [databasePath] is a file the shell owns (app documents dir).
class OfflineConfig {
  const OfflineConfig({
    required this.databasePath,
    required this.appApiName,
    required this.transport,
    this.encryptionKey,
    this.allowPlaintextForTests = false,
  });

  final String databasePath;

  /// App api name used in /api/go/apps/{app}/... paths.
  final String appApiName;

  final OfflineTransport transport;

  /// SQLCipher key from platform secure storage, supplied by the
  /// shell (never stored by this package). The database is opened
  /// with `PRAGMA key`; the shell ships SQLCipher via
  /// sqlcipher_flutter_libs and points the sqlite3 loader at it.
  /// Production fails closed: no key, or a native library without
  /// SQLCipher, refuses to open.
  final Future<String> Function()? encryptionKey;

  /// Tests/dev only: allow plain SQLite without encryption.
  /// Never set in production.
  final bool allowPlaintextForTests;
}

/// Open (creating if needed) the SQLite-backed store.
/// Implemented in src/sqlite_offline_store.dart, exported here.
typedef OpenOfflineStore = Future<OfflineStore> Function(OfflineConfig config);

/// The offline store the shell calls.
abstract interface class OfflineStore {
  /// Fetch page data online and cache it; returns the fresh body.
  /// Throws [OfflineTransportException] when offline — the shell then
  /// falls back to [readCachedPageData].
  Future<CachedData> fetchAndCachePageData(
    String page, {
    Map<String, Object?> values = const {},
  });

  /// Cached page data, or null when never fetched.
  Future<CachedData?> readCachedPageData(String page);

  /// Fetch ui.json layout online and cache it; returns the fresh
  /// body. A version change clears the whole cache first (page data
  /// included), then the new layout is stored. Throws
  /// [OfflineTransportException] when offline — shell falls back to
  /// [readCachedLayout]. A 304 from the transport returns the
  /// cached layout unchanged.
  Future<CachedData> fetchAndCacheLayout();

  /// Cached ui.json layout, or null when never fetched.
  Future<CachedData?> readCachedLayout();

  /// Fetch one shared query online and cache it by query id.
  Future<CachedData> fetchAndCacheQuery(
    String queryId, {
    Map<String, Object?> values = const {},
  });

  /// Cached query result, or null when never fetched.
  Future<CachedData?> readCachedQuery(String queryId);

  /// Queue an action for replay; returns it with its stable id.
  /// Order is insertion order, preserved across restarts.
  Future<QueuedAction> enqueueAction({
    required String bindingKey,
    String event = 'click',
    Map<String, Object?> values = const {},
    Map<String, Object?> answers = const {},
  });

  /// Queued actions in replay order.
  Future<List<QueuedAction>> queuedActions();

  /// Permanently rejected actions, oldest first.
  Future<List<FailedAction>> failedActions();

  /// Drop a failed action after the shell has shown it.
  Future<void> dismissFailedAction(String id);

  /// Replay the queue in order through the actions endpoint.
  /// Success deletes the row; permanent rejection (conflict /
  /// validation / permission) moves it to failed and replay
  /// continues; transient failure stops the pass, order preserved.
  Future<SyncReport> syncNow();

  /// Current status, and a stream of every change.
  SyncStatus get status;
  Stream<SyncStatus> get statusChanges;

  /// Server told the shell the published version and/or the user's
  /// permissions fingerprint. If either changed since the cache was
  /// written, the cache is cleared (queue is kept; replay still
  /// validates server-side). Returns true when the cache was cleared.
  /// Also applied automatically when a fetched body carries
  /// `version` / `permissionsVersion` / `permissionsHash`.
  Future<bool> noteServerState({
    int? appVersion,
    String? permissionsFingerprint,
  });

  /// Wipe cache + queue (sign-out / tenant switch).
  Future<void> clearAll();

  Future<void> close();
}
