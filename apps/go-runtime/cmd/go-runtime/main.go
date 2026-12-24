// Command go-runtime is the shared GO Publish server for every
// tenant. Configuration comes from the environment:
//
//	GO_PUBLISH_ROOT   tenant folders root (tenants/<id>/apps/...)
//	DATABASE_URL      platform Postgres; empty = memory mode (dev)
//	PORT              listen port, default 8080
//
// Named-credential keys use the platform variables
// METADRIVE_CREDENTIAL_KEYS / METADRIVE_CREDENTIAL_ENCRYPTION_KEY.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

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

	// Republish/rollback flips current.json; watcher reloads and
	// swaps atomically. Slow ticker stays as a safety net for new
	// version folders without a pointer flip.
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	watchCtx, stopWatch := context.WithCancel(context.Background())
	defer stopWatch()
	go server.WatchCurrentPointers(watchCtx)
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			// The first one reads the older versions QuickStart left out.
			if err := server.Reload(); err != nil {
				log.Printf("go-runtime: reload warning: %v", err)
			}
			<-ticker.C
		}
	}()

	httpServer := &http.Server{
		Addr:              ":" + port,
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
