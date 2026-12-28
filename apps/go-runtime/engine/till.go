package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// The till: this same server on the device itself, over its own Postgres.
// Every page, list, total and button is answered from that database, so it is
// as quick with the internet as without. In the background it takes what
// changed on the platform and sends what was saved here (tillsync.go).
//
// Its own database user must be a superuser of that small database: a copied
// row must not start the rules that made it, a second time.

const tillTablesDDL = `
CREATE TABLE IF NOT EXISTS till_state (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS till_outbox (
  record_id uuid PRIMARY KEY,
  object_api text NOT NULL,
  seq bigserial,
  save_id bigint NOT NULL,
  created boolean NOT NULL,
  base jsonb
);
CREATE INDEX IF NOT EXISTS till_outbox_order ON till_outbox (seq);
CREATE TABLE IF NOT EXISTS till_push (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigserial,
  records jsonb NOT NULL,
  record_ids uuid[] NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS till_push_order ON till_push (seq);
CREATE INDEX IF NOT EXISTS till_push_records ON till_push USING gin (record_ids)`

// till_note keeps, for every record saved here, how it was before: only the
// difference is sent. Rows copied from the platform do not come by here.
const tillNoteFunction = `
CREATE OR REPLACE FUNCTION till_note() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO till_outbox (record_id, object_api, save_id, created, base)
 SELECT NEW.id, r.object_api, txid_current(), TG_OP = 'INSERT', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END
 FROM md_records r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.id
 ON CONFLICT (record_id) DO UPDATE SET object_api = EXCLUDED.object_api;
 RETURN NULL;
END $$`

// TillConfig: where the platform is, and this till's own key.
type TillConfig struct {
	Platform string
	Token    string
	App      string // the app this till runs (from pairing)
	Every    time.Duration
	Client   *http.Client
}

type tillSync struct {
	config   TillConfig
	core     *engineCore
	database *postgresStore
	mu       sync.Mutex // one round at a time
	columns  map[string][]string
	schemaAt time.Time // when the schema was last compared; zero: do it now

	stateMu sync.Mutex
	state   TillStatus

	// Updates (tillupdate.go): where versions are kept, how the server takes one.
	root            string
	reload          func() error
	checkApps       chan struct{}
	waitingVersions int
	tenant          string
	unknownTokens   sync.Map // sign-ins the platform does not know, not asked again for a while
	tillRecord      string   // the Named Device this till is (from the platform)
	tellMu          sync.Mutex
	tellSaid        string       // the last trouble with it, logged once
	setupAt         time.Time    // the shop's set-up last changed: answers kept before it are asked again
	stamp           string       // TillStatus.Stamp
	freshening      sync.Map     // kept answers being asked again now
	updateNow       bool         // someone at the till asked for the new version now
	forward         http.Handler // calls that go on to the platform (tillproxy.go)
	ahead           aheadTables  // changed here, not taken from the platform yet (tilllater.go)
	changed         atomic.Bool  // the set-up was changed through this till a moment ago (changeThere)
	remoteTold      tillRemote   // what the platform has of this till's remote control
	lockRead        time.Time    // when the app's sign-in time was last read (lockAfter)
	lockSeconds     int64
}

// TillStatus is what the till's own screen may show.
type TillStatus struct {
	Till      bool   `json:"till"`
	Ready     bool   `json:"ready"`         // it has everything it needs to work
	Paired    bool   `json:"paired"`        // it has its key
	App       string `json:"app,omitempty"` // the app it runs
	Online    bool   `json:"online"`        // the last round reached the platform
	Blocked   bool   `json:"blocked"`       // the platform refuses this till
	Waiting   int    `json:"waiting"`       // saves not sent yet
	Attention int    `json:"attention"`     // saves the platform refused
	// Getting: how much of the app is here, in percent, while the till has none to open yet.
	Getting     int `json:"getting,omitempty"`
	NewVersions int `json:"newVersions"` // downloaded, waiting for the update time (or updates are off)
	Switched    int `json:"switched"`    // versions taken since the server started
	// Stamp: which program and versions run now; the window opens again when it changes.
	Stamp      string     `json:"stamp,omitempty"`
	Restarting bool       `json:"restarting,omitempty"` // a new program starts in a moment: the window waits
	LastSync   *time.Time `json:"lastSync,omitempty"`
	Error      string     `json:"error,omitempty"`
	Remote     bool       `json:"remote"`           // someone sees this screen from elsewhere now
	Window     string     `json:"window,omitempty"` // the till window that belongs to this program
	// LockAfterSeconds: App Studio's "Sign-in expires after" of this app. Untouched
	// that long, the app asks for the PIN again; 0 is never.
	LockAfterSeconds int64 `json:"lockAfterSeconds"`
}

// StartTill keeps this server's database the same as the platform's, for as
// long as ctx lasts.
func (server *Server) StartTill(ctx context.Context, config TillConfig) error {
	if server.database == nil {
		return errors.New("a till needs its own database")
	}
	if config.Every <= 0 {
		config.Every = time.Second
	}
	if config.Client == nil {
		config.Client = &http.Client{Timeout: 2 * time.Minute, Transport: tillTransport()}
	}
	config.Platform = strings.TrimRight(config.Platform, "/")
	till := &tillSync{config: config, core: server.core, database: server.database, state: TillStatus{Till: true, Paired: true, App: config.App},
		root: server.loader.root, reload: server.Reload, checkApps: make(chan struct{}, 1)}
	if err := till.prepare(ctx); err != nil {
		return err
	}
	till.takeStartVersions(ctx)
	till.stampVersions()
	server.till = till
	server.core.ownTill = till.thisTill
	server.core.till = till
	// Rights are kept until they change (permissions.go): hear of it from the start.
	server.core.live.listen(server.database, server.core.pollerStop)
	go till.run(ctx)
	go till.updateLoop(ctx)
	return nil
}

// tillSafety: even with nothing told, a round runs this often (a field added
// in Object Manager says nothing on the line).
const tillSafety = time.Minute

// testClock is set by the tests' build only (-ldflags -X): what waits a minute waits a few seconds.
var testClock string

func tillEvery(usual time.Duration) time.Duration {
	if testClock != "" {
		return min(usual, 5*time.Second)
	}
	return usual
}

// run: a round, then wait for the platform to say something changed, or for
// a save on this till; then a round again. With no internet, it tries again
// after a few seconds, longer and longer up to 8.
func (till *tillSync) run(ctx context.Context) {
	local := make(chan struct{}, 1)
	go till.listenHere(ctx, local)
	var since int64
	said, backoff := "", till.config.Every
	for ctx.Err() == nil {
		err := till.Round(ctx)
		if err != nil {
			if err.Error() != said { // once, not every few seconds for a month
				said = err.Error()
				log.Printf("till: sync: %s", said)
			}
			select {
			case <-ctx.Done():
			case <-local:
			case <-time.After(backoff):
			}
			backoff = min(backoff*2, 8*time.Second)
			continue
		}
		said, backoff = "", till.config.Every
		waitCtx, stop := context.WithTimeout(ctx, tillEvery(tillSafety))
		told := make(chan int64, 1)
		go func() {
			var answer struct {
				Number int64 `json:"number"`
			}
			if till.ask(waitCtx, "wait", map[string]int64{"since": since}, &answer) == nil {
				told <- answer.Number
			} else {
				told <- -1
			}
		}()
		select {
		case number := <-told:
			if number > 0 {
				since = number
			} else if number < 0 && ctx.Err() == nil {
				select { // the line broke: a short rest, not a busy loop
				case <-ctx.Done():
				case <-local:
				case <-time.After(till.config.Every):
				}
			}
		case <-local:
		case <-waitCtx.Done():
		}
		stop()
	}
}

// listenHere: a save on this till sends it straight away.
func (till *tillSync) listenHere(ctx context.Context, wake chan<- struct{}) {
	for ctx.Err() == nil {
		_ = till.database.listen(ctx, "md_live_changes", func() {}, func(string) {
			select {
			case wake <- struct{}{}:
			default:
			}
		})
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

func (server *Server) handleTillStatus(writer http.ResponseWriter, request *http.Request) {
	if server.till == nil && server.pairing != nil {
		writeJSON(writer, http.StatusOK, server.pairing.status())
		return
	}
	if server.till == nil {
		writeJSON(writer, http.StatusOK, TillStatus{})
		return
	}
	status := server.till.status()
	status.Remote = remoteConnected()
	status.LockAfterSeconds = server.till.lockAfter(request.Context())
	writeJSON(writer, http.StatusOK, status)
}

func (till *tillSync) status() TillStatus {
	till.stateMu.Lock()
	defer till.stateMu.Unlock()
	state := till.state
	state.Window = tillWindowStamp()
	state.Stamp = till.stamp
	return state
}

func (till *tillSync) prepare(ctx context.Context) error {
	for _, statement := range append(strings.Split(tillTablesDDL, ";"), tillNoteFunction, tillAnswersDDL, tillTellDDL) {
		if _, err := till.database.exec(ctx, statement); err != nil {
			return err
		}
	}
	super, err := till.database.query(ctx, `SELECT usesuper AS yes FROM pg_user WHERE usename = current_user`)
	if err != nil {
		return err
	}
	if len(super) == 0 || !rowBool(super[0], "yes") {
		return errors.New("the till's database user must be a superuser of its own database")
	}
	var ready bool
	if _, err := till.load(ctx, "ready", &ready); err != nil {
		return err
	}
	till.state.Ready = ready
	_, _ = till.load(ctx, "setupAt", &till.setupAt)
	var record string
	if found, _ := till.load(ctx, "till", &record); found {
		till.tillRecord = record
	}
	return nil
}

// lockAfter: how long this till's app may stand untouched before it asks for the
// PIN: App Studio's sign-in time of the app, from the till's own copy. 0: never.
func (till *tillSync) lockAfter(ctx context.Context) int64 {
	till.stateMu.Lock()
	seconds, fresh := till.lockSeconds, time.Since(till.lockRead) < tillEvery(15*time.Second)
	till.stateMu.Unlock()
	if fresh {
		return seconds
	}
	app := till.config.App
	if app == "" {
		app = "quidtill"
	}
	tenant := till.tenantID()
	if tenant == "" {
		return seconds
	}
	rows, err := till.database.query(ctx, `SELECT expires_after FROM md_app_sign_in_settings WHERE tenant_id = $1 AND lower(app_api) = lower($2)`, tenant, app)
	if err != nil {
		return seconds // as it was
	}
	expires := "1d" // the platform's own default
	if len(rows) > 0 {
		expires = rowString(rows[0], "expires_after")
	}
	seconds = appSignInSeconds[expires]
	if expires == "never" {
		seconds = 0
	}
	till.stateMu.Lock()
	till.lockSeconds, till.lockRead = seconds, time.Now()
	till.stateMu.Unlock()
	return seconds
}

// thisTill: the Named Device this till is; "" until the platform has said.
func (till *tillSync) thisTill() string {
	till.stateMu.Lock()
	defer till.stateMu.Unlock()
	return till.tillRecord
}

func (till *tillSync) load(ctx context.Context, key string, target any) (bool, error) {
	rows, err := till.database.query(ctx, `SELECT value::text AS value FROM till_state WHERE key = $1`, key)
	if err != nil || len(rows) == 0 {
		return false, err
	}
	return true, json.Unmarshal([]byte(rowString(rows[0], "value")), target)
}

func keepTillState(ctx context.Context, tx querier, key string, value any) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = tx.exec(ctx, `INSERT INTO till_state (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, string(encoded))
	return err
}

var (
	errTillBlocked   = errors.New("this till is blocked")
	errPlatformOlder = errors.New("the platform does not have this yet: it needs its update")
)

func (till *tillSync) ask(ctx context.Context, path string, body, answer any) error {
	encoded, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, till.config.Platform+"/api/go/till-sync/"+path, bytes.NewReader(encoded))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Till "+till.config.Token)
	request.Header.Set("Content-Type", "application/json")
	response, err := till.config.Client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusForbidden || response.StatusCode == http.StatusUnauthorized {
		return errTillBlocked
	}
	if response.StatusCode == http.StatusNotFound {
		return fmt.Errorf("%s: %w", path, errPlatformOlder)
	}
	if response.StatusCode != http.StatusOK {
		text, _ := io.ReadAll(io.LimitReader(response.Body, 500))
		return fmt.Errorf("%s: HTTP %d %s", path, response.StatusCode, text)
	}
	return json.NewDecoder(response.Body).Decode(answer)
}

// Round is one sync: what the till saved goes first, so what comes back
// already has it.
func (till *tillSync) Round(ctx context.Context) error {
	till.mu.Lock()
	defer till.mu.Unlock()
	err := till.round(ctx)
	waiting, attention, countErr := till.counts(ctx)
	till.stateMu.Lock()
	defer till.stateMu.Unlock()
	if countErr == nil {
		till.state.Waiting, till.state.Attention = waiting, attention
	}
	till.state.Blocked = errors.Is(err, errTillBlocked)
	till.state.Online = err == nil
	till.state.Error = ""
	if err != nil {
		till.state.Error = err.Error()
		return err
	}
	now := time.Now()
	till.state.LastSync, till.state.Ready = &now, true
	return nil
}

func (till *tillSync) counts(ctx context.Context) (waiting, attention int, err error) {
	rows, err := till.database.query(ctx, `
SELECT (SELECT count(DISTINCT save_id) FROM till_outbox) + (SELECT count(*) FROM till_push WHERE error IS NULL) AS waiting,
  (SELECT count(*) FROM till_push WHERE error IS NOT NULL) AS attention`)
	if err != nil {
		return 0, 0, err
	}
	return int(rowInt(rows[0], "waiting")), int(rowInt(rows[0], "attention")), nil
}

func (till *tillSync) round(ctx context.Context) error {
	if time.Since(till.schemaAt) > tillSchemaEvery {
		if err := till.takeSchema(ctx); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
		till.schemaAt = time.Now()
	}
	if err := till.takeSetup(ctx); err != nil {
		return fmt.Errorf("setup: %w", err)
	}
	// What is told waits its turn: it never holds up the sales.
	if err := till.tell(ctx); err != nil && err.Error() != till.tellSaid {
		till.tellSaid = err.Error()
		log.Printf("till: %v", err)
	}
	if err := till.send(ctx); err != nil {
		return fmt.Errorf("send: %w", err)
	}
	if err := till.takeRecords(ctx); err != nil {
		return fmt.Errorf("records: %w", err)
	}
	return nil
}

// ---- schema ----

// A row with a column this till does not have yet asks for it at once (put).
const tillSchemaEvery = time.Minute

func (till *tillSync) takeSchema(ctx context.Context) error {
	var known string
	if _, err := till.load(ctx, "schema", &known); err != nil {
		return err
	}
	var schema tillSchemaAnswer
	if err := till.ask(ctx, "schema", map[string]string{"hash": known}, &schema); err != nil {
		return err
	}
	if schema.Hash == known {
		return till.readColumns(ctx)
	}
	err := till.database.transaction(ctx, func(tx querier) error {
		if err := saleFirst(ctx, tx); err != nil {
			return err
		}
		// A function may name a table made further on, and the other way round.
		if _, err := tx.exec(ctx, "SET LOCAL check_function_bodies = off"); err != nil {
			return err
		}
		for _, name := range schema.Extensions {
			if _, err := tx.exec(ctx, fmt.Sprintf("CREATE EXTENSION IF NOT EXISTS %q", name)); err != nil {
				return err
			}
		}
		for _, name := range schema.Sequences {
			if _, err := tx.exec(ctx, fmt.Sprintf("CREATE SEQUENCE IF NOT EXISTS %q", name)); err != nil {
				return err
			}
		}
		// Those that need a table first are made after the tables.
		later := []schemaPart{}
		for _, function := range schema.Functions {
			if tx.transaction(ctx, func(try querier) error { _, err := try.exec(ctx, function.SQL); return err }) != nil {
				later = append(later, function)
			}
		}
		for _, table := range schema.Tables {
			if err := takeTable(ctx, tx, table); err != nil {
				return fmt.Errorf("%s: %w", table.Name, err)
			}
		}
		for _, function := range later {
			if _, err := tx.exec(ctx, function.SQL); err != nil {
				return fmt.Errorf("%s: %w", function.Name, err)
			}
		}
		for _, table := range schema.Tables {
			have, err := tableTriggers(ctx, tx, table.Name)
			if err != nil {
				return err
			}
			for _, trigger := range table.Triggers {
				if have[trigger.Name] == trigger.SQL {
					continue
				}
				if _, err := tx.exec(ctx, strings.Replace(trigger.SQL, "CREATE TRIGGER", "CREATE OR REPLACE TRIGGER", 1)); err != nil {
					return fmt.Errorf("%s: %w", trigger.Name, err)
				}
			}
			note := have["till_note"]
			if nativeTablePattern.MatchString(table.Name) && !(strings.HasPrefix(note, "CREATE TRIGGER till_note AFTER INSERT OR UPDATE ON ") && strings.HasSuffix(note, " FOR EACH ROW EXECUTE FUNCTION till_note()")) {
				if _, err := tx.exec(ctx, fmt.Sprintf(`CREATE OR REPLACE TRIGGER till_note AFTER INSERT OR UPDATE ON %q FOR EACH ROW EXECUTE FUNCTION till_note()`, table.Name)); err != nil {
					return err
				}
			}
		}
		return keepTillState(ctx, tx, "schema", schema.Hash)
	})
	if err != nil {
		return err
	}
	return till.readColumns(ctx)
}

// takeTable makes a table, or brings one up to date. Nothing is taken away:
// a column the platform dropped only stays empty here. What is there already is
// not made again: even CREATE INDEX IF NOT EXISTS waits for every sale in that
// table, and a till that sells all day would never find all its tables free at once.
func takeTable(ctx context.Context, tx querier, table schemaTable) error {
	columns := make([]string, len(table.Columns))
	for index, column := range table.Columns {
		columns[index] = fmt.Sprintf("%q %s", column.Name, column.SQL)
	}
	if _, err := tx.exec(ctx, fmt.Sprintf("CREATE TABLE IF NOT EXISTS %q (%s)", table.Name, strings.Join(columns, ", "))); err != nil {
		return err
	}
	rows, err := tx.query(ctx, `
SELECT 'column' AS kind, a.attname::text AS name, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a
WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped
UNION ALL SELECT 'constraint', c.conname::text, '' FROM pg_constraint c WHERE c.conrelid = to_regclass($1)
UNION ALL SELECT 'index', c.relname::text, '' FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass($1)`, table.Name)
	if err != nil {
		return err
	}
	have := map[string]string{}
	for _, row := range rows {
		have[rowString(row, "kind")+" "+rowString(row, "name")] = rowString(row, "type")
	}
	for _, column := range table.Columns {
		held, known := have["column "+column.Name]
		if !known {
			// Rows already here have no value for it yet: they come again with the setup or the records.
			if _, err := tx.exec(ctx, fmt.Sprintf("ALTER TABLE %q ADD COLUMN %q %s", table.Name, column.Name, column.SQL)); err != nil {
				return err
			}
			continue
		}
		if wanted := columnType(column.SQL); held != wanted {
			if _, err := tx.exec(ctx, fmt.Sprintf("ALTER TABLE %q ALTER COLUMN %q TYPE %s USING %q::text::%s", table.Name, column.Name, wanted, column.Name, wanted)); err != nil {
				return err
			}
		}
	}
	for _, constraint := range table.Constraints {
		if _, known := have["constraint "+constraint.Name]; !known {
			if _, err := tx.exec(ctx, fmt.Sprintf("ALTER TABLE %q ADD CONSTRAINT %q %s", table.Name, constraint.Name, constraint.SQL)); err != nil {
				return err
			}
		}
	}
	for _, index := range table.Indexes {
		if _, known := have["index "+index.Name]; known {
			continue
		}
		sql := strings.Replace(index.SQL, "INDEX ", "INDEX IF NOT EXISTS ", 1)
		if nativeTablePattern.MatchString(table.Name) {
			// A number used on two tills: the platform keeps one, the other waits here for a person.
			// Both rows are on this till until then, or nothing after it could come in. A save
			// made here is still refused when its value is taken (md_native_unique_check).
			sql = strings.Replace(sql, "CREATE UNIQUE INDEX", "CREATE INDEX", 1)
		}
		if _, err := tx.exec(ctx, sql); err != nil {
			return err
		}
	}
	return nil
}

// tableTriggers: the triggers a table has now, each written as the platform sends it.
func tableTriggers(ctx context.Context, tx querier, table string) (map[string]string, error) {
	rows, err := tx.query(ctx, "SELECT tgname::text AS name, replace(pg_get_triggerdef(oid), quote_ident(current_schema()) || '.', '') AS sql FROM pg_trigger WHERE tgrelid = to_regclass($1) AND NOT tgisinternal", table)
	have := map[string]string{}
	for _, row := range rows {
		have[rowString(row, "name")] = rowString(row, "sql")
	}
	return have, err
}

func columnType(sql string) string {
	for _, end := range []string{" NOT NULL", " GENERATED ", " DEFAULT "} {
		sql, _, _ = strings.Cut(sql, end)
	}
	return sql
}

func (till *tillSync) readColumns(ctx context.Context) error {
	rows, err := till.database.query(ctx, `
SELECT c.relname::text AS tab, a.attname::text AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
WHERE c.relkind = 'r' AND c.relnamespace = current_schema()::regnamespace AND c.relname LIKE 'md\_%'
  AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' ORDER BY c.relname, a.attnum`)
	till.columns = map[string][]string{}
	for _, row := range rows {
		table := rowString(row, "tab")
		till.columns[table] = append(till.columns[table], rowString(row, "name"))
	}
	return err
}

// saleFirst: a sale always goes first. When the two want the same records or
// tables, this gives way and is done again a second later. Its wait is shorter
// than the second after which Postgres would end one of the two: that could be the sale.
func saleFirst(ctx context.Context, tx querier) error {
	for _, setting := range []string{"deadlock_timeout = '50ms'", "lock_timeout = '500ms'"} {
		if _, err := tx.exec(ctx, "SET LOCAL "+setting); err != nil {
			return err
		}
	}
	return nil
}

// copying runs with this database's own rules off: the rows are already what
// the rules made of them.
func (till *tillSync) copying(ctx context.Context, run func(tx querier) error) error {
	return till.database.transaction(ctx, func(tx querier) error {
		if _, err := tx.exec(ctx, "SET LOCAL session_replication_role = replica"); err != nil {
			return err
		}
		if err := saleFirst(ctx, tx); err != nil {
			return err
		}
		return run(tx)
	})
}

// put writes rows as they come. conflict "" only adds.
func (till *tillSync) put(ctx context.Context, tx querier, table string, rows json.RawMessage, conflict string) error {
	var sample []map[string]json.RawMessage
	if err := json.Unmarshal(rows, &sample); err != nil || len(sample) == 0 {
		return err
	}
	names, updates := []string{}, []string{}
	for _, column := range till.columns[table] {
		if _, given := sample[0][column]; given {
			names = append(names, fmt.Sprintf("%q", column))
			updates = append(updates, fmt.Sprintf("%q = EXCLUDED.%q", column, column))
		}
	}
	if len(names) < len(sample[0]) {
		// Never leave a value out quietly: get the new column first, then this row again.
		till.schemaAt = time.Time{}
		return fmt.Errorf("%s has a new column", table)
	}
	list := strings.Join(names, ", ")
	sql := fmt.Sprintf("INSERT INTO %q (%s) OVERRIDING SYSTEM VALUE SELECT %s FROM jsonb_populate_recordset(NULL::%q, $1::jsonb)", table, list, list, table)
	if conflict != "" {
		sql += fmt.Sprintf(" ON CONFLICT (%s) DO UPDATE SET %s", conflict, strings.Join(updates, ", "))
	}
	if _, err := tx.exec(ctx, sql, string(rows)); err != nil {
		return fmt.Errorf("%s: %w", table, err)
	}
	return nil
}

// ---- setup ----

func (till *tillSync) takeSetup(ctx context.Context) error {
	known := map[string]string{}
	if _, err := till.load(ctx, "setup", &known); err != nil {
		return err
	}
	for _, table := range tillSetupTables {
		if _, named := known[table.name]; table.asked && !named {
			known[table.name] = ""
		}
	}
	again, err := till.database.query(ctx, `SELECT substr(key, 7) AS name FROM till_state WHERE key LIKE 'again:%'`)
	if err != nil {
		return err
	}
	for _, row := range again {
		known[rowString(row, "name")] = "?"
	}
	asked := time.Now()
	var answer struct {
		Tables []setupAnswer `json:"tables"`
	}
	if err := till.ask(ctx, "setup", map[string]any{"known": known, "fresh": till.changed.Swap(false)}, &answer); err != nil || len(answer.Tables) == 0 {
		return err
	}
	tables := map[string]setupTable{}
	for _, table := range tillSetupTables {
		tables[table.name] = table
	}
	err = till.copying(ctx, func(tx querier) error {
		ahead, err := till.aheadOf(ctx, tx, asked)
		if err != nil {
			return err
		}
		for _, table := range answer.Tables {
			own, ours := tables[table.Name]
			if !ours || ahead[table.Name] {
				continue // changed here and not told yet: the till's own stays
			}
			if _, err := tx.exec(ctx, `DELETE FROM till_state WHERE key = $1`, "again:"+table.Name); err != nil {
				return err
			}
			if own.counter != "" {
				if _, err := tx.exec(ctx, fmt.Sprintf(`INSERT INTO %q SELECT * FROM jsonb_populate_recordset(NULL::%q, $1::jsonb)
ON CONFLICT (%s) DO UPDATE SET next_value = GREATEST(%q.next_value, EXCLUDED.next_value)`, table.Name, table.Name, own.counter, table.Name), string(table.Rows)); err != nil {
					return err
				}
				known[table.Name] = table.Hash
				continue
			}
			kept, conflict := "", ""
			if table.Name == "md_tenant_media_assets" {
				// The PDFs are this till's, and so are pictures the platform does not have yet.
				kept = " WHERE content_type <> 'application/pdf' AND id::text NOT IN (SELECT body->>'id' FROM till_tell WHERE kind = 'file')"
				conflict = "id"
			}
			if _, err := tx.exec(ctx, fmt.Sprintf("DELETE FROM %q%s", table.Name, kept)); err != nil {
				return err
			}
			if err := till.put(ctx, tx, table.Name, table.Rows, conflict); err != nil {
				return err
			}
			known[table.Name] = table.Hash
		}
		return keepTillState(ctx, tx, "setup", known)
	})
	if err != nil {
		return err
	}
	// What was worked out from the old rights and fields.
	till.core.nativeMeta.Clear()
	till.core.forgetDecisions()
	for _, table := range answer.Tables {
		if tables[table.Name].counter == "" && table.Name != "md_tenant_media_assets" {
			till.setupChanged(ctx)
			break
		}
	}
	return nil
}

// ---- records from the platform ----

func (till *tillSync) takeRecords(ctx context.Context) error {
	var at recordCursor
	if _, err := till.load(ctx, "records", &at); err != nil {
		return err
	}
	for from := at; ; {
		var page struct {
			More   bool                         `json:"more"`
			Next   recordCursor                 `json:"next"`
			Safe   recordCursor                 `json:"safe"`
			IDs    []string                     `json:"ids"`
			Tables map[string][]json.RawMessage `json:"tables"`
		}
		if err := till.ask(ctx, "records", from, &page); err != nil {
			return err
		}
		if err := till.copying(ctx, func(tx querier) error {
			if len(page.IDs) > 0 {
				if err := till.takePage(ctx, tx, page.IDs, page.Tables); err != nil {
					return err
				}
			}
			if !page.More {
				if err := keepTillState(ctx, tx, "ready", true); err != nil {
					return err
				}
			}
			return keepTillState(ctx, tx, "records", page.Safe)
		}); err != nil {
			return err
		}
		if !page.More {
			return nil
		}
		from = page.Next
	}
}

func (till *tillSync) takePage(ctx context.Context, tx querier, ids []string, tables map[string][]json.RawMessage) error {
	// Hold the records first, then look: a save on this till that was still
	// running is finished now, and is seen.
	if _, err := tx.query(ctx, `SELECT id FROM md_records WHERE tenant_id = (SELECT id FROM md_tenants) AND id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, ids); err != nil {
		return err
	}
	rows, err := tx.query(ctx, `
SELECT record_id::text AS id FROM till_outbox WHERE record_id = ANY($1::uuid[])
UNION SELECT x::text FROM till_push p, unnest(p.record_ids) x WHERE p.record_ids && $1::uuid[]`, ids)
	if err != nil {
		return err
	}
	// Changed here and not sent yet: the till's own stays. Once it is sent,
	// the platform's version comes by again.
	mine := map[string]bool{}
	for _, row := range rows {
		mine[rowString(row, "id")] = true
	}
	taken := slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return mine[id] })
	if len(taken) == 0 {
		return nil
	}
	same, err := heldAlready(ctx, tx, tables)
	if err != nil {
		return err
	}
	objects := map[string][]string{}
	keep := func(table, key string) (json.RawMessage, error) {
		kept := []json.RawMessage{}
		for _, row := range tables[table] {
			var record map[string]any
			if err := json.Unmarshal(row, &record); err != nil {
				return nil, err
			}
			id, _ := record[key].(string)
			if mine[id] {
				continue
			}
			kept = append(kept, row)
			if table == "md_records" && !same[id] {
				object, _ := record["object_api"].(string)
				objects[object] = append(objects[object], id)
			}
		}
		return json.Marshal(kept)
	}
	records, err := keep("md_records", "id")
	if err == nil {
		err = till.put(ctx, tx, "md_records", records, "id")
	}
	if err != nil {
		return err
	}
	for table := range tables {
		if !nativeTablePattern.MatchString(table) {
			continue
		}
		rows, err := keep(table, "id")
		if err == nil {
			err = till.put(ctx, tx, table, rows, "tenant_id, id")
		}
		if err != nil {
			return err
		}
	}
	for _, table := range tillRecordTables {
		if _, err := tx.exec(ctx, fmt.Sprintf("DELETE FROM %q WHERE record_id = ANY($1::uuid[])", table), taken); err != nil {
			return err
		}
		rows, err := keep(table, "record_id")
		if err == nil {
			err = till.put(ctx, tx, table, rows, "")
		}
		if err != nil {
			return err
		}
	}
	// Open screens read again, as they do after a save anywhere else. Not for
	// what they show already: every sale made here comes back once it is sent.
	for object, changed := range objects {
		if _, err := tx.exec(ctx, `
SELECT pg_notify('md_live_changes', json_build_object('k', 'record', 't', (SELECT id FROM md_tenants),
  'o', $1::text, 'n', $2::int, 'ids', $3::text[], 'op', 'update')::text)`, object, len(changed), changed[:min(len(changed), 40)]); err != nil {
			return err
		}
	}
	return nil
}

// heldAlready: the records among these that this till has just so already, but
// for the time of the change. A sale made here comes back from the platform a
// few seconds later (more than once: its lines, its total, the stock), and the
// screens must not read everything again each time.
func heldAlready(ctx context.Context, tx querier, tables map[string][]json.RawMessage) (map[string]bool, error) {
	same := map[string]bool{}
	equal := func(table, sql string) (map[string]bool, error) {
		encoded, err := json.Marshal(tables[table])
		if err != nil {
			return nil, err
		}
		rows, err := tx.query(ctx, sql, string(encoded))
		if err != nil {
			return nil, fmt.Errorf("%s: %w", table, err)
		}
		found := map[string]bool{}
		for _, row := range rows {
			found[rowString(row, "id")] = true
		}
		return found, nil
	}
	if len(tables["md_records"]) == 0 {
		return same, nil
	}
	same, err := equal("md_records", `
SELECT t.id::text AS id FROM jsonb_populate_recordset(NULL::md_records, $1::jsonb) n JOIN md_records t ON t.tenant_id = n.tenant_id AND t.id = n.id
WHERE to_jsonb(t) - 'updated_at' = to_jsonb(n) - 'updated_at'`)
	if err != nil {
		return nil, err
	}
	idsOf := func(table, key string) map[string]bool {
		ids := map[string]bool{}
		for _, row := range tables[table] {
			var record map[string]json.RawMessage
			var id string
			if json.Unmarshal(row, &record) == nil && json.Unmarshal(record[key], &id) == nil {
				ids[id] = true
			}
		}
		return ids
	}
	for table := range tables {
		if !nativeTablePattern.MatchString(table) || len(tables[table]) == 0 {
			continue
		}
		kept, err := equal(table, fmt.Sprintf(`
SELECT t.id::text AS id FROM jsonb_populate_recordset(NULL::%q, $1::jsonb) n JOIN %q t ON t.tenant_id = n.tenant_id AND t.id = n.id
WHERE to_jsonb(t) - 'updated_at' = to_jsonb(n) - 'updated_at'`, table, table))
		if err != nil {
			return nil, err
		}
		for id := range idsOf(table, "id") {
			if !kept[id] {
				delete(same, id)
			}
		}
	}
	// The picked values of a multi-select are kept beside the record.
	ids := make([]string, 0, len(same))
	for id := range same {
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return same, nil
	}
	encoded, err := json.Marshal(append([]json.RawMessage{}, tables["md_record_multi_values"]...))
	if err != nil {
		return nil, err
	}
	rows, err := tx.query(ctx, `
WITH n AS (SELECT record_id, field_api, value, sort_order FROM jsonb_populate_recordset(NULL::md_record_multi_values, $1::jsonb) WHERE tenant_id = (SELECT id FROM md_tenants) AND record_id = ANY($2::uuid[])),
t AS (SELECT record_id, field_api, value, sort_order FROM md_record_multi_values WHERE tenant_id = (SELECT id FROM md_tenants) AND record_id = ANY($2::uuid[]))
SELECT record_id::text AS id FROM ((SELECT * FROM n EXCEPT SELECT * FROM t) UNION (SELECT * FROM t EXCEPT SELECT * FROM n)) changed`, string(encoded), ids)
	if err != nil {
		return nil, fmt.Errorf("md_record_multi_values: %w", err)
	}
	for _, row := range rows {
		delete(same, rowString(row, "id"))
	}
	return same, nil
}

// ---- what was saved here ----

const tillSendGroups = 25

func (till *tillSync) send(ctx context.Context) error {
	for {
		if err := till.pack(ctx); err != nil {
			return err
		}
		rows, err := till.database.query(ctx, `SELECT id::text AS id, records::text AS records FROM till_push WHERE error IS NULL ORDER BY seq LIMIT $1`, tillSendGroups)
		if err != nil {
			return err
		}
		waiting, attention, err := till.counts(ctx)
		if err != nil {
			return err
		}
		groups := []map[string]any{}
		for _, row := range rows {
			groups = append(groups, map[string]any{"id": rowString(row, "id"), "records": json.RawMessage(rowString(row, "records"))})
		}
		var answer struct {
			Results []tillGroupAnswer `json:"results"`
		}
		if err := till.ask(ctx, "push", map[string]any{"groups": groups, "waiting": max(0, waiting-len(groups)), "attention": attention}, &answer); err != nil {
			return err
		}
		for _, result := range answer.Results {
			switch {
			case result.OK:
				_, err = till.database.exec(ctx, `DELETE FROM till_push WHERE id = $1`, result.ID)
			case result.Retry:
				return errors.New(result.Error)
			default:
				// It is kept here, and shown, until someone puts it right.
				log.Printf("till: the platform refused save %s: %s", result.ID, result.Error)
				_, err = till.database.exec(ctx, `UPDATE till_push SET error = $2 WHERE id = $1`, result.ID, result.Error)
			}
			if err != nil {
				return err
			}
		}
		if len(rows) < tillSendGroups {
			return nil
		}
	}
}

// pack turns what was saved into groups to send, one for each save. From then
// on a new change to the same record is a new one, counted from here.
func (till *tillSync) pack(ctx context.Context) error {
	for {
		packed, full := 0, false
		err := till.database.transaction(ctx, func(tx querier) error {
			packed = 0
			if _, err := tx.exec(ctx, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"); err != nil {
				return err
			}
			rows, err := tx.query(ctx, `
SELECT o.record_id::text AS id, o.object_api, o.save_id, o.created, o.base::text AS base, n.table_name,
  to_jsonb(r)::text AS record, (SELECT count(*) FROM till_outbox x WHERE x.save_id = o.save_id) AS size
FROM till_outbox o JOIN md_records r ON r.id = o.record_id
JOIN md_native_objects n ON n.tenant_id = r.tenant_id AND n.object_api = o.object_api
ORDER BY o.seq LIMIT 1000 FOR UPDATE OF o SKIP LOCKED`)
			if err != nil {
				return err
			}
			full = len(rows) == 1000
			order, saves := []int64{}, map[int64][]map[string]any{}
			for _, row := range rows {
				save := rowInt(row, "save_id")
				if _, known := saves[save]; !known {
					order = append(order, save)
				}
				saves[save] = append(saves[save], row)
			}
			for _, save := range order {
				group := saves[save]
				// Part of it is being changed right now: it, and what came after it, waits for the next round.
				if int64(len(group)) != rowInt(group[0], "size") {
					full = false
					break
				}
				if err := till.packGroup(ctx, tx, group); err != nil {
					return err
				}
				packed++
			}
			return nil
		})
		var database *pgconn.PgError
		if errors.As(err, &database) && database.Code == "40001" {
			return nil // somebody saved meanwhile: next round
		}
		if err != nil || !full || packed == 0 {
			return err
		}
	}
}

func (till *tillSync) packGroup(ctx context.Context, tx querier, group []map[string]any) error {
	changes, ids := []tillChange{}, []string{}
	for _, row := range group {
		id, object := rowString(row, "id"), rowString(row, "object_api")
		ids = append(ids, id)
		var record map[string]json.RawMessage
		if err := json.Unmarshal([]byte(rowString(row, "record")), &record); err != nil {
			return err
		}
		var tenant string
		_ = json.Unmarshal(record["tenant_id"], &tenant)
		native, err := till.core.nativeMetadata(ctx, tenant, object)
		if err != nil {
			return err
		}
		now, err := tx.query(ctx, fmt.Sprintf("SELECT to_jsonb(t)::text AS row FROM %q t WHERE id = $1", native.tableName), id)
		if err != nil {
			return err
		}
		if len(now) == 0 {
			continue
		}
		values, err := nativeRowValues(rowString(now[0], "row"), native.fields)
		if err != nil {
			return err
		}
		change := tillChange{Object: object, ID: id, Created: rowBool(row, "created"), Meta: map[string]json.RawMessage{}, Fields: map[string]tillField{}}
		before, base := map[string]json.RawMessage{}, map[string]json.RawMessage{}
		if text := rowString(row, "base"); text != "" {
			if before, err = nativeRowValues(text, native.fields); err != nil {
				return err
			}
			if err := json.Unmarshal([]byte(text), &base); err != nil {
				return err
			}
		}
		for _, name := range tillMeta {
			value := record[name]
			if change.Created && string(value) != "null" && string(value) != "false" || !change.Created && string(value) != string(base[name]) {
				change.Meta[name] = value
			}
		}
		for field := range native.fields {
			if string(values[field]) != string(before[field]) && !(blankJSON(values[field]) && blankJSON(before[field])) {
				change.Fields[field] = tillField{Value: orNull(values[field]), Before: before[field]}
			}
		}
		if change.Created || len(change.Fields)+len(change.Meta) > 0 {
			changes = append(changes, change)
		}
	}
	if len(changes) > 0 {
		encoded, err := json.Marshal(changes)
		if err != nil {
			return err
		}
		if _, err := tx.exec(ctx, `INSERT INTO till_push (records, record_ids) VALUES ($1::jsonb, $2::uuid[])`, string(encoded), ids); err != nil {
			return err
		}
	}
	_, err := tx.exec(ctx, `DELETE FROM till_outbox WHERE record_id = ANY($1::uuid[])`, ids)
	return err
}

func orNull(value json.RawMessage) json.RawMessage {
	if len(value) == 0 {
		return json.RawMessage("null")
	}
	return value
}
