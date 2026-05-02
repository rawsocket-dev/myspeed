package db

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func TestOpenAndMigrate(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "test.db")

	conn, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer conn.Close()

	if err := Migrate(conn); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	// Migrate must be idempotent.
	if err := Migrate(conn); err != nil {
		t.Fatalf("second Migrate: %v", err)
	}

	// Verify the results table exists with the expected columns.
	rows, err := conn.Query(`PRAGMA table_info(results)`)
	if err != nil {
		t.Fatalf("table_info: %v", err)
	}
	defer rows.Close()

	want := map[string]bool{
		"id": false, "public_id": false, "started_at": false,
		"duration_ms": false, "download_mbps": false, "upload_mbps": false,
		"latency_ms": false, "jitter_ms": false, "loaded_latency_ms": false,
		"client_ip": false, "user_agent": false, "isp": false, "created_at": false,
	}
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull, pk int
		var dflt any
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			t.Fatalf("scan: %v", err)
		}
		if _, ok := want[name]; ok {
			want[name] = true
		}
	}
	for col, seen := range want {
		if !seen {
			t.Errorf("expected column %q in results table", col)
		}
	}
}

func setupDB(t *testing.T) *sql.DB {
	t.Helper()
	dir := t.TempDir()
	conn, err := Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := Migrate(conn); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	return conn
}

func TestInsertAndGetByPublicID(t *testing.T) {
	conn := setupDB(t)

	r := Result{
		PublicID:        "01900000-0000-7000-8000-000000000001",
		StartedAt:       time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC),
		DurationMs:      30000,
		DownloadMbps:    500.5,
		UploadMbps:      50.25,
		LatencyMs:       12.0,
		JitterMs:        1.5,
		LoadedLatencyMs: ptr(45.0),
		ClientIP:        "192.0.2.10",
		UserAgent:       "Test/1.0",
	}
	if err := Insert(conn, &r); err != nil {
		t.Fatalf("Insert: %v", err)
	}
	if r.ID == 0 {
		t.Fatal("expected ID populated after insert")
	}

	got, err := GetByPublicID(conn, r.PublicID)
	if err != nil {
		t.Fatalf("GetByPublicID: %v", err)
	}
	if got.PublicID != r.PublicID {
		t.Errorf("PublicID: got %q, want %q", got.PublicID, r.PublicID)
	}
	if got.DownloadMbps != 500.5 {
		t.Errorf("DownloadMbps: got %v, want 500.5", got.DownloadMbps)
	}
	if got.LoadedLatencyMs == nil || *got.LoadedLatencyMs != 45.0 {
		t.Errorf("LoadedLatencyMs: got %v, want 45.0", got.LoadedLatencyMs)
	}
}

func TestGetByPublicID_NotFound(t *testing.T) {
	conn := setupDB(t)
	_, err := GetByPublicID(conn, "missing")
	if err != ErrNotFound {
		t.Errorf("err: got %v, want ErrNotFound", err)
	}
}

func TestList_NewestFirst(t *testing.T) {
	conn := setupDB(t)
	for i := 0; i < 3; i++ {
		r := Result{
			PublicID:     fmt.Sprintf("id-%d", i),
			StartedAt:    time.Now().Add(time.Duration(i) * time.Minute),
			DurationMs:   1000,
			DownloadMbps: float64(i),
			ClientIP:     "1.2.3.4",
			UserAgent:    "x",
		}
		if err := Insert(conn, &r); err != nil {
			t.Fatalf("Insert %d: %v", i, err)
		}
	}
	list, err := List(conn, ListParams{Limit: 10})
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("len: got %d, want 3", len(list))
	}
	if list[0].DownloadMbps != 2 {
		t.Errorf("expected newest first, got DownloadMbps=%v", list[0].DownloadMbps)
	}
}

func TestDeleteByPublicID(t *testing.T) {
	conn := setupDB(t)
	r := Result{PublicID: "del-me", StartedAt: time.Now(), DurationMs: 1, ClientIP: "1.2.3.4", UserAgent: "x"}
	if err := Insert(conn, &r); err != nil {
		t.Fatalf("Insert: %v", err)
	}
	if err := DeleteByPublicID(conn, "del-me"); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := GetByPublicID(conn, "del-me"); err != ErrNotFound {
		t.Errorf("after delete: got %v, want ErrNotFound", err)
	}
	// Deleting again returns ErrNotFound, not a different error.
	if err := DeleteByPublicID(conn, "del-me"); err != ErrNotFound {
		t.Errorf("second delete: got %v, want ErrNotFound", err)
	}
}

func TestInsert_PopulatesCreatedAt(t *testing.T) {
	conn := setupDB(t)
	r := Result{
		PublicID:  "created-at-test",
		StartedAt: time.Now(),
		DurationMs: 1, ClientIP: "1.2.3.4", UserAgent: "x",
	}
	before := time.Now().Add(-time.Second) // SQLite truncates to seconds; pad
	if err := Insert(conn, &r); err != nil {
		t.Fatalf("Insert: %v", err)
	}
	if r.CreatedAt.IsZero() {
		t.Fatal("CreatedAt is zero after Insert")
	}
	if r.CreatedAt.Before(before) {
		t.Errorf("CreatedAt %v is before %v", r.CreatedAt, before)
	}
}

func ptr[T any](v T) *T { return &v }
