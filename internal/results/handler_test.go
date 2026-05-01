package results

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

	// created_at must be populated by the DB and round-trip through the response.
	if ca, ok := got["created_at"].(string); !ok || ca == "" || ca == "0001-01-01T00:00:00Z" {
		t.Errorf("created_at missing or zero in response: got=%v", got["created_at"])
	}
}

func TestListResults(t *testing.T) {
	conn := newTestDB(t)
	cfg := Config{}
	h := New(conn, cfg)

	// Insert three rows.
	for i := 0; i < 3; i++ {
		body := map[string]any{
			"started_at":    time.Now().Add(time.Duration(i) * time.Minute).Format(time.RFC3339),
			"duration_ms":   1000,
			"download_mbps": float64(i),
			"upload_mbps":   1.0,
			"latency_ms":    1.0,
			"jitter_ms":     1.0,
		}
		buf, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(buf))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 201 {
			t.Fatalf("seed %d: %d %s", i, rec.Code, rec.Body.String())
		}
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/results", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d", rec.Code)
	}
	var got struct {
		Results []map[string]any `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if len(got.Results) != 3 {
		t.Fatalf("len=%d, want 3", len(got.Results))
	}
	// Newest first → DownloadMbps 2,1,0.
	if got.Results[0]["download_mbps"].(float64) != 2 {
		t.Errorf("first download_mbps=%v, want 2", got.Results[0]["download_mbps"])
	}
}

func TestGetOne(t *testing.T) {
	conn := newTestDB(t)
	cfg := Config{}
	h := New(conn, cfg)

	// Seed one row, capture its public_id.
	body, _ := json.Marshal(map[string]any{
		"started_at": "2026-05-01T12:00:00Z", "duration_ms": 1000,
		"download_mbps": 100.0, "upload_mbps": 10.0, "latency_ms": 5.0, "jitter_ms": 1.0,
	})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	var created map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("seed unmarshal: %v", err)
	}
	pid := created["public_id"].(string)

	// GET by that public_id.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results/"+pid, nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if got["public_id"] != pid {
		t.Errorf("public_id mismatch: got %v want %v", got["public_id"], pid)
	}
}

func TestGetOne_NotFound(t *testing.T) {
	conn := newTestDB(t)
	h := New(conn, Config{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/results/nonexistent", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 404 {
		t.Errorf("status=%d, want 404", rec.Code)
	}
}

func TestDeleteOne(t *testing.T) {
	conn := newTestDB(t)
	h := New(conn, Config{})

	// Seed.
	body, _ := json.Marshal(map[string]any{
		"started_at": "2026-05-01T12:00:00Z", "duration_ms": 1000,
		"download_mbps": 1.0, "upload_mbps": 1.0, "latency_ms": 1.0, "jitter_ms": 1.0,
	})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)
	var created map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	pid := created["public_id"].(string)

	// Delete it.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("DELETE", "/api/results/"+pid, nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 204 {
		t.Errorf("delete: status=%d", rec.Code)
	}

	// Confirm gone.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results/"+pid, nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 404 {
		t.Errorf("after delete: status=%d, want 404", rec.Code)
	}

	// Second delete returns 404.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("DELETE", "/api/results/"+pid, nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 404 {
		t.Errorf("second delete: status=%d, want 404", rec.Code)
	}
}

func TestCSVExport(t *testing.T) {
	conn := newTestDB(t)
	h := New(conn, Config{})

	body, _ := json.Marshal(map[string]any{
		"started_at": "2026-05-01T12:00:00Z", "duration_ms": 1000,
		"download_mbps": 100.5, "upload_mbps": 10.25, "latency_ms": 5.0, "jitter_ms": 1.0,
		"loaded_latency_ms": 12.5,
	})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rec, req)

	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results.csv", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "text/csv" {
		t.Errorf("content-type=%q", ct)
	}
	csv := rec.Body.String()
	// Header row + one data row + trailing newline.
	lines := strings.Split(strings.TrimRight(csv, "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 lines, got %d: %q", len(lines), csv)
	}
	if !strings.HasPrefix(lines[0], "public_id,") {
		t.Errorf("header missing public_id: %q", lines[0])
	}
	if !strings.Contains(lines[1], "100.5") {
		t.Errorf("data row missing download_mbps: %q", lines[1])
	}
}

func TestAdminTokenExposesClientIP(t *testing.T) {
	conn := newTestDB(t)
	cfg := Config{AdminToken: "secret123"}
	h := New(conn, cfg)

	// Seed a row; remote_addr drives client_ip.
	body, _ := json.Marshal(map[string]any{
		"started_at": "2026-05-01T12:00:00Z", "duration_ms": 1000,
		"download_mbps": 1.0, "upload_mbps": 1.0, "latency_ms": 1.0, "jitter_ms": 1.0,
	})
	req := httptest.NewRequest("POST", "/api/results", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = "203.0.113.99:5555"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var created map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	pid := created["public_id"].(string)

	// Without token → no client_ip.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results/"+pid, nil)
	h.ServeHTTP(rec, req)
	var noAdmin map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &noAdmin)
	if _, present := noAdmin["client_ip"]; present {
		t.Error("client_ip leaked without token")
	}

	// With token → client_ip present.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results/"+pid, nil)
	req.Header.Set("Authorization", "Bearer secret123")
	h.ServeHTTP(rec, req)
	var admin map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &admin)
	if admin["client_ip"] != "203.0.113.99" {
		t.Errorf("client_ip with token: got %v, want 203.0.113.99", admin["client_ip"])
	}

	// Wrong token → no client_ip.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results/"+pid, nil)
	req.Header.Set("Authorization", "Bearer wrong")
	h.ServeHTTP(rec, req)
	var wrong map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &wrong)
	if _, present := wrong["client_ip"]; present {
		t.Error("client_ip leaked with wrong token")
	}

	// LIST endpoint redacts/exposes client_ip identically.
	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results", nil)
	h.ServeHTTP(rec, req)
	var listNoAdmin struct {
		Results []map[string]any `json:"results"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listNoAdmin)
	if len(listNoAdmin.Results) != 1 {
		t.Fatalf("list len=%d", len(listNoAdmin.Results))
	}
	if _, present := listNoAdmin.Results[0]["client_ip"]; present {
		t.Error("list leaked client_ip without token")
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest("GET", "/api/results", nil)
	req.Header.Set("Authorization", "Bearer secret123")
	h.ServeHTTP(rec, req)
	var listAdmin struct {
		Results []map[string]any `json:"results"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listAdmin)
	if listAdmin.Results[0]["client_ip"] != "203.0.113.99" {
		t.Errorf("list with token: client_ip=%v", listAdmin.Results[0]["client_ip"])
	}
}
