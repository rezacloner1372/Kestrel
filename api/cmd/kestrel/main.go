// Command kestrel is the Kestrel CRM server. Subcommands grow per task.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"kestrel/internal/crm"
	"kestrel/internal/platform/db"
	"kestrel/internal/platform/httpapi"
)

const usage = `usage: crm <command>

commands:
  serve   run the HTTP API`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "serve":
		err = serve()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s\n", os.Args[1], usage)
		os.Exit(2)
	}
	if err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func serve() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := envOr("CRM_ADDR", "127.0.0.1:8080")
	pool, err := db.Open(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return err
	}
	defer pool.Close()

	cfg := crm.Config{
		SnapshotDir:   os.Getenv("CRM_SNAPSHOT_DIR"),
		SnapshotDate:  os.Getenv("CRM_SNAPSHOT_DATE"),
		EventToken:    os.Getenv("CRM_EVENT_TOKEN"),
		WooBase:       strings.TrimSpace(os.Getenv("WOO_BASE_URL")),
		WooAuth:       os.Getenv("WOO_AUTH"),
		AdminUser:     os.Getenv("CRM_ADMIN_USER"),
		AdminPassword: os.Getenv("CRM_ADMIN_PASSWORD"),
		SecureCookie:  envOr("CRM_SECURE_COOKIE", "true") != "false",
		Msg:           crm.MsgConfigFromEnv(os.Getenv),
	}
	app, run, err := crm.Open(ctx, pool, cfg)
	if err != nil {
		return err
	}
	go run(ctx)
	router := http.NewServeMux()
	router.Handle("/api/", app)
	router.Handle("/", httpapi.NewRouter(httpapi.Deps{DB: pool}))

	srv := &http.Server{
		Addr:              addr,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      35 * time.Second,
		IdleTimeout:       65 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	slog.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
