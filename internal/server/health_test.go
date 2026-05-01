package server

import (
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/seitzbg/speedtest/internal/db"
)

func TestHealth_OK(t *testing.T) {
	dir := t.TempDir()
	conn, err := db.Open(filepath.Join(dir, "h.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer conn.Close()
	if err := db.Migrate(conn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	h := Health(conn)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/healthz", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Errorf("status=%d", rec.Code)
	}
}
