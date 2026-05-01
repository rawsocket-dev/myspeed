package results

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/seitzbg/speedtest/internal/db"
)

func newTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dir := t.TempDir()
	conn, err := db.Open(filepath.Join(dir, "t.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := db.Migrate(conn); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return conn
}

func TestPostResults(t *testing.T) {
	conn := newTestDB(t)
	cfg := Config{IgnoreXFF: false, AdminToken: ""}
	h := New(conn, cfg)

	body := map[string]any{
		"started_at":        "2026-05-01T12:00:00Z",
		"duration_ms":       30000,
		"download_mbps":     500.5,
		"upload_mbps":       50.25,
		"latency_ms":        12.0,
		"jitter_ms":         1.5,
		"loaded_latency_ms": 45.0,
	}
	buf, _ := json.Marshal(body)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(buf))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "TestUA/1.0")
	req.RemoteAddr = "192.0.2.10:5555"
	h.ServeHTTP(rec, req)

	if rec.Code != 201 {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	pid, ok := got["public_id"].(string)
	if !ok || pid == "" {
		t.Errorf("public_id missing or empty: %v", got)
	}
	// client_ip MUST NOT appear in the response without admin token.
	if _, present := got["client_ip"]; present {
		t.Error("client_ip leaked in response without admin token")
	}
}
