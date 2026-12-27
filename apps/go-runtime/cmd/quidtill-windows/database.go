//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sys/windows"
)

// The till's own database: PostgreSQL in Quidtill's own folder, on a port of
// its own, for this computer only. Another PostgreSQL here is not touched.

const databaseName = "quidtill"

func databasePort() string {
	if chosen := setting("DatabasePort"); chosen != "" {
		return chosen
	}
	return "5488"
}

func databaseURL(name string) string {
	password, _ := os.ReadFile(state("control", "database"))
	return "postgres://quidtill:" + strings.TrimSpace(string(password)) + "@127.0.0.1:" + databasePort() + "/" + name + "?sslmode=disable"
}

// asLocalService runs one of PostgreSQL's tools to its end.
func asLocalService(token windows.Token, within time.Duration, tool string, arguments ...string) error {
	out, err := databaseTools.follow()
	if err != nil {
		return err
	}
	made, err := start{token: token, path: filepath.Join(programs(), "pg", "bin", tool), args: arguments, dir: state("temp"), env: plainEnvironment(), out: out}.run()
	out.Close()
	if err != nil {
		return err
	}
	select {
	case <-made.ended:
	case <-time.After(within):
		made.end()
		return fmt.Errorf("%s took too long", tool)
	}
	if made.code != 0 {
		return fmt.Errorf("%s ended with %d (see database.log)", tool, int32(made.code))
	}
	return nil
}

var databaseTools = openLog("database.log")

// Small and quick on a till: enough memory for the shop's products and two years of sales.
const databaseSettings = `# Quidtill
listen_addresses = '127.0.0.1'
port = %s
shared_buffers = 256MB
effective_cache_size = 768MB
work_mem = 8MB
maintenance_work_mem = 128MB
synchronous_commit = on
max_connections = 40
dynamic_shared_memory_type = windows
log_timezone = 'UTC'
timezone = 'UTC'
lc_messages = 'C'
`

func prepareDatabase(token windows.Token) error {
	if _, err := os.Stat(state("db", "PG_VERSION")); err != nil {
		log.Printf("database: making it")
		random := make([]byte, 24)
		if _, err := rand.Read(random); err != nil {
			return err
		}
		password := hex.EncodeToString(random)
		file := state("temp", "database-password")
		if err := os.WriteFile(file, []byte(password), 0o600); err != nil {
			return err
		}
		defer os.Remove(file)
		// Half made by a power cut: from the start again, there is nothing in it yet.
		making := state("db-new")
		_ = os.RemoveAll(making)
		if err := os.MkdirAll(making, 0o700); err != nil {
			return err
		}
		if err := rights(making, idLocal+":(OI)(CI)M"); err != nil {
			return err
		}
		if err := asLocalService(token, 5*time.Minute, "initdb.exe", "-D", making, "-U", "quidtill", "-E", "UTF8",
			"--locale-provider=icu", "--icu-locale=en-US", "--locale=C", "-A", "scram-sha-256", "--pwfile="+file); err != nil {
			return err
		}
		if err := os.WriteFile(state("control", "database"), []byte(password), 0o600); err != nil {
			return err
		}
		if err := os.Rename(making, state("db")); err != nil {
			return err
		}
	}
	// Written each time: a new version may bring other settings.
	settings := fmt.Sprintf(databaseSettings, databasePort())
	if held, err := os.ReadFile(state("db", "postgresql.auto.conf")); err != nil || string(held) != settings {
		return os.WriteFile(state("db", "postgresql.auto.conf"), []byte(settings), 0o600)
	}
	return nil
}

// databaseReady: it answers, and the till's own database is in it.
func databaseReady() error {
	ctx, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	if line, err := pgx.Connect(ctx, databaseURL(databaseName)); err == nil {
		return line.Close(ctx)
	}
	line, err := pgx.Connect(ctx, databaseURL("postgres"))
	if err != nil {
		return fmt.Errorf("waits for the database: %w", err)
	}
	defer line.Close(ctx)
	if _, err := line.Exec(ctx, "CREATE DATABASE "+databaseName); err != nil && !strings.Contains(err.Error(), "already exists") {
		return err
	}
	return nil
}

func stopDatabase(token windows.Token) {
	if err := asLocalService(token, 30*time.Second, "pg_ctl.exe", "stop", "-D", state("db"), "-m", "fast", "-w", "-t", "25"); err != nil {
		log.Printf("database: %v", err)
	}
}
