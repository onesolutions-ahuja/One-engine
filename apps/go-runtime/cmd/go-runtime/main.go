// Command go-runtime is the shared GO Publish server for every
// tenant. Configuration comes from the environment:
//
//	GO_PUBLISH_ROOT   tenant folders root (tenants/<id>/apps/...)
//	DATABASE_URL      platform Postgres; empty = memory mode (dev)
//	PORT              listen port, default 8080
//	TILL_PLATFORM     this is a till's own server: the platform's address
//	TILL_TOKEN        and the key the platform gave this till
//	TILL_STOP_WITH_INPUT  1: end in good order when the input is closed (Windows)
//	TILL_TOKEN_FILE   or where the key is kept; with none yet the till shows a pairing code
//
// Named-credential keys use the platform variables
// METADRIVE_CREDENTIAL_KEYS / METADRIVE_CREDENTIAL_ENCRYPTION_KEY.
package main

import (
	"context"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	// Windows has no list of time zones of its own that Go can read.
	_ "time/tzdata"

	"github.com/onesolutions-ahuja/One-engine/apps/go-runtime/engine"
)

func main() {
	root := os.Getenv("GO_PUBLISH_ROOT")
	if root == "" {
		if os.Getenv("GO_ENV") == "production" {
			log.Fatalf("go-runtime: GO_PUBLISH_ROOT is required in production")
		}
		root = "."
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	server, err := engine.NewServer(context.Background(), engine.Config{
		TenantRoot:  root,
		DatabaseURL: os.Getenv("DATABASE_URL"),
		QuickStart:  true,
	})
	if err != nil {
		log.Fatalf("go-runtime: %v", err)
	}
	defer server.Close()
	if loadError := server.LoadError(); loadError != nil {
		log.Printf("go-runtime: package load warning: %v", loadError)
	}

	tillCtx, stopTill := context.WithCancel(context.Background())
	defer stopTill()
	if platform := os.Getenv("TILL_PLATFORM"); platform != "" {
		engine.PutTillWindow()
		token, app := os.Getenv("TILL_TOKEN"), os.Getenv("TILL_APP")
		keyFile := os.Getenv("TILL_TOKEN_FILE")
		if key, ok := engine.ReadTillKey(keyFile); token == "" && keyFile != "" && ok {
			token, app = key.Token, key.App
		}
		if token == "" && keyFile != "" {
			// Not paired yet: show a code until it is, then start again as a till
			// (systemd starts it again at once).
			paired := server.StartTillPairing(tillCtx, platform, keyFile)
			go func() {
				<-paired
				time.Sleep(time.Second)
				os.Exit(0)
			}()
		} else if err := server.StartTill(tillCtx, engine.TillConfig{Platform: platform, Token: token, App: app}); err != nil {
			log.Fatalf("go-runtime: till: %v", err)
		}
	}

	// Republish/rollback flips current.json; watcher reloads and
	// swaps atomically. Slow ticker stays as a safety net for new
	// version folders without a pointer flip.
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	engine.StopProgram = func() {
		select {
		case stop <- os.Interrupt:
		default:
		}
	}
	if os.Getenv("TILL_STOP_WITH_INPUT") == "1" { // a Windows till: its service closes the input to end this
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			engine.StopProgram()
		}()
	}
	watchCtx, stopWatch := context.WithCancel(context.Background())
	defer stopWatch()
	go server.WatchCurrentPointers(watchCtx)
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			// The first one puts the index hints in place (QuickStart).
			if err := server.Reload(); err != nil {
				log.Printf("go-runtime: reload warning: %v", err)
			}
			<-ticker.C
		}
	}()

	address := ":" + port
	if os.Getenv("TILL_PLATFORM") != "" {
		address = "127.0.0.1:" + port // a till's server is for the till itself
	}
	httpServer := &http.Server{
		Addr:              address,
		Handler:           server.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-stop
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(ctx)
	}()
	log.Printf("go-runtime: listening on :%s (root %s)", port, root)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("go-runtime: %v", err)
	}
}
