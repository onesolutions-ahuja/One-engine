package engine

import (
	"context"
	"fmt"
	"log"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// querier is the only database surface the engine uses. Every call is
// a prepared statement with bound parameters; identifiers (table and
// column names) only ever come from validated platform metadata,
// never from client input.
type querier interface {
	query(ctx context.Context, sql string, args ...any) ([]map[string]any, error)
	exec(ctx context.Context, sql string, args ...any) (int64, error)
	transaction(ctx context.Context, run func(tx querier) error) error
}

type postgresStore struct {
	pool *pgxpool.Pool
}

func openPostgres(ctx context.Context, databaseURL string) (*postgresStore, error) {
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("database url: %w", err)
	}
	// One shared pool for every tenant; tenant isolation is in the
	// queries (tenant_id predicate from the session), as today.
	// The driver's own size is 4 on a small server, too few for a page.
	if !strings.Contains(databaseURL, "pool_max_conns") {
		config.MaxConns = 12
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return &postgresStore{pool: pool}, nil
}

func (store *postgresStore) close() { store.pool.Close() }

// sanitizePostgresArgs strips NUL bytes from text parameters.
// Postgres text cannot contain \x00: binding one fails the whole
// statement with "invalid byte sequence for encoding UTF8: 0x00"
// (a 500 for what is usually a stray control character in a page
// value or formula result). Stripping keeps the query running with
// the value the user effectively typed; every strip is logged with
// the parameter position, never the value. []byte is left alone:
// pgx binds it as bytea, where NUL is legitimate binary data.
func sanitizePostgresArgs(args []any) []any {
	cleaned := args
	copied := false
	for index, arg := range args {
		value, stripped := stripNULValue(arg)
		if stripped == 0 {
			continue
		}
		if !copied {
			cleaned = append([]any{}, args...)
			copied = true
		}
		cleaned[index] = value
		log.Printf("go-runtime: stripped %d NUL byte(s) from Postgres parameter $%d (text parameters cannot contain \\x00)",
			stripped, index+1)
	}
	return cleaned
}

func stripNULValue(value any) (any, int) {
	switch typed := value.(type) {
	case string:
		count := strings.Count(typed, "\x00")
		if count == 0 {
			return value, 0
		}
		return strings.ReplaceAll(typed, "\x00", ""), count
	case []string:
		total := 0
		cleaned := typed
		for index, item := range typed {
			count := strings.Count(item, "\x00")
			if count == 0 {
				continue
			}
			if total == 0 {
				cleaned = append([]string{}, typed...)
			}
			cleaned[index] = strings.ReplaceAll(item, "\x00", "")
			total += count
		}
		return cleaned, total
	case []any:
		total := 0
		cleaned := typed
		for index, item := range typed {
			replacement, count := stripNULValue(item)
			if count == 0 {
				continue
			}
			if total == 0 {
				cleaned = append([]any{}, typed...)
			}
			cleaned[index] = replacement
			total += count
		}
		return cleaned, total
	case map[string]any:
		total := 0
		cleaned := typed
		for key, item := range typed {
			replacement, count := stripNULValue(item)
			if count == 0 {
				continue
			}
			if total == 0 {
				cleaned = make(map[string]any, len(typed))
				for existingKey, existing := range typed {
					cleaned[existingKey] = existing
				}
			}
			cleaned[key] = replacement
			total += count
		}
		return cleaned, total
	default:
		return value, 0
	}
}

func (store *postgresStore) query(ctx context.Context, sql string, args ...any) ([]map[string]any, error) {
	rows, err := store.pool.Query(ctx, sql, sanitizePostgresArgs(args)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRows(rows)
}

func (store *postgresStore) exec(ctx context.Context, sql string, args ...any) (int64, error) {
	tag, err := store.pool.Exec(ctx, sql, sanitizePostgresArgs(args)...)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func (store *postgresStore) transaction(ctx context.Context, run func(tx querier) error) error {
	tx, err := store.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	open := &postgresTx{tx: tx, checks: &commitChecks{}}
	if err := run(open); err != nil {
		return err
	}
	for _, check := range open.checks.list {
		if err := check(ctx, open); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// commitChecks is what must be true at the end of a whole action, not after
// its first step: asked just before the outer transaction commits.
type commitChecks struct {
	list []func(ctx context.Context, tx querier) error
}

type postgresTx struct {
	tx     pgx.Tx
	checks *commitChecks
}

func beforeCommit(database querier, check func(ctx context.Context, tx querier) error) error {
	open, ok := database.(*postgresTx)
	if !ok || open.checks == nil {
		return &Error{Code: CodeUnavailable, Message: "This check needs an open transaction"}
	}
	open.checks.list = append(open.checks.list, check)
	return nil
}

func (tx *postgresTx) query(ctx context.Context, sql string, args ...any) ([]map[string]any, error) {
	rows, err := tx.tx.Query(ctx, sql, sanitizePostgresArgs(args)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRows(rows)
}

func (tx *postgresTx) exec(ctx context.Context, sql string, args ...any) (int64, error) {
	tag, err := tx.tx.Exec(ctx, sql, sanitizePostgresArgs(args)...)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// transaction inside a transaction is a savepoint, matching the
// runtime's nested transaction behaviour.
func (tx *postgresTx) transaction(ctx context.Context, run func(inner querier) error) error {
	savepoint, err := tx.tx.Begin(ctx)
	if err != nil {
		return err
	}
	defer savepoint.Rollback(ctx)
	if err := run(&postgresTx{tx: savepoint, checks: tx.checks}); err != nil {
		return err
	}
	return savepoint.Commit(ctx)
}

func scanRows(rows pgx.Rows) ([]map[string]any, error) {
	fields := rows.FieldDescriptions()
	var result []map[string]any
	for rows.Next() {
		values, err := rows.Values()
		if err != nil {
			return nil, err
		}
		row := make(map[string]any, len(fields))
		for index, field := range fields {
			row[field.Name] = normalizeDatabaseValue(values[index])
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

// normalizeDatabaseValue turns driver types into the plain values the
// rest of the engine (and JSON responses) use.
func normalizeDatabaseValue(value any) any {
	switch typed := value.(type) {
	case []byte:
		return typed
	case [16]byte: // uuid
		return formatUUID(typed)
	case pgtype.Numeric: // numeric columns and aggregates
		if typed.Valid {
			if number, err := typed.Float64Value(); err == nil && number.Valid {
				return number.Float64
			}
		}
		return nil
	default:
		return value
	}
}

func formatUUID(bytes [16]byte) string {
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		bytes[0:4], bytes[4:6], bytes[6:8], bytes[8:10], bytes[10:16])
}

// row helpers: database rows arrive as maps; these read them without
// panicking on a missing or null column.

func rowString(row map[string]any, column string) string {
	if value, ok := row[column].(string); ok {
		return value
	}
	return ""
}

func rowBool(row map[string]any, column string) bool {
	value, _ := row[column].(bool)
	return value
}

func rowInt(row map[string]any, column string) int64 {
	switch value := row[column].(type) {
	case int64:
		return value
	case int32:
		return int64(value)
	case int:
		return int64(value)
	case float64:
		return int64(value)
	default:
		return 0
	}
}
