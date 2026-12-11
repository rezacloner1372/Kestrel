//go:build integration

package db

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"kestrel/internal/platform/httpapi"
)

func testURL(t *testing.T) string {
	t.Helper()
	u := os.Getenv("TEST_DATABASE_URL")
	if u == "" {
		t.Fatal("TEST_DATABASE_URL is not set (run via make test-int)")
	}
	return u
}

func TestOpenAndPingRealDatabase(t *testing.T) {
	ctx := context.Background()
	pool, err := Open(ctx, testURL(t))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer pool.Close()

	var one int
	if err := pool.QueryRow(ctx, "SELECT 1").Scan(&one); err != nil || one != 1 {
		t.Fatalf("select 1: %v (%d)", err, one)
	}
}

func TestHealthWithRealDatabase(t *testing.T) {
	pool, err := Open(context.Background(), testURL(t))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer pool.Close()

	rec := httptest.NewRecorder()
	httpapi.NewRouter(httpapi.Deps{DB: pool}).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("code = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestOpenFailsOnUnreachableDatabase(t *testing.T) {
	_, err := Open(context.Background(), "postgres://crm:crm@127.0.0.1:1/crm?sslmode=disable&connect_timeout=1")
	if err == nil {
		t.Fatal("expected error for unreachable database")
	}
}
