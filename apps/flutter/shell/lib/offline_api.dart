// The GO Publish offline package public API, mirrored exactly from
// apps/flutter_offline/lib/flutter_offline.dart (branch
// go-publish/offline) so the shell compiles and tests on this branch,
// where that package does not exist in the working tree.
//
// Integration when the branches merge: add to shell/pubspec.yaml
//   flutter_offline:
//     path: ../../flutter_offline
// (a path reference, not an edit outside apps/flutter), delete this
// mirror, import package:flutter_offline/flutter_offline.dart, and
// open the store with openOfflineStore(OfflineConfig(...)) - the
// class and method names below are identical, so shell code does not
// change. Until then the host injects an OfflineStore (tests use a
// fake implementing this API); the shell itself builds no SQLite
// cache or queue.
//
// Server truth the package documents: POST .../pages/{page}/data,
// POST .../data/query, POST .../actions replay in queue order with a
// stable requestId; POST .../sync answers unavailable. Only
// server-returned (permitted) data is cached; the session token is
// never stored by the package, the shell injects OfflineTransport.

/// One HTTP call the shell performs for the offline package (adds
/// auth). Returns the decoded JSON body; throws
/// [OfflineTransportException] for network failure or a non-2xx
/// server error body.
abstract class OfflineTransport {
  Future<Map<String, Object?>> postJson(String path, Map<String, Object?> body);

  /// GET JSON (layout). Shell implements with auth + ETag handling:
  /// return the body on 200, throw OfflineTransportException with
  /// statusCode 304 when unchanged. (Mirrored from flutter_offline;
  /// default matches the package.)
  Future<Map<String, Object?>> getJson(String path) =>
      throw UnimplementedError('transport must implement getJson');
}

class OfflineTransportException implements Exception {
  OfflineTransportException(this.message, {this.statusCode, this.code});

  final String message;
  final int? statusCode;
  final String? code;

  bool get isTransient =>
      statusCode == null ||
      statusCode! >= 500 ||
      code == 'session-invalid' ||
      code == 'session-expired' ||
      code == 'unavailable';

  @override
  String toString() => 'OfflineTransportException($statusCode $code: $message)';
}

class CachedData {
  const CachedData({
    required this.key,
    required this.body,
    required this.fetchedAt,
    this.version,
  });

  final String key;
  final Map<String, Object?> body;
  final DateTime fetchedAt;
  final int? version;
}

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

  final String id;
  final String bindingKey;
  final String event;
  final Map<String, Object?> values;
  final Map<String, Object?> answers;
  final DateTime queuedAt;
  final int attempts;
}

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

class SyncReport {
  const SyncReport({
    required this.replayed,
    required this.failed,
    required this.remaining,
    this.stoppedBy,
  });

  final int replayed;
  final List<FailedAction> failed;
  final int remaining;
  final String? stoppedBy;
}

class OfflineConfig {
  const OfflineConfig({
    required this.databasePath,
    required this.appApiName,
    required this.transport,
    this.encryptionKey,
    this.allowPlaintextForTests = false,
  });

  final String databasePath;
  final String appApiName;
  final OfflineTransport transport;
  final Future<String> Function()? encryptionKey;
  final bool allowPlaintextForTests;
}

typedef OpenOfflineStore = Future<OfflineStore> Function(OfflineConfig config);

/// The offline store the shell calls. See the package README for the
/// exact semantics of each method; signatures match it one for one.
abstract interface class OfflineStore {
  Future<CachedData> fetchAndCachePageData(
    String page, {
    Map<String, Object?> values = const {},
  });

  Future<CachedData?> readCachedPageData(String page);

  /// Fetch ui.json layout online and cache it; returns the fresh
  /// body. A version change clears the whole cache first. A 304
  /// from the transport returns the cached layout unchanged.
  Future<CachedData> fetchAndCacheLayout();

  /// Cached ui.json layout, or null when never fetched.
  Future<CachedData?> readCachedLayout();

  Future<CachedData> fetchAndCacheQuery(
    String queryId, {
    Map<String, Object?> values = const {},
  });

  Future<CachedData?> readCachedQuery(String queryId);

  Future<QueuedAction> enqueueAction({
    required String bindingKey,
    String event = 'click',
    Map<String, Object?> values = const {},
    Map<String, Object?> answers = const {},
  });

  Future<List<QueuedAction>> queuedActions();

  Future<List<FailedAction>> failedActions();

  Future<void> dismissFailedAction(String id);

  Future<SyncReport> syncNow();

  SyncStatus get status;
  Stream<SyncStatus> get statusChanges;

  Future<bool> noteServerState({
    int? appVersion,
    String? permissionsFingerprint,
  });

  Future<void> clearAll();

  Future<void> close();
}
