package engine

import (
	"context"
	"encoding/json"
	"sync"
)

// Request-scoped shared-query reuse (step 2). One HTTP request — a
// page data load or one action execution — carries one cache in its
// context. A shared query (data.json q<n>) executed once in that
// request is reused by later reads carrying the same sharedQueryId:
// preload populates, GETRECORD/FOREACH/TABLE/aggregate steps reuse.
// Any record write in the same request invalidates the whole cache,
// so a read after a write never sees pre-write rows.
//
// The cache key is tenant + user + shared query id + the evaluated
// filter/criteria, so the same q<n> with different page values is a
// different entry and one tenant/user can never read another's rows.
// A cached page serves a later read when it holds the complete set
// (Total <= rows held) or at least the rows that read asked for;
// converter field merging makes the cached fields a superset.

type requestCacheContextKey struct{}

type requestCache struct {
	mu         sync.Mutex
	queries    map[string]QueryResult
	aggregates map[string]float64
	// writtenObjects collects objects written in this request,
	// for changed-data refresh after an action.
	writtenObjects map[string]bool
	// written: each record saved or removed, in order.
	written []WrittenRecord
	// pageValues: the page's values as this request's action left them.
	pageValues map[string]Value
	// company: the tenant's own details, read once in this request.
	company map[string]Value
	hits    int
	misses  int
}

// withRequestCache returns a context carrying a request cache,
// reusing the one already present so nested calls share it.
func withRequestCache(ctx context.Context) context.Context {
	if _, ok := ctx.Value(requestCacheContextKey{}).(*requestCache); ok {
		return ctx
	}
	return context.WithValue(ctx, requestCacheContextKey{}, &requestCache{
		queries:    map[string]QueryResult{},
		aggregates: map[string]float64{},
	})
}

func requestCacheFrom(ctx context.Context) *requestCache {
	cache, _ := ctx.Value(requestCacheContextKey{}).(*requestCache)
	return cache
}

// invalidateRequestCache drops every cached read after a write.
func invalidateRequestCache(ctx context.Context) {
	cache := requestCacheFrom(ctx)
	if cache == nil {
		return
	}
	cache.mu.Lock()
	cache.queries = map[string]QueryResult{}
	cache.aggregates = map[string]float64{}
	cache.mu.Unlock()
}

func sharedQueryCacheKey(session Session, query Query) string {
	return session.tenantID + "/" + session.userID + "/" + query.ID + "|" +
		query.Object + "|" + filterFingerprint(query.Filter) + "|" + query.Search
}

func sharedAggregateCacheKey(session Session, query AggregateQuery) string {
	// Not the ID: the page and its formulas ask for the same total.
	same := make([]Criterion, len(query.Criteria))
	copy(same, query.Criteria)
	for index := range same {
		if len(same[index].RelationshipPath) == 0 {
			same[index].RelationshipPath = nil
		}
	}
	criteria, _ := json.Marshal(same)
	return session.tenantID + "/" + session.userID + "|" +
		query.Object + "|" + string(query.Function) + "|" +
		query.ValueField.Field + "|" + string(criteria)
}

func cloneQueryResult(result QueryResult) QueryResult {
	records := make([]Record, len(result.Records))
	for index, record := range result.Records {
		records[index] = cloneRecord(record)
	}
	result.Records = records
	return result
}

// lookup returns a cached result sliced to the requested page when
// the cached rows cover it.
func (cache *requestCache) lookup(key string, query Query) (QueryResult, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	cached, ok := cache.queries[key]
	if !ok {
		cache.misses++
		return QueryResult{}, false
	}
	limit := clampLimit(query.Limit)
	complete := cached.Total <= int64(len(cached.Records))
	if !complete && query.Offset+limit > len(cached.Records) {
		cache.misses++
		return QueryResult{}, false
	}
	cache.hits++
	result := cloneQueryResult(cached)
	if query.Offset > 0 {
		if query.Offset >= len(result.Records) {
			result.Records = []Record{}
		} else {
			result.Records = result.Records[query.Offset:]
		}
	}
	if len(result.Records) > limit {
		result.Records = result.Records[:limit]
	}
	return result, true
}

func (cache *requestCache) store(key string, result QueryResult) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if existing, ok := cache.queries[key]; ok && len(existing.Records) >= len(result.Records) {
		return
	}
	cache.queries[key] = cloneQueryResult(result)
}

func (cache *requestCache) lookupAggregate(key string) (float64, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	value, ok := cache.aggregates[key]
	if ok {
		cache.hits++
	} else {
		cache.misses++
	}
	return value, ok
}

func (cache *requestCache) storeAggregate(key string, value float64) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	cache.aggregates[key] = value
}

// stats reports cache hits/misses for tests and diagnostics.
func (cache *requestCache) stats() (hits, misses int) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	return cache.hits, cache.misses
}
