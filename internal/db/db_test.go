package db

import (
	"path/filepath"
	"testing"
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
		"client_ip": false, "user_agent": false, "created_at": false,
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
