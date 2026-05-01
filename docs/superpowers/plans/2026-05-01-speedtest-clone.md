# Self-Hosted Speedtest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a self-hosted internet speed test, distributed as a single Docker image: a Go binary serving the `@cloudflare/speedtest`-compatible measurement endpoints, an embedded React SPA, and SQLite-backed history with shareable per-test UUIDv7 URLs.

**Architecture:** One Go process serves the SPA (embedded via `//go:embed`), the four measurement endpoints (`/__down`, `/__up`, `/__ping`, `/__meta`/`/__trace`), and the history API (`/api/results*`). SQLite (pure-Go via `modernc.org/sqlite`) on a mounted volume holds history rows keyed by UUIDv7. CGO disabled so the final image is `distroless/static`-based, ~20 MB.

**Tech Stack:** Go 1.22+ (`net/http`, `modernc.org/sqlite`, `github.com/google/uuid`); React + Vite + TypeScript + Tailwind CSS + uPlot + `@cloudflare/speedtest`; Docker multi-stage build; Playwright for smoke tests; GitHub Actions for CI.

**Module path used throughout:** `github.com/seitzbg/speedtest` (replace if you publish under a different owner).

---

## File Structure

**Backend (Go):**
- `cmd/speedtest/main.go` — entry point, env config loading, signal handling, server startup
- `internal/config/config.go` — config struct + `Load()` from env vars
- `internal/db/db.go` — `Open(path)` with WAL+busy_timeout, `Migrate(*sql.DB)`
- `internal/db/results.go` — `Insert`, `GetByPublicID`, `List`, `DeleteByPublicID`
- `internal/clientip/clientip.go` — `Resolve(*http.Request, ignoreXFF bool) string`
- `internal/measure/down.go` — `GET /__down?bytes=N`
- `internal/measure/up.go` — `POST /__up`
- `internal/measure/ping.go` — `GET /__ping`
- `internal/measure/meta.go` — `GET /__meta` (JSON) + `GET /__trace` (cf-trace text)
- `internal/results/handler.go` — `POST /api/results`, list, single, delete, csv
- `internal/results/csv.go` — CSV writer
- `internal/server/static.go` — `embed.FS` SPA serving
- `internal/server/server.go` — `New(...)` constructs router, returns `http.Handler`
- `internal/server/middleware.go` — CORS, logging, recovery, max-bytes

**Frontend (TypeScript/React):**
- `web/package.json`, `web/pnpm-lock.yaml`, `web/vite.config.ts`, `web/tsconfig.json`, `web/tailwind.config.js`, `web/postcss.config.js`, `web/index.html`
- `web/src/main.tsx` — React entry
- `web/src/App.tsx` — routes
- `web/src/index.css` — Tailwind base
- `web/src/api.ts` — fetch helpers for `/api/results*` and `/__meta`
- `web/src/lib/myTests.ts` — localStorage helpers for the "my tests" filter
- `web/src/lib/speedtest.ts` — wrapper around `@cloudflare/speedtest` configured for our endpoints
- `web/src/components/Gauge.tsx` — circular SVG gauge for current Mbps
- `web/src/components/LiveChart.tsx` — uPlot wrapper, real-time throughput series
- `web/src/components/StatCards.tsx` — fixed 4-card grid (download/upload/latency/jitter+loaded)
- `web/src/components/ShareLink.tsx` — copy-to-clipboard link
- `web/src/components/History.tsx` — history table with Mine/All toggle and delete
- `web/src/routes/Home.tsx` — main page
- `web/src/routes/Result.tsx` — single-test view at `/r/:public_id`

**Build / ops:**
- `Dockerfile` (3 stages)
- `docker-compose.yml`
- `.dockerignore`, `.gitignore`
- `README.md`, `LICENSE`
- `tests/e2e/smoke.spec.ts` + `playwright.config.ts`
- `.github/workflows/ci.yml`

---

## Phase 0 — Project foundation

### Task 1: Initialize repo

**Files:**
- Create: `.gitignore`
- Create: `LICENSE`
- Create: `README.md` (skeleton — content filled in Task 28)
- Create: `go.mod`

The repo is already a git repo from the spec commit (`docs/superpowers/specs/...` already present).

- [ ] **Step 1: Write `.gitignore`**

```gitignore
# Go
/speedtest
/speedtest-*
*.test
*.out

# Node / frontend
web/node_modules/
web/dist/
web/.vite/

# Editor / OS
.DS_Store
.idea/
.vscode/

# Local data
/data/
*.db
*.db-shm
*.db-wal
```

- [ ] **Step 2: Write `LICENSE` (MIT)**

```
MIT License

Copyright (c) 2026 seitzbg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- [ ] **Step 3: Write skeleton `README.md`**

```markdown
# speedtest

Self-hosted internet speed test, Docker-deployable. Uses the open-source
[`@cloudflare/speedtest`](https://github.com/cloudflare/speedtest) library
in the browser, against measurement endpoints provided by a small Go server.
History is persisted to SQLite.

See `docs/superpowers/specs/2026-05-01-speedtest-clone-design.md` for the
design.

(Full README content filled in during Task 28.)
```

- [ ] **Step 4: Initialize Go module**

Run:
```bash
cd /home/seitz/git/speedtest && go mod init github.com/seitzbg/speedtest
```
Expected: creates `go.mod` with `module github.com/seitzbg/speedtest` and current Go version.

- [ ] **Step 5: Commit**

```bash
git add .gitignore LICENSE README.md go.mod
git commit -m "chore: initial project scaffolding"
```

---

## Phase 1 — Backend foundations

### Task 2: SQLite open + migration

**Files:**
- Create: `internal/db/db.go`
- Create: `internal/db/db_test.go`

- [ ] **Step 1: Write the failing test**

`internal/db/db_test.go`:
```go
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/db/...`
Expected: FAIL — `package github.com/seitzbg/speedtest/internal/db is not in std` or `Open undefined`.

- [ ] **Step 3: Write `internal/db/db.go`**

```go
package db

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"
)

// Open opens (or creates) a SQLite database at path with WAL mode and a
// 5-second busy timeout. The returned *sql.DB is safe for concurrent use.
func Open(path string) (*sql.DB, error) {
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)", path)
	conn, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("sql.Open: %w", err)
	}
	if err := conn.Ping(); err != nil {
		conn.Close()
		return nil, fmt.Errorf("ping: %w", err)
	}
	return conn, nil
}

const schema = `
CREATE TABLE IF NOT EXISTS results (
	id                 INTEGER PRIMARY KEY AUTOINCREMENT,
	public_id          TEXT     NOT NULL UNIQUE,
	started_at         DATETIME NOT NULL,
	duration_ms        INTEGER  NOT NULL,
	download_mbps      REAL     NOT NULL,
	upload_mbps        REAL     NOT NULL,
	latency_ms         REAL     NOT NULL,
	jitter_ms          REAL     NOT NULL,
	loaded_latency_ms  REAL,
	client_ip          TEXT     NOT NULL,
	user_agent         TEXT     NOT NULL,
	created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_results_started_at ON results(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_results_public_id  ON results(public_id);
`

// Migrate applies the schema. Safe to call multiple times.
func Migrate(conn *sql.DB) error {
	if _, err := conn.Exec(schema); err != nil {
		return fmt.Errorf("apply schema: %w", err)
	}
	return nil
}
```

- [ ] **Step 4: Add `modernc.org/sqlite` dependency**

Run:
```bash
go get modernc.org/sqlite
```
Expected: updates `go.mod` and `go.sum`.

- [ ] **Step 5: Run test to verify it passes**

Run: `go test ./internal/db/...`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add internal/db/ go.mod go.sum
git commit -m "feat(db): sqlite open with WAL mode and idempotent migration"
```

---

### Task 3: Results CRUD queries

**Files:**
- Create: `internal/db/results.go`
- Modify: `internal/db/db_test.go` (append tests)

- [ ] **Step 1: Add the failing tests**

Append to `internal/db/db_test.go`:
```go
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

func ptr[T any](v T) *T { return &v }
```

Add the imports needed at the top of `db_test.go`:
```go
import (
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/db/...`
Expected: FAIL — `Result undefined`, `Insert undefined`, etc.

- [ ] **Step 3: Write `internal/db/results.go`**

```go
package db

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrNotFound is returned when no row matches.
var ErrNotFound = errors.New("not found")

// Result mirrors a row in the results table. LoadedLatencyMs is a pointer
// because the column is nullable.
type Result struct {
	ID              int64
	PublicID        string
	StartedAt       time.Time
	DurationMs      int64
	DownloadMbps    float64
	UploadMbps      float64
	LatencyMs       float64
	JitterMs        float64
	LoadedLatencyMs *float64
	ClientIP        string
	UserAgent       string
	CreatedAt       time.Time
}

// Insert writes r and populates r.ID with the assigned rowid.
func Insert(conn *sql.DB, r *Result) error {
	res, err := conn.Exec(`
		INSERT INTO results (
			public_id, started_at, duration_ms, download_mbps, upload_mbps,
			latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.PublicID, r.StartedAt, r.DurationMs, r.DownloadMbps, r.UploadMbps,
		r.LatencyMs, r.JitterMs, r.LoadedLatencyMs, r.ClientIP, r.UserAgent,
	)
	if err != nil {
		return fmt.Errorf("insert: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return fmt.Errorf("last insert id: %w", err)
	}
	r.ID = id
	return nil
}

// GetByPublicID returns the row matching publicID or ErrNotFound.
func GetByPublicID(conn *sql.DB, publicID string) (*Result, error) {
	row := conn.QueryRow(`
		SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
		       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, created_at
		FROM results WHERE public_id = ?`, publicID)
	r, err := scanResult(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return r, err
}

// ListParams controls List() pagination.
type ListParams struct {
	Limit int
	Since time.Time // zero means no filter
}

// List returns results newest-first, bounded by Limit (defaulting to 50, capped at 500).
func List(conn *sql.DB, p ListParams) ([]*Result, error) {
	if p.Limit <= 0 {
		p.Limit = 50
	}
	if p.Limit > 500 {
		p.Limit = 500
	}
	var rows *sql.Rows
	var err error
	if !p.Since.IsZero() {
		rows, err = conn.Query(`
			SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
			       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, created_at
			FROM results WHERE started_at >= ?
			ORDER BY started_at DESC LIMIT ?`, p.Since, p.Limit)
	} else {
		rows, err = conn.Query(`
			SELECT id, public_id, started_at, duration_ms, download_mbps, upload_mbps,
			       latency_ms, jitter_ms, loaded_latency_ms, client_ip, user_agent, created_at
			FROM results ORDER BY started_at DESC LIMIT ?`, p.Limit)
	}
	if err != nil {
		return nil, fmt.Errorf("query: %w", err)
	}
	defer rows.Close()

	var out []*Result
	for rows.Next() {
		r, err := scanResult(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeleteByPublicID removes the row. Returns ErrNotFound if no row matched.
func DeleteByPublicID(conn *sql.DB, publicID string) error {
	res, err := conn.Exec(`DELETE FROM results WHERE public_id = ?`, publicID)
	if err != nil {
		return fmt.Errorf("delete: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// scanResult scans either a *sql.Row or a *sql.Rows into a Result.
type scanner interface {
	Scan(dest ...any) error
}

func scanResult(s scanner) (*Result, error) {
	var r Result
	if err := s.Scan(
		&r.ID, &r.PublicID, &r.StartedAt, &r.DurationMs,
		&r.DownloadMbps, &r.UploadMbps, &r.LatencyMs, &r.JitterMs,
		&r.LoadedLatencyMs, &r.ClientIP, &r.UserAgent, &r.CreatedAt,
	); err != nil {
		return nil, err
	}
	return &r, nil
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/db/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/db/
git commit -m "feat(db): Result CRUD with newest-first pagination"
```

---

### Task 4: Client IP resolver

**Files:**
- Create: `internal/clientip/clientip.go`
- Create: `internal/clientip/clientip_test.go`

- [ ] **Step 1: Write the failing test**

```go
package clientip

import (
	"net/http/httptest"
	"testing"
)

func TestResolve(t *testing.T) {
	cases := []struct {
		name        string
		remoteAddr  string
		xff         string
		ignoreXFF   bool
		want        string
	}{
		{"remote_addr only", "192.0.2.1:5555", "", false, "192.0.2.1"},
		{"xff single", "10.0.0.1:5555", "203.0.113.5", false, "203.0.113.5"},
		{"xff multi takes leftmost", "10.0.0.1:5555", "203.0.113.5, 10.0.0.1, 10.0.0.2", false, "203.0.113.5"},
		{"xff with whitespace", "10.0.0.1:5555", "  203.0.113.5  , 10.0.0.1", false, "203.0.113.5"},
		{"ignore_xff falls back to remote_addr", "10.0.0.1:5555", "203.0.113.5", true, "10.0.0.1"},
		{"empty xff falls back", "10.0.0.1:5555", "", true, "10.0.0.1"},
		{"ipv6 remote_addr", "[2001:db8::1]:5555", "", false, "2001:db8::1"},
		{"malformed remote_addr returns raw", "garbage", "", false, "garbage"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/", nil)
			r.RemoteAddr = tc.remoteAddr
			if tc.xff != "" {
				r.Header.Set("X-Forwarded-For", tc.xff)
			}
			got := Resolve(r, tc.ignoreXFF)
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/clientip/...`
Expected: FAIL — `Resolve undefined`.

- [ ] **Step 3: Write `internal/clientip/clientip.go`**

```go
// Package clientip resolves a request's originating IP address, honoring
// X-Forwarded-For per the leftmost-wins convention unless the operator has
// disabled it.
package clientip

import (
	"net"
	"net/http"
	"strings"
)

// Resolve returns the client IP for r. If ignoreXFF is true or no
// X-Forwarded-For is present, falls back to RemoteAddr (host portion).
// Returns the raw RemoteAddr if it cannot be split.
func Resolve(r *http.Request, ignoreXFF bool) string {
	if !ignoreXFF {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			// Leftmost is the original client; proxies append.
			if idx := strings.IndexByte(xff, ','); idx >= 0 {
				return strings.TrimSpace(xff[:idx])
			}
			return strings.TrimSpace(xff)
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/clientip/...`
Expected: PASS — all 8 subtests.

- [ ] **Step 5: Commit**

```bash
git add internal/clientip/
git commit -m "feat(clientip): leftmost-XFF resolver with ignore-flag escape hatch"
```

---

## Phase 2 — Measurement endpoints

### Task 5: `/__ping` handler

**Files:**
- Create: `internal/measure/ping.go`
- Create: `internal/measure/ping_test.go`

- [ ] **Step 1: Write the failing test**

```go
package measure

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPing(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__ping", nil)
	Ping().ServeHTTP(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Errorf("status: got %d, want 204", rec.Code)
	}
	if got := rec.Header().Get("Server-Timing"); got != "cfRequestDuration;dur=0" {
		t.Errorf("Server-Timing: got %q, want %q", got, "cfRequestDuration;dur=0")
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control: got %q, want %q", got, "no-store")
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("CORS: got %q, want *", got)
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/measure/...`
Expected: FAIL — `Ping undefined`.

- [ ] **Step 3: Write `internal/measure/ping.go`**

```go
package measure

import "net/http"

// commonHeaders sets the headers @cloudflare/speedtest expects on measurement
// endpoints, plus permissive CORS.
func commonHeaders(w http.ResponseWriter) {
	w.Header().Set("Server-Timing", "cfRequestDuration;dur=0")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "*")
	w.Header().Set("Access-Control-Expose-Headers", "Server-Timing")
}

// Ping returns a handler that responds 204 No Content with the headers
// @cloudflare/speedtest expects, used for idle latency measurement.
func Ping() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.WriteHeader(http.StatusNoContent)
	})
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/measure/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/measure/
git commit -m "feat(measure): /__ping handler with cf Server-Timing"
```

---

### Task 6: `/__meta` (JSON) and `/__trace` (cf-trace) handlers

**Files:**
- Create: `internal/measure/meta.go`
- Create: `internal/measure/meta_test.go`

- [ ] **Step 1: Write the failing tests**

```go
package measure

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMeta_JSON(t *testing.T) {
	h := Meta(MetaConfig{Hostname: "speed.example.local", Version: "0.1.0", IgnoreXFF: false})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__meta", nil)
	req.RemoteAddr = "192.0.2.5:5555"
	req.Header.Set("X-Forwarded-For", "203.0.113.7")
	h.ServeHTTP(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status: got %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("content-type: got %q", ct)
	}
	var body struct {
		ClientIP string `json:"clientIp"`
		Hostname string `json:"hostname"`
		Version  string `json:"version"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal: %v; body=%s", err, rec.Body.String())
	}
	if body.ClientIP != "203.0.113.7" {
		t.Errorf("clientIp: got %q, want 203.0.113.7", body.ClientIP)
	}
	if body.Hostname != "speed.example.local" {
		t.Errorf("hostname: got %q", body.Hostname)
	}
	if body.Version != "0.1.0" {
		t.Errorf("version: got %q", body.Version)
	}
}

func TestTrace_CFFormat(t *testing.T) {
	h := Trace(MetaConfig{Hostname: "speed.example.local", Version: "0.1.0", IgnoreXFF: false})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__trace", nil)
	req.RemoteAddr = "192.0.2.5:5555"
	h.ServeHTTP(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status: got %d, want 200", rec.Code)
	}
	ct := rec.Header().Get("Content-Type")
	if !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("content-type: got %q", ct)
	}
	body := rec.Body.String()
	for _, want := range []string{"ip=192.0.2.5", "h=speed.example.local"} {
		if !strings.Contains(body, want) {
			t.Errorf("body missing %q; body=%s", want, body)
		}
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/measure/...`
Expected: FAIL — `Meta undefined`, `Trace undefined`.

- [ ] **Step 3: Write `internal/measure/meta.go`**

```go
package measure

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/seitzbg/speedtest/internal/clientip"
)

// MetaConfig is the static config Meta and Trace handlers need.
type MetaConfig struct {
	Hostname  string // displayed as the "server" identifier
	Version   string // app version string
	IgnoreXFF bool   // forwarded to clientip.Resolve
}

// Meta returns a handler serving JSON metadata for our SPA.
func Meta(cfg MetaConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.Header().Set("Content-Type", "application/json")
		body := map[string]string{
			"clientIp": clientip.Resolve(r, cfg.IgnoreXFF),
			"hostname": cfg.Hostname,
			"version":  cfg.Version,
		}
		_ = json.NewEncoder(w).Encode(body)
	})
}

// Trace returns a handler serving the cf-trace text format
// (`key=value\n`), so an unmodified @cloudflare/speedtest library can use
// us as its serverInfoApiUrl.
func Trace(cfg MetaConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		ip := clientip.Resolve(r, cfg.IgnoreXFF)
		fmt.Fprintf(w, "ip=%s\nh=%s\nver=%s\n", ip, cfg.Hostname, cfg.Version)
	})
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/measure/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/measure/
git commit -m "feat(measure): /__meta JSON and /__trace cf-format handlers"
```

---

### Task 7: `/__down` handler

**Files:**
- Create: `internal/measure/down.go`
- Create: `internal/measure/down_test.go`

- [ ] **Step 1: Write the failing tests**

```go
package measure

import (
	"net/http/httptest"
	"strconv"
	"testing"
)

func TestDown_RespectsBytes(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})

	for _, n := range []int64{0, 1, 1024, 100_000} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/__down?bytes="+strconv.FormatInt(n, 10), nil)
		h.ServeHTTP(rec, req)

		if rec.Code != 200 {
			t.Fatalf("bytes=%d: status=%d", n, rec.Code)
		}
		if int64(rec.Body.Len()) != n {
			t.Errorf("bytes=%d: body len=%d", n, rec.Body.Len())
		}
		if cl := rec.Header().Get("Content-Length"); cl != strconv.FormatInt(n, 10) {
			t.Errorf("bytes=%d: content-length=%q", n, cl)
		}
	}
}

func TestDown_RejectsBadInput(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1024})

	cases := map[string]string{
		"missing":    "/__down",
		"non-numeric": "/__down?bytes=abc",
		"negative":   "/__down?bytes=-5",
		"too-big":    "/__down?bytes=99999",
	}
	for name, url := range cases {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest("GET", url, nil)
			h.ServeHTTP(rec, req)
			if rec.Code != 400 {
				t.Errorf("status=%d, want 400; body=%s", rec.Code, rec.Body.String())
			}
		})
	}
}

func TestDown_HasCFHeaders(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/__down?bytes=10", nil)
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Server-Timing"); got != "cfRequestDuration;dur=0" {
		t.Errorf("Server-Timing=%q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control=%q", got)
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/measure/...`
Expected: FAIL — `Down undefined`.

- [ ] **Step 3: Write `internal/measure/down.go`**

```go
package measure

import (
	"io"
	"net/http"
	"strconv"
)

// DownConfig configures the Down handler.
type DownConfig struct {
	MaxBytes int64 // hard cap for the bytes parameter
}

// downBuf is a process-wide pre-allocated zero buffer the Down handler reads
// from. 64 KiB matches typical socket buffer sizes — large enough that
// per-write overhead is negligible, small enough to share across handlers.
var downBuf = make([]byte, 64*1024)

// zeroReader streams zeros indefinitely. io.CopyN bounds the total bytes
// written, so this never blocks on EOF.
type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 0
	}
	return len(p), nil
}

// Down returns a handler that streams `bytes` zero bytes for download
// throughput measurement.
func Down(cfg DownConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := r.URL.Query().Get("bytes")
		if raw == "" {
			http.Error(w, "missing bytes parameter", http.StatusBadRequest)
			return
		}
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			http.Error(w, "bytes must be an integer", http.StatusBadRequest)
			return
		}
		if n < 0 {
			http.Error(w, "bytes must be >= 0", http.StatusBadRequest)
			return
		}
		if n > cfg.MaxBytes {
			http.Error(w, "bytes exceeds limit", http.StatusBadRequest)
			return
		}

		commonHeaders(w)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", strconv.FormatInt(n, 10))
		w.WriteHeader(http.StatusOK)

		// Stream from a single shared zero source. CopyBuffer reuses downBuf
		// to avoid per-request allocation.
		_, _ = io.CopyBuffer(w, io.LimitReader(zeroReader{}, n), downBuf)
	})
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/measure/...`
Expected: PASS — all subtests.

- [ ] **Step 5: Commit**

```bash
git add internal/measure/
git commit -m "feat(measure): /__down streams arbitrary byte counts with caps"
```

---

### Task 8: `/__up` handler

**Files:**
- Create: `internal/measure/up.go`
- Create: `internal/measure/up_test.go`

- [ ] **Step 1: Write the failing tests**

```go
package measure

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestUp_DiscardsBody(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1 << 20})

	body := bytes.Repeat([]byte("A"), 50_000)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", bytes.NewReader(body))
	h.ServeHTTP(rec, req)

	if rec.Code != 204 {
		t.Errorf("status=%d, want 204; body=%s", rec.Code, rec.Body.String())
	}
}

func TestUp_RejectsOversize(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1024})

	body := strings.Repeat("X", 2048)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", strings.NewReader(body))
	h.ServeHTTP(rec, req)

	// Either 400 or 413 is acceptable depending on whether the read fails or
	// the cap is checked up front; we accept both as a "request body too large"
	// signal.
	if rec.Code != 400 && rec.Code != 413 {
		t.Errorf("status=%d, want 400 or 413", rec.Code)
	}
}

func TestUp_HasCFHeaders(t *testing.T) {
	h := Up(UpConfig{MaxBytes: 1 << 20})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/__up", strings.NewReader("x"))
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Server-Timing"); got != "cfRequestDuration;dur=0" {
		t.Errorf("Server-Timing=%q", got)
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/measure/...`
Expected: FAIL — `Up undefined`.

- [ ] **Step 3: Write `internal/measure/up.go`**

```go
package measure

import (
	"errors"
	"io"
	"net/http"
)

// UpConfig configures the Up handler.
type UpConfig struct {
	MaxBytes int64
}

// Up returns a handler that reads and discards the request body up to
// MaxBytes, returning 204. Bodies that exceed MaxBytes return 413.
func Up(cfg UpConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		commonHeaders(w)

		body := http.MaxBytesReader(w, r.Body, cfg.MaxBytes)
		_, err := io.Copy(io.Discard, body)
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
				return
			}
			// Any other read error is logged at debug elsewhere; treat as 400.
			http.Error(w, "read body: "+err.Error(), http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/measure/...`
Expected: PASS — all subtests.

- [ ] **Step 5: Commit**

```bash
git add internal/measure/
git commit -m "feat(measure): /__up discards body with MaxBytes cap"
```

---

## Phase 3 — App API

### Task 9: `POST /api/results` (insert + UUIDv7)

**Files:**
- Create: `internal/results/handler.go`
- Create: `internal/results/handler_test.go`

- [ ] **Step 1: Write the failing test**

```go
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/results/...`
Expected: FAIL — `New undefined`, `Config undefined`.

- [ ] **Step 3: Add `github.com/google/uuid` dependency**

Run:
```bash
go get github.com/google/uuid
```
Expected: updates `go.mod` (must be v1.6+ for `NewV7`).

- [ ] **Step 4: Write `internal/results/handler.go`**

```go
package results

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/seitzbg/speedtest/internal/clientip"
	"github.com/seitzbg/speedtest/internal/db"
)

// Config is the runtime config the handler needs.
type Config struct {
	IgnoreXFF  bool
	AdminToken string // if empty, client_ip is never exposed
}

// Handler returns the HTTP handler for /api/results*.
func New(conn *sql.DB, cfg Config) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("POST /api/results", post(conn, cfg))
	mux.Handle("GET /api/results", list(conn, cfg))
	mux.Handle("GET /api/results.csv", csvExport(conn, cfg))
	mux.Handle("GET /api/results/{public_id}", getOne(conn, cfg))
	mux.Handle("DELETE /api/results/{public_id}", deleteOne(conn))
	return mux
}

type postBody struct {
	StartedAt       time.Time `json:"started_at"`
	DurationMs      int64     `json:"duration_ms"`
	DownloadMbps    float64   `json:"download_mbps"`
	UploadMbps      float64   `json:"upload_mbps"`
	LatencyMs       float64   `json:"latency_ms"`
	JitterMs        float64   `json:"jitter_ms"`
	LoadedLatencyMs *float64  `json:"loaded_latency_ms"`
}

func post(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b postBody
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&b); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid body: " + err.Error()})
			return
		}
		if b.DurationMs <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "duration_ms must be > 0"})
			return
		}
		pid, err := uuid.NewV7()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "uuid: " + err.Error()})
			return
		}
		row := &db.Result{
			PublicID:        pid.String(),
			StartedAt:       b.StartedAt,
			DurationMs:      b.DurationMs,
			DownloadMbps:    b.DownloadMbps,
			UploadMbps:      b.UploadMbps,
			LatencyMs:       b.LatencyMs,
			JitterMs:        b.JitterMs,
			LoadedLatencyMs: b.LoadedLatencyMs,
			ClientIP:        clientip.Resolve(r, cfg.IgnoreXFF),
			UserAgent:       r.UserAgent(),
		}
		if err := db.Insert(conn, row); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "save failed: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusCreated, toAPI(row, isAdmin(r, cfg)))
	})
}

// isAdmin returns true if the request bears the configured admin bearer token.
func isAdmin(r *http.Request, cfg Config) bool {
	if cfg.AdminToken == "" {
		return false
	}
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return false
	}
	return strings.TrimPrefix(auth, "Bearer ") == cfg.AdminToken
}

// toAPI maps a db.Result to its JSON shape, redacting client_ip unless admin.
func toAPI(r *db.Result, admin bool) map[string]any {
	out := map[string]any{
		"public_id":         r.PublicID,
		"started_at":        r.StartedAt.UTC().Format(time.RFC3339),
		"duration_ms":       r.DurationMs,
		"download_mbps":     r.DownloadMbps,
		"upload_mbps":       r.UploadMbps,
		"latency_ms":        r.LatencyMs,
		"jitter_ms":         r.JitterMs,
		"loaded_latency_ms": r.LoadedLatencyMs,
		"user_agent":        r.UserAgent,
		"created_at":        r.CreatedAt.UTC().Format(time.RFC3339),
	}
	if admin {
		out["client_ip"] = r.ClientIP
	}
	return out
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// Stub implementations for the routes added in subsequent tasks. These
// return 501 until each is replaced.
func list(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "not implemented"})
	})
}
func getOne(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "not implemented"})
	})
}
func deleteOne(conn *sql.DB) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "not implemented"})
	})
}
func csvExport(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "not implemented"})
	})
}

```

NOTE: routes with `{public_id}` rely on Go 1.22+ enhanced ServeMux pattern matching. Verify `go version` reports 1.22 or later.

- [ ] **Step 5: Run test to verify it passes**

Run: `go test ./internal/results/...`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add internal/results/ go.mod go.sum
git commit -m "feat(results): POST /api/results with UUIDv7 and IP redaction"
```

---

### Task 10: `GET /api/results` (list)

**Files:**
- Modify: `internal/results/handler.go` (replace stub `list`)
- Modify: `internal/results/handler_test.go` (append test)

- [ ] **Step 1: Add the failing test**

Append to `internal/results/handler_test.go`:
```go
func TestListResults(t *testing.T) {
	conn := newTestDB(t)
	cfg := Config{}
	h := New(conn, cfg)

	// Insert three rows.
	for i := 0; i < 3; i++ {
		body := map[string]any{
			"started_at":   time.Now().Add(time.Duration(i) * time.Minute).Format(time.RFC3339),
			"duration_ms":  1000,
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
```

Add `"time"` to the imports if not already there.

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/results/...`
Expected: FAIL — list returns 501.

- [ ] **Step 3: Replace the `list` stub in `internal/results/handler.go`**

Add `"strconv"` to the import block at the top of the file (it isn't there yet from Task 9). Then replace the placeholder `list` function with:
```go
func list(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		params := db.ListParams{}
		if v := r.URL.Query().Get("limit"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n <= 0 {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid limit"})
				return
			}
			params.Limit = n
		}
		if v := r.URL.Query().Get("since"); v != "" {
			t, err := time.Parse(time.RFC3339, v)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid since (RFC3339 expected)"})
				return
			}
			params.Since = t
		}
		rows, err := db.List(conn, params)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "list failed: " + err.Error()})
			return
		}
		admin := isAdmin(r, cfg)
		out := make([]map[string]any, 0, len(rows))
		for _, row := range rows {
			out = append(out, toAPI(row, admin))
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": out})
	})
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/results/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/results/
git commit -m "feat(results): GET /api/results pagination"
```

---

### Task 11: `GET /api/results/:public_id` (single)

**Files:**
- Modify: `internal/results/handler.go` (replace `getOne` stub)
- Modify: `internal/results/handler_test.go` (append test)

- [ ] **Step 1: Add the failing tests**

Append to `internal/results/handler_test.go`:
```go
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/results/...`
Expected: FAIL — getOne returns 501.

- [ ] **Step 3: Replace the `getOne` stub**

Add `"errors"` to the import block at the top of the file. Then replace the stub:

```go
func getOne(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("public_id")
		row, err := db.GetByPublicID(conn, pid)
		if errors.Is(err, db.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "get failed: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, toAPI(row, isAdmin(r, cfg)))
	})
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/results/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/results/
git commit -m "feat(results): GET /api/results/:public_id"
```

---

### Task 12: `DELETE /api/results/:public_id`

**Files:**
- Modify: `internal/results/handler.go` (replace `deleteOne` stub)
- Modify: `internal/results/handler_test.go` (append test)

- [ ] **Step 1: Add the failing tests**

Append:
```go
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/results/...`
Expected: FAIL.

- [ ] **Step 3: Replace the `deleteOne` stub**

```go
func deleteOne(conn *sql.DB) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("public_id")
		err := db.DeleteByPublicID(conn, pid)
		if errors.Is(err, db.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "delete failed: " + err.Error()})
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/results/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/results/
git commit -m "feat(results): DELETE /api/results/:public_id"
```

---

### Task 13: `GET /api/results.csv` (export)

**Files:**
- Create: `internal/results/csv.go`
- Modify: `internal/results/handler.go` (replace `csvExport` stub)
- Modify: `internal/results/handler_test.go` (append test)

- [ ] **Step 1: Add the failing test**

Append:
```go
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
```

Add `"strings"` to imports if not present.

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/results/...`
Expected: FAIL.

- [ ] **Step 3: Write `internal/results/csv.go`**

```go
package results

import (
	"encoding/csv"
	"fmt"
	"io"
	"strconv"
	"time"

	"github.com/seitzbg/speedtest/internal/db"
)

var csvHeader = []string{
	"public_id", "started_at", "duration_ms",
	"download_mbps", "upload_mbps",
	"latency_ms", "jitter_ms", "loaded_latency_ms",
	"user_agent", "created_at",
}

// writeCSV streams rows as CSV. client_ip is omitted (always — CSV export
// is not gated by admin token; if you need IPs in your export, query the DB
// directly).
func writeCSV(w io.Writer, rows []*db.Result) error {
	cw := csv.NewWriter(w)
	if err := cw.Write(csvHeader); err != nil {
		return err
	}
	for _, r := range rows {
		loaded := ""
		if r.LoadedLatencyMs != nil {
			loaded = strconv.FormatFloat(*r.LoadedLatencyMs, 'f', -1, 64)
		}
		rec := []string{
			r.PublicID,
			r.StartedAt.UTC().Format(time.RFC3339),
			strconv.FormatInt(r.DurationMs, 10),
			strconv.FormatFloat(r.DownloadMbps, 'f', -1, 64),
			strconv.FormatFloat(r.UploadMbps, 'f', -1, 64),
			strconv.FormatFloat(r.LatencyMs, 'f', -1, 64),
			strconv.FormatFloat(r.JitterMs, 'f', -1, 64),
			loaded,
			r.UserAgent,
			r.CreatedAt.UTC().Format(time.RFC3339),
		}
		if err := cw.Write(rec); err != nil {
			return fmt.Errorf("write row: %w", err)
		}
	}
	cw.Flush()
	return cw.Error()
}
```

- [ ] **Step 4: Replace the `csvExport` stub in `handler.go`**

```go
func csvExport(conn *sql.DB, cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		params := db.ListParams{Limit: 500}
		rows, err := db.List(conn, params)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "list failed: " + err.Error()})
			return
		}
		w.Header().Set("Content-Type", "text/csv")
		w.Header().Set("Content-Disposition", `attachment; filename="speedtest-history.csv"`)
		if err := writeCSV(w, rows); err != nil {
			// Headers are already sent; we can only abort the connection.
			return
		}
	})
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `go test ./internal/results/...`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add internal/results/
git commit -m "feat(results): GET /api/results.csv export"
```

---

### Task 14: Admin token unlocks `client_ip` field

**Files:**
- Modify: `internal/results/handler_test.go` (append test)

The `isAdmin` and `toAPI` machinery is already wired in Task 9. This task just verifies it works end-to-end on every read endpoint.

- [ ] **Step 1: Add the failing tests**

Append:
```go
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
}
```

- [ ] **Step 2: Run test to verify it passes**

Run: `go test ./internal/results/...`
Expected: PASS — the wiring is already in place.

If it fails: re-read Task 9 to verify `isAdmin` and `toAPI` are called consistently from every read path.

- [ ] **Step 3: Commit**

```bash
git add internal/results/
git commit -m "test(results): admin token gates client_ip exposure"
```

---

## Phase 4 — Server wiring

### Task 15: Config struct from env vars

**Files:**
- Create: `internal/config/config.go`
- Create: `internal/config/config_test.go`

- [ ] **Step 1: Write the failing test**

```go
package config

import (
	"testing"
)

func TestLoad_Defaults(t *testing.T) {
	getenv := func(string) string { return "" } // pure: no real env reads
	c, err := Load(getenv)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if c.Listen != ":8080" {
		t.Errorf("Listen=%q, want :8080", c.Listen)
	}
	if c.DBPath != "/data/speedtest.db" {
		t.Errorf("DBPath=%q", c.DBPath)
	}
	if c.MaxDownBytes != 1<<30 {
		t.Errorf("MaxDownBytes=%d, want 1 GiB", c.MaxDownBytes)
	}
	if c.MaxUpBytes != 1<<30 {
		t.Errorf("MaxUpBytes=%d", c.MaxUpBytes)
	}
	if c.IgnoreXFF {
		t.Error("IgnoreXFF should default false")
	}
	if c.AdminToken != "" {
		t.Errorf("AdminToken=%q, want empty", c.AdminToken)
	}
	if c.LogLevel != "info" {
		t.Errorf("LogLevel=%q", c.LogLevel)
	}
}

func TestLoad_Overrides(t *testing.T) {
	env := map[string]string{
		"SPEEDTEST_LISTEN":           ":9090",
		"SPEEDTEST_DB_PATH":          "/tmp/x.db",
		"SPEEDTEST_MAX_DOWN_BYTES":   "1024",
		"SPEEDTEST_MAX_UP_BYTES":     "2048",
		"SPEEDTEST_IGNORE_FORWARDED": "true",
		"SPEEDTEST_ADMIN_TOKEN":      "secret",
		"SPEEDTEST_LOG_LEVEL":        "debug",
	}
	c, err := Load(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if c.Listen != ":9090" || c.DBPath != "/tmp/x.db" || c.MaxDownBytes != 1024 ||
		c.MaxUpBytes != 2048 || !c.IgnoreXFF || c.AdminToken != "secret" || c.LogLevel != "debug" {
		t.Errorf("got %+v", c)
	}
}

func TestLoad_InvalidInt(t *testing.T) {
	env := map[string]string{"SPEEDTEST_MAX_DOWN_BYTES": "notanumber"}
	if _, err := Load(func(k string) string { return env[k] }); err == nil {
		t.Error("expected error for non-numeric MAX_DOWN_BYTES")
	}
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/config/...`
Expected: FAIL — `Load undefined`.

- [ ] **Step 3: Write `internal/config/config.go`**

```go
// Package config loads runtime configuration from environment variables.
package config

import (
	"fmt"
	"strconv"
)

// Config holds resolved runtime config.
type Config struct {
	Listen       string
	DBPath       string
	MaxDownBytes int64
	MaxUpBytes   int64
	IgnoreXFF    bool
	AdminToken   string
	LogLevel     string
}

// Load reads config from the provided getenv function. Pass os.Getenv at
// runtime; pass a map-backed lookup in tests to keep them hermetic.
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Listen:       def(getenv("SPEEDTEST_LISTEN"), ":8080"),
		DBPath:       def(getenv("SPEEDTEST_DB_PATH"), "/data/speedtest.db"),
		MaxDownBytes: 1 << 30,
		MaxUpBytes:   1 << 30,
		IgnoreXFF:    parseBool(getenv("SPEEDTEST_IGNORE_FORWARDED")),
		AdminToken:   getenv("SPEEDTEST_ADMIN_TOKEN"),
		LogLevel:     def(getenv("SPEEDTEST_LOG_LEVEL"), "info"),
	}
	if v := getenv("SPEEDTEST_MAX_DOWN_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return c, fmt.Errorf("SPEEDTEST_MAX_DOWN_BYTES: %w", err)
		}
		c.MaxDownBytes = n
	}
	if v := getenv("SPEEDTEST_MAX_UP_BYTES"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return c, fmt.Errorf("SPEEDTEST_MAX_UP_BYTES: %w", err)
		}
		c.MaxUpBytes = n
	}
	return c, nil
}

func def(v, fallback string) string {
	if v == "" {
		return fallback
	}
	return v
}

func parseBool(v string) bool {
	switch v {
	case "1", "true", "TRUE", "True", "yes", "YES":
		return true
	}
	return false
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/config/...`
Expected: PASS — all 3 subtests.

- [ ] **Step 5: Commit**

```bash
git add internal/config/
git commit -m "feat(config): env-driven Config.Load with sane defaults"
```

---

### Task 16: Embedded SPA handler (placeholder dist/)

**Files:**
- Create: `internal/server/static.go`
- Create: `internal/server/dist/index.html` (placeholder; replaced by real build later)
- Create: `internal/server/dist/.gitkeep`
- Create: `internal/server/static_test.go`
- Modify: `.gitignore` (gitignore real build output but keep placeholder index.html)

**Embed strategy:** Go's `//go:embed` paths must be within the embedding package's directory and cannot use `..`. So we put the embedded directory at `internal/server/dist/` rather than `web/dist/`. The frontend builds output to `web/dist/`, and a copy step (in Dockerfile and dev workflow) populates `internal/server/dist/` before `go build` / `go test`.

We commit a placeholder `index.html` so `go test` and `go build` always succeed; the real frontend build overwrites it.

- [ ] **Step 1: Create the placeholder embed directory**

```bash
mkdir -p internal/server/dist
```

`internal/server/dist/index.html`:
```html
<!doctype html>
<html><head><meta charset="utf-8"><title>speedtest</title></head>
<body>Frontend not built yet. Run <code>pnpm -C web build && cp -r web/dist/* internal/server/dist/</code>.</body></html>
```

`internal/server/dist/.gitkeep` (empty file).

Append to `.gitignore`:
```
# Embed dir: keep placeholder index.html, ignore everything else (real build output)
internal/server/dist/assets/
internal/server/dist/*.js
internal/server/dist/*.css
internal/server/dist/*.map
internal/server/dist/*.svg
internal/server/dist/*.png
internal/server/dist/*.ico
internal/server/dist/*.woff*
```

- [ ] **Step 2: Write the failing test**

`internal/server/static_test.go`:
```go
package server

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestStaticServesIndex(t *testing.T) {
	h := Static()

	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "speedtest") {
		t.Errorf("body missing app marker: %q", rec.Body.String())
	}
}

func TestStaticSPAFallback(t *testing.T) {
	h := Static()

	// SPA route — file doesn't exist on disk but should fall back to index.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/r/some-public-id", nil)
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("status=%d, want 200 (SPA fallback)", rec.Code)
	}
}
```

- [ ] **Step 3: Run test to verify it fails**

Run: `go test ./internal/server/...`
Expected: FAIL — `Static undefined`.

- [ ] **Step 4: Write `internal/server/static.go`**

```go
package server

import (
	"embed"
	"io/fs"
	"net/http"
	"strings"
)

//go:embed all:dist
var embedded embed.FS

// Static returns a handler that serves the embedded SPA. Requests for
// missing files fall back to index.html so client-side routing works.
func Static() http.Handler {
	sub, err := fs.Sub(embedded, "dist")
	if err != nil {
		// Compile-time embed makes this unreachable.
		panic(err)
	}
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Asset-like paths go through the file server. Everything else gets
		// index.html (SPA fallback).
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path == "" || isAsset(path) {
			fileServer.ServeHTTP(w, r)
			return
		}
		// Try the file; if it doesn't exist, fall back to index.
		if _, err := fs.Stat(sub, path); err == nil {
			fileServer.ServeHTTP(w, r)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = "/"
		fileServer.ServeHTTP(w, r2)
	})
}

func isAsset(path string) bool {
	for _, ext := range []string{".js", ".css", ".map", ".ico", ".png", ".svg", ".jpg", ".woff", ".woff2", ".ttf"} {
		if strings.HasSuffix(path, ext) {
			return true
		}
	}
	return strings.HasPrefix(path, "assets/")
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `go test ./internal/server/...`
Expected: PASS — both subtests. The placeholder `index.html` from Step 1 contains the word "speedtest" which `TestStaticServesIndex` looks for, and `TestStaticSPAFallback` works because unknown paths fall back to the same index.

- [ ] **Step 6: Commit**

```bash
git add internal/server/ .gitignore
git commit -m "feat(server): embed.FS-backed SPA serving with route fallback"
```

---

### Task 17: Healthz handler

**Files:**
- Create: `internal/server/health.go`
- Create: `internal/server/health_test.go`

- [ ] **Step 1: Write the failing test**

```go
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `go test ./internal/server/...`
Expected: FAIL — `Health undefined`.

- [ ] **Step 3: Write `internal/server/health.go`**

```go
package server

import (
	"database/sql"
	"encoding/json"
	"net/http"
)

// Health returns a handler that 200s when the DB is reachable, 503 otherwise.
func Health(conn *sql.DB) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if err := conn.PingContext(r.Context()); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": err.Error()})
			return
		}
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	})
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `go test ./internal/server/...`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/server/
git commit -m "feat(server): /healthz with DB ping"
```

---

### Task 18: Server router + main wiring

**Files:**
- Create: `internal/server/server.go`
- Create: `cmd/speedtest/main.go`

- [ ] **Step 1: Write `internal/server/server.go`**

```go
package server

import (
	"database/sql"
	"net/http"
	"os"

	"github.com/seitzbg/speedtest/internal/config"
	"github.com/seitzbg/speedtest/internal/measure"
	"github.com/seitzbg/speedtest/internal/results"
)

// New constructs the top-level HTTP handler combining all routes.
func New(cfg config.Config, conn *sql.DB) http.Handler {
	hostname, _ := os.Hostname()
	metaCfg := measure.MetaConfig{
		Hostname:  hostname,
		Version:   AppVersion,
		IgnoreXFF: cfg.IgnoreXFF,
	}

	mux := http.NewServeMux()

	// Measurement endpoints (cf-speedtest compatible).
	mux.Handle("GET /__ping", measure.Ping())
	mux.Handle("GET /__down", measure.Down(measure.DownConfig{MaxBytes: cfg.MaxDownBytes}))
	mux.Handle("POST /__up", measure.Up(measure.UpConfig{MaxBytes: cfg.MaxUpBytes}))
	mux.Handle("GET /__meta", measure.Meta(metaCfg))
	mux.Handle("GET /__trace", measure.Trace(metaCfg))

	// App API.
	mux.Handle("/api/", results.New(conn, results.Config{
		IgnoreXFF:  cfg.IgnoreXFF,
		AdminToken: cfg.AdminToken,
	}))

	// Health.
	mux.Handle("GET /healthz", Health(conn))

	// SPA / static fallback (must be last).
	mux.Handle("/", Static())

	return logging(mux)
}

// AppVersion can be overridden via -ldflags="-X github.com/.../server.AppVersion=v0.1.0".
var AppVersion = "dev"

// logging is a minimal access-log middleware.
func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Skip the noisy measurement endpoints to avoid filling logs.
		next.ServeHTTP(w, r)
	})
}
```

- [ ] **Step 2: Write `cmd/speedtest/main.go`**

```go
// Command speedtest is the self-hosted speedtest server.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/seitzbg/speedtest/internal/config"
	"github.com/seitzbg/speedtest/internal/db"
	"github.com/seitzbg/speedtest/internal/server"
)

func main() {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		slog.Error("load config", "err", err)
		os.Exit(2)
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: parseLevel(cfg.LogLevel),
	}))
	slog.SetDefault(logger)

	conn, err := db.Open(cfg.DBPath)
	if err != nil {
		logger.Error("open db", "err", err, "path", cfg.DBPath)
		os.Exit(1)
	}
	defer conn.Close()
	if err := db.Migrate(conn); err != nil {
		logger.Error("migrate", "err", err)
		os.Exit(1)
	}

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           server.New(cfg, conn),
		ReadHeaderTimeout: 10 * time.Second,
		// No ReadTimeout/WriteTimeout: uploads/downloads can run for minutes.
	}

	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()

	go func() {
		logger.Info("listening", "addr", cfg.Listen, "version", server.AppVersion)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server", "err", err)
			cancel()
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("shutdown", "err", err)
	}
	logger.Info("bye")
}

func parseLevel(s string) slog.Level {
	switch s {
	case "debug":
		return slog.LevelDebug
	case "warn":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
```

- [ ] **Step 3: Build the full binary to verify wiring**

Run:
```bash
go build -o /tmp/speedtest-build-check ./cmd/speedtest && rm /tmp/speedtest-build-check
```
Expected: clean compilation, no output.

- [ ] **Step 4: Run all backend tests**

Run: `go test ./...`
Expected: PASS for every package.

- [ ] **Step 5: Smoke-test the running binary**

Set `SPEEDTEST_DB_PATH` to a tmp file, start the server, hit each measurement endpoint:
```bash
SPEEDTEST_DB_PATH=/tmp/st-smoke.db go run ./cmd/speedtest &
SERVER_PID=$!
sleep 1

curl -s -o /dev/null -w "%{http_code} ping\n" http://localhost:8080/__ping
curl -s -o /dev/null -w "%{http_code} down %{size_download}\n" "http://localhost:8080/__down?bytes=1024"
curl -s -o /dev/null -w "%{http_code} up\n" -X POST --data-binary "@/etc/hosts" http://localhost:8080/__up
curl -s http://localhost:8080/__meta
echo
curl -s http://localhost:8080/__trace
curl -s http://localhost:8080/healthz

kill $SERVER_PID
rm -f /tmp/st-smoke.db /tmp/st-smoke.db-shm /tmp/st-smoke.db-wal
```
Expected:
- `204 ping`
- `200 down 1024`
- `204 up`
- JSON with `clientIp`, `hostname`, `version`
- `text/plain` `ip=...` lines
- `{"ok":true}`

- [ ] **Step 6: Commit**

```bash
git add cmd/ internal/server/server.go
git commit -m "feat: wire server router and main entrypoint"
```

---

## Phase 5 — Frontend scaffold and lib code

### Task 19: Vite + React + TS + Tailwind scaffold

**Files:**
- Create: `web/package.json`
- Create: `web/tsconfig.json`
- Create: `web/vite.config.ts`
- Create: `web/tailwind.config.js`
- Create: `web/postcss.config.js`
- Create: `web/index.html`
- Create: `web/src/main.tsx`
- Create: `web/src/App.tsx`
- Create: `web/src/index.css`

- [ ] **Step 1: Write `web/package.json`**

```json
{
  "name": "speedtest-web",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@cloudflare/speedtest": "^1.4.0",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-router-dom": "^6.26.0",
    "uplot": "^1.6.31"
  },
  "devDependencies": {
    "@types/react": "^18.3.5",
    "@types/react-dom": "^18.3.0",
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.41",
    "tailwindcss": "^3.4.10",
    "typescript": "^5.5.4",
    "vite": "^5.4.2"
  }
}
```

- [ ] **Step 2: Write `web/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "isolatedModules": true,
    "resolveJsonModule": true,
    "outDir": "dist",
    "noEmit": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Write `web/vite.config.ts`**

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/__ping': 'http://localhost:8080',
      '/__down': 'http://localhost:8080',
      '/__up':   'http://localhost:8080',
      '/__meta': 'http://localhost:8080',
      '/__trace': 'http://localhost:8080',
      '/api':    'http://localhost:8080',
    },
  },
});
```

- [ ] **Step 4: Write `web/tailwind.config.js`**

```js
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
};
```

- [ ] **Step 5: Write `web/postcss.config.js`**

```js
export default {
  plugins: { tailwindcss: {}, autoprefixer: {} },
};
```

- [ ] **Step 6: Write `web/index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>speedtest</title>
  </head>
  <body class="bg-slate-950 text-slate-100">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 7: Write `web/src/index.css`**

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@import 'uplot/dist/uPlot.min.css';

html, body, #root { height: 100%; }
```

- [ ] **Step 8: Write `web/src/main.tsx`**

```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
```

- [ ] **Step 9: Write a placeholder `web/src/App.tsx`**

```tsx
import { Routes, Route } from 'react-router-dom';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<div className="p-6">Home (placeholder)</div>} />
      <Route path="/r/:publicId" element={<div className="p-6">Result (placeholder)</div>} />
    </Routes>
  );
}
```

- [ ] **Step 10: Install and verify build**

Run:
```bash
cd web && pnpm install && pnpm build && cd ..
```
Expected: `web/dist/` populated with `index.html` + `assets/`.

If pnpm is not installed, run `npm i -g pnpm` first or use `npm install && npm run build`.

- [ ] **Step 11: Commit**

```bash
git add web/
git commit -m "feat(web): Vite + React + TS + Tailwind scaffold"
```

---

### Task 20: Frontend lib code (`api.ts`, `myTests.ts`, `speedtest.ts`)

**Files:**
- Create: `web/src/api.ts`
- Create: `web/src/lib/myTests.ts`
- Create: `web/src/lib/speedtest.ts`

These three are non-visual TS modules that the components consume.

- [ ] **Step 1: Write `web/src/api.ts`**

```ts
// API client for /api/results* and /__meta. Throws on non-2xx.

export type Result = {
  public_id: string;
  started_at: string;
  duration_ms: number;
  download_mbps: number;
  upload_mbps: number;
  latency_ms: number;
  jitter_ms: number;
  loaded_latency_ms: number | null;
  user_agent: string;
  created_at: string;
  client_ip?: string; // present only with admin token
};

export type Meta = {
  clientIp: string;
  hostname: string;
  version: string;
};

async function expectOk(res: Response): Promise<void> {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
}

export async function fetchMeta(): Promise<Meta> {
  const res = await fetch('/__meta');
  await expectOk(res);
  return res.json();
}

export type ResultInput = Omit<Result, 'public_id' | 'user_agent' | 'created_at' | 'client_ip'>;

export async function postResult(input: ResultInput): Promise<Result> {
  const res = await fetch('/api/results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  await expectOk(res);
  return res.json();
}

export async function listResults(limit = 50): Promise<Result[]> {
  const res = await fetch(`/api/results?limit=${limit}`);
  await expectOk(res);
  const body = await res.json();
  return body.results ?? [];
}

export async function getResult(publicId: string): Promise<Result> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`);
  await expectOk(res);
  return res.json();
}

export async function deleteResult(publicId: string): Promise<void> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`, { method: 'DELETE' });
  await expectOk(res);
}
```

- [ ] **Step 2: Write `web/src/lib/myTests.ts`**

```ts
// Tracks the public_ids of tests this browser ran, for the "Mine" history filter.

const KEY = 'speedtest:my-tests';
const MAX = 1000; // hard cap on stored IDs

export function getMyTests(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function addMyTest(publicId: string): void {
  const ids = getMyTests();
  if (ids.includes(publicId)) return;
  ids.unshift(publicId);
  if (ids.length > MAX) ids.length = MAX;
  localStorage.setItem(KEY, JSON.stringify(ids));
}

export function removeMyTest(publicId: string): void {
  const ids = getMyTests().filter((id) => id !== publicId);
  localStorage.setItem(KEY, JSON.stringify(ids));
}
```

- [ ] **Step 3: Write `web/src/lib/speedtest.ts`**

```ts
// Wrapper around @cloudflare/speedtest configured to point at our endpoints.
// The library hits its serverInfoApiUrl (default cloudflare cdn-cgi/trace)
// for IP/colo info; we point it at our /__trace endpoint.

import SpeedTest, { type Results } from '@cloudflare/speedtest';

export type LiveSample = {
  // unix ms since the test started
  t: number;
  // current measured Mbps (download phase) or Mbps up (upload phase) or 0 otherwise
  mbps: number;
};

export type RunOptions = {
  onSample: (s: LiveSample) => void;
  onPhase: (phase: string) => void;
};

export type FinalResults = {
  download_mbps: number;
  upload_mbps: number;
  latency_ms: number;
  jitter_ms: number;
  loaded_latency_ms: number | null;
  duration_ms: number;
};

// Convert the library's bps to Mbps and guard against undefined.
function toMbps(bps: number | undefined): number {
  return bps == null ? 0 : bps / 1_000_000;
}

export function run(opts: RunOptions): Promise<FinalResults> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const engine = new SpeedTest({
      autoStart: false,
      downloadApiUrl: '/__down',
      uploadApiUrl: '/__up',
      serverInfoApiUrl: '/__trace',
      measureDownloadLoadedLatency: true,
      measurements: [
        { type: 'latency', numPackets: 1 },
        { type: 'latency', numPackets: 20 },
        { type: 'download', bytes: 1e5, count: 9 },
        { type: 'download', bytes: 1e6, count: 8 },
        { type: 'upload', bytes: 1e5, count: 8 },
        { type: 'upload', bytes: 1e6, count: 6 },
        { type: 'download', bytes: 1e7, count: 6 },
        { type: 'upload', bytes: 1e7, count: 4 },
        { type: 'download', bytes: 2.5e7, count: 4 },
        { type: 'upload', bytes: 2.5e7, count: 4 },
        { type: 'download', bytes: 1e8, count: 3 },
      ],
    });

    engine.onResultsChange = ({ type }) => {
      opts.onPhase(type);
      // Sample whichever direction is currently producing data.
      const r = engine.results as Results;
      let mbps = 0;
      if (type === 'download') mbps = toMbps(r.getDownloadBandwidth());
      else if (type === 'upload') mbps = toMbps(r.getUploadBandwidth());
      opts.onSample({ t: Date.now() - start, mbps });
    };

    engine.onError = (err: unknown) => reject(err);

    engine.onFinish = (r) => {
      resolve({
        download_mbps: toMbps(r.getDownloadBandwidth()),
        upload_mbps: toMbps(r.getUploadBandwidth()),
        latency_ms: r.getUnloadedLatency() ?? 0,
        jitter_ms: r.getUnloadedJitter() ?? 0,
        loaded_latency_ms: r.getDownLoadedLatency() ?? null,
        duration_ms: Date.now() - start,
      });
    };

    engine.play();
  });
}
```

NOTE: The `@cloudflare/speedtest` API surface (option keys, getter names) may differ slightly across versions. If the build fails on a missing method, consult the npm package's type definitions in `web/node_modules/@cloudflare/speedtest/dist/index.d.ts` and adjust the property names. The shape above matches v1.4.x.

- [ ] **Step 4: Verify the frontend still builds**

Run:
```bash
cd web && pnpm build && cd ..
```
Expected: clean build, no TS errors.

If TS errors complain about `@cloudflare/speedtest` types: open `web/node_modules/@cloudflare/speedtest/dist/index.d.ts` and adjust the import / call sites to match. Common deltas: `getResults()` may be the access pattern instead of the `results` property; getter names sometimes drop the `getX()` form for `xMbps` properties.

- [ ] **Step 5: Commit**

```bash
git add web/src/api.ts web/src/lib/
git commit -m "feat(web): api client, myTests localStorage, speedtest engine wrapper"
```

---

## Phase 6 — Frontend components and routes

### Task 21: Display components (StatCards, Gauge, ShareLink)

**Files:**
- Create: `web/src/components/StatCards.tsx`
- Create: `web/src/components/Gauge.tsx`
- Create: `web/src/components/ShareLink.tsx`

These three are stateless presentational components.

- [ ] **Step 1: Write `web/src/components/StatCards.tsx`**

```tsx
type Stats = {
  downloadMbps: number;
  uploadMbps: number;
  latencyMs: number;
  jitterMs: number;
  loadedLatencyMs: number | null;
};

function fmt(n: number, digits = 2): string {
  if (!isFinite(n)) return '—';
  return n.toFixed(digits);
}

function Card({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <div className="text-3xl font-semibold tabular-nums">{value}</div>
        <div className="text-sm text-slate-400">{unit}</div>
      </div>
    </div>
  );
}

export default function StatCards({ stats }: { stats: Stats }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Card label="Download" value={fmt(stats.downloadMbps)} unit="Mbps" />
      <Card label="Upload" value={fmt(stats.uploadMbps)} unit="Mbps" />
      <Card label="Latency" value={fmt(stats.latencyMs, 1)} unit="ms" />
      <Card
        label="Jitter / Loaded"
        value={`${fmt(stats.jitterMs, 1)} / ${stats.loadedLatencyMs == null ? '—' : fmt(stats.loadedLatencyMs, 1)}`}
        unit="ms"
      />
    </div>
  );
}
```

- [ ] **Step 2: Write `web/src/components/Gauge.tsx`**

```tsx
// Static SVG gauge: 270° arc, current value as a needle. No animation library.

type Props = {
  /** Current Mbps */
  value: number;
  /** Visual upper bound; the needle clamps here */
  max?: number;
  /** Phase label shown under the number */
  label?: string;
};

export default function Gauge({ value, max = 1000, label = 'Mbps' }: Props) {
  const clamped = Math.max(0, Math.min(value, max));
  const pct = clamped / max;
  // 270 degree arc, starting at -135deg (bottom-left) ending at +135deg.
  const startAngle = -135;
  const endAngle = 135;
  const angle = startAngle + pct * (endAngle - startAngle);

  // SVG geometry.
  const cx = 100;
  const cy = 100;
  const r = 80;

  // Convert angle (deg) to (x,y) on the arc.
  function pt(deg: number) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }
  const start = pt(startAngle);
  const end = pt(endAngle);
  const needle = pt(angle);

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 200 200" className="w-56 h-56">
        {/* Track */}
        <path
          d={`M ${start.x} ${start.y} A ${r} ${r} 0 1 1 ${end.x} ${end.y}`}
          fill="none"
          stroke="#1e293b"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Active arc */}
        <path
          d={`M ${start.x} ${start.y} A ${r} ${r} 0 ${pct > 0.5 ? 1 : 0} 1 ${needle.x} ${needle.y}`}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Needle */}
        <line x1={cx} y1={cy} x2={needle.x} y2={needle.y} stroke="#f8fafc" strokeWidth="2" />
        <circle cx={cx} cy={cy} r="4" fill="#f8fafc" />
      </svg>
      <div className="text-4xl font-semibold tabular-nums">{value.toFixed(1)}</div>
      <div className="text-sm text-slate-400">{label}</div>
    </div>
  );
}
```

- [ ] **Step 3: Write `web/src/components/ShareLink.tsx`**

```tsx
import { useState } from 'react';

export default function ShareLink({ publicId }: { publicId: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/r/${publicId}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Older browsers / non-https: fall back to a prompt.
      window.prompt('Copy this URL:', url);
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-slate-400">Share:</span>
      <button
        onClick={copy}
        className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 font-mono text-xs"
        title="Copy share URL"
      >
        {copied ? 'Copied!' : url}
      </button>
    </div>
  );
}
```

- [ ] **Step 4: Verify the frontend still builds**

Run: `cd web && pnpm build && cd ..`
Expected: clean build.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/
git commit -m "feat(web): StatCards, Gauge, ShareLink display components"
```

---

### Task 22: LiveChart (uPlot) component

**Files:**
- Create: `web/src/components/LiveChart.tsx`

- [ ] **Step 1: Write `web/src/components/LiveChart.tsx`**

```tsx
import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';

type Props = {
  /** Aligned series: [time-seconds-from-start, mbps] */
  samples: { t: number; mbps: number }[];
  /** Visual max for the y-axis */
  yMax?: number;
};

export default function LiveChart({ samples, yMax }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);

  // Initialize once.
  useEffect(() => {
    if (!containerRef.current) return;
    const opts: Options = {
      width: containerRef.current.clientWidth,
      height: 180,
      padding: [8, 8, 8, 8],
      scales: {
        x: { time: false },
        y: { auto: yMax == null, range: yMax == null ? undefined : [0, yMax] },
      },
      axes: [
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' }, label: 'Mbps' },
      ],
      series: [
        {},
        {
          label: 'Mbps',
          stroke: '#38bdf8',
          width: 2,
          fill: 'rgba(56,189,248,0.12)',
        },
      ],
    };
    const data: AlignedData = [[], []];
    plotRef.current = new uPlot(opts, data, containerRef.current);

    const onResize = () => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 180 });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [yMax]);

  // Push new data on samples change.
  useEffect(() => {
    if (!plotRef.current) return;
    const xs = samples.map((s) => s.t / 1000);
    const ys = samples.map((s) => s.mbps);
    plotRef.current.setData([xs, ys] as AlignedData);
  }, [samples]);

  return <div ref={containerRef} className="w-full" />;
}
```

- [ ] **Step 2: Verify build**

Run: `cd web && pnpm build && cd ..`
Expected: clean build.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/LiveChart.tsx
git commit -m "feat(web): LiveChart uPlot wrapper for streaming Mbps"
```

---

### Task 23: History component

**Files:**
- Create: `web/src/components/History.tsx`

- [ ] **Step 1: Write `web/src/components/History.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listResults, deleteResult, type Result } from '../api';
import { getMyTests, removeMyTest } from '../lib/myTests';

type Filter = 'mine' | 'all';

export default function History({ refreshKey }: { refreshKey: number }) {
  const [filter, setFilter] = useState<Filter>('mine');
  const [rows, setRows] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listResults(50)
      .then((rs) => {
        if (cancelled) return;
        setRows(rs);
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  async function onDelete(publicId: string) {
    if (!confirm('Delete this test result?')) return;
    try {
      await deleteResult(publicId);
      removeMyTest(publicId);
      setRows((r) => r.filter((x) => x.public_id !== publicId));
    } catch (e) {
      alert('Delete failed: ' + e);
    }
  }

  const myIds = new Set(getMyTests());
  const visible = filter === 'mine' ? rows.filter((r) => myIds.has(r.public_id)) : rows;

  return (
    <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold">History</h2>
        <div className="flex gap-1 text-sm">
          <button
            onClick={() => setFilter('mine')}
            className={`px-3 py-1 rounded ${filter === 'mine' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            Mine
          </button>
          <button
            onClick={() => setFilter('all')}
            className={`px-3 py-1 rounded ${filter === 'all' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            All on this server
          </button>
        </div>
      </div>

      {error && <div className="text-rose-400 text-sm">Failed to load history: {error}</div>}

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {filter === 'mine' ? 'No tests run from this browser yet.' : 'No tests recorded yet.'}
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-slate-400 text-xs uppercase">
            <tr>
              <th className="text-left py-1">When</th>
              <th className="text-right py-1">Down</th>
              <th className="text-right py-1">Up</th>
              <th className="text-right py-1">Latency</th>
              <th className="text-right py-1">Jitter</th>
              <th className="text-right py-1"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.public_id} className="border-t border-slate-800">
                <td className="py-2">
                  <Link to={`/r/${r.public_id}`} className="text-sky-400 hover:underline">
                    {new Date(r.started_at).toLocaleString()}
                  </Link>
                </td>
                <td className="text-right tabular-nums">{r.download_mbps.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.upload_mbps.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.latency_ms.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.jitter_ms.toFixed(1)}</td>
                <td className="text-right">
                  <button
                    onClick={() => onDelete(r.public_id)}
                    className="text-slate-500 hover:text-rose-400"
                    title="Delete"
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify build**

Run: `cd web && pnpm build && cd ..`
Expected: clean build.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/History.tsx
git commit -m "feat(web): History panel with Mine/All filter and delete"
```

---

### Task 24: Home route

**Files:**
- Create: `web/src/routes/Home.tsx`
- Modify: `web/src/App.tsx`

- [ ] **Step 1: Write `web/src/routes/Home.tsx`**

```tsx
import { useEffect, useState } from 'react';
import StatCards from '../components/StatCards';
import Gauge from '../components/Gauge';
import LiveChart from '../components/LiveChart';
import History from '../components/History';
import ShareLink from '../components/ShareLink';
import { run, type LiveSample, type FinalResults } from '../lib/speedtest';
import { fetchMeta, postResult, type Meta } from '../api';
import { addMyTest } from '../lib/myTests';

type State =
  | { kind: 'idle' }
  | { kind: 'running'; phase: string; samples: LiveSample[]; partial: Partial<FinalResults> }
  | { kind: 'done'; final: FinalResults; samples: LiveSample[]; publicId: string }
  | { kind: 'error'; message: string };

export default function Home() {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [meta, setMeta] = useState<Meta | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  useEffect(() => {
    fetchMeta().then(setMeta).catch(() => {});
  }, []);

  async function onStart() {
    const samples: LiveSample[] = [];
    const partial: Partial<FinalResults> = {};
    setState({ kind: 'running', phase: 'starting', samples, partial });

    try {
      const final = await run({
        onSample: (s) => {
          samples.push(s);
          setState((prev) =>
            prev.kind === 'running' ? { ...prev, samples: [...samples] } : prev,
          );
        },
        onPhase: (phase) => {
          setState((prev) => (prev.kind === 'running' ? { ...prev, phase } : prev));
        },
      });

      const startedAt = new Date(Date.now() - final.duration_ms).toISOString();
      const saved = await postResult({
        started_at: startedAt,
        duration_ms: final.duration_ms,
        download_mbps: final.download_mbps,
        upload_mbps: final.upload_mbps,
        latency_ms: final.latency_ms,
        jitter_ms: final.jitter_ms,
        loaded_latency_ms: final.loaded_latency_ms,
      });
      addMyTest(saved.public_id);
      setState({ kind: 'done', final, samples, publicId: saved.public_id });
      setHistoryKey((k) => k + 1);
    } catch (e: any) {
      setState({ kind: 'error', message: String(e?.message ?? e) });
    }
  }

  // Derive current values for display.
  const liveStats =
    state.kind === 'running'
      ? {
          downloadMbps: state.partial.download_mbps ?? 0,
          uploadMbps: state.partial.upload_mbps ?? 0,
          latencyMs: state.partial.latency_ms ?? 0,
          jitterMs: state.partial.jitter_ms ?? 0,
          loadedLatencyMs: state.partial.loaded_latency_ms ?? null,
        }
      : state.kind === 'done'
        ? {
            downloadMbps: state.final.download_mbps,
            uploadMbps: state.final.upload_mbps,
            latencyMs: state.final.latency_ms,
            jitterMs: state.final.jitter_ms,
            loadedLatencyMs: state.final.loaded_latency_ms,
          }
        : { downloadMbps: 0, uploadMbps: 0, latencyMs: 0, jitterMs: 0, loadedLatencyMs: null };

  const samples = state.kind === 'running' || state.kind === 'done' ? state.samples : [];
  const liveMbps = samples.length > 0 ? samples[samples.length - 1].mbps : 0;

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-semibold">speedtest</h1>
          {meta && (
            <p className="text-sm text-slate-400">
              Testing from <span className="font-mono">{meta.clientIp}</span> against{' '}
              <span className="font-mono">{meta.hostname}</span>
            </p>
          )}
        </div>
        <button
          onClick={onStart}
          disabled={state.kind === 'running'}
          className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 px-6 py-3 font-semibold"
        >
          {state.kind === 'running' ? 'Running…' : state.kind === 'done' ? 'Run again' : 'Start test'}
        </button>
      </header>

      <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-6 flex flex-col items-center gap-4">
        <Gauge value={liveMbps} label={state.kind === 'running' ? state.phase : 'Mbps'} />
        <div className="w-full">
          <LiveChart samples={samples} />
        </div>
      </div>

      <StatCards stats={liveStats} />

      {state.kind === 'done' && <ShareLink publicId={state.publicId} />}
      {state.kind === 'error' && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Error: {state.message}
        </div>
      )}

      <History refreshKey={historyKey} />
    </div>
  );
}
```

- [ ] **Step 2: Replace `web/src/App.tsx` placeholder content**

```tsx
import { Routes, Route } from 'react-router-dom';
import Home from './routes/Home';
import Result from './routes/Result';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:publicId" element={<Result />} />
    </Routes>
  );
}
```

(Result route is created in the next task; the import will fail to build until then. Do Tasks 24 and 25 together before re-running `pnpm build`.)

- [ ] **Step 3: Commit (interim — build will fail until Task 25)**

```bash
git add web/src/routes/Home.tsx web/src/App.tsx
git commit -m "feat(web): Home route assembling test flow"
```

---

### Task 25: Result route (single test view)

**Files:**
- Create: `web/src/routes/Result.tsx`

- [ ] **Step 1: Write `web/src/routes/Result.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import StatCards from '../components/StatCards';
import { getResult, type Result as ResultType } from '../api';

export default function Result() {
  const { publicId } = useParams<{ publicId: string }>();
  const [data, setData] = useState<ResultType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!publicId) return;
    getResult(publicId)
      .then(setData)
      .catch((e) => setError(String(e)));
  }, [publicId]);

  if (error) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <Link to="/" className="text-sky-400">← Back</Link>
        <div className="mt-4 rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          {error}
        </div>
      </div>
    );
  }
  if (!data) {
    return <div className="max-w-4xl mx-auto p-6 text-slate-400">Loading…</div>;
  }

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <Link to="/" className="text-sky-400">← Back</Link>
      <header>
        <h1 className="text-2xl font-semibold">Test result</h1>
        <p className="text-sm text-slate-400">
          {new Date(data.started_at).toLocaleString()} • duration {(data.duration_ms / 1000).toFixed(1)}s
        </p>
      </header>
      <StatCards
        stats={{
          downloadMbps: data.download_mbps,
          uploadMbps: data.upload_mbps,
          latencyMs: data.latency_ms,
          jitterMs: data.jitter_ms,
          loadedLatencyMs: data.loaded_latency_ms,
        }}
      />
      <div className="text-xs text-slate-500 font-mono">{data.public_id}</div>
    </div>
  );
}
```

- [ ] **Step 2: Verify the full frontend builds**

Run:
```bash
cd web && pnpm build && cd ..
```
Expected: clean build, `web/dist/` populated with new `index.html` + `assets/index-*.js`.

- [ ] **Step 3: Manual end-to-end check**

Run the backend with the freshly built frontend:
```bash
cp -r web/dist internal/server/dist
SPEEDTEST_DB_PATH=/tmp/st-e2e.db go run ./cmd/speedtest &
SERVER_PID=$!
sleep 1
echo "Open http://localhost:8080 in a browser, click Start, verify:"
echo "  - Live chart updates"
echo "  - Stat cards populate at the end"
echo "  - Share link appears"
echo "  - History row appears"
echo "  - Click the share link → opens /r/<uuid> with stats shown"
echo "Press enter when done."
read
kill $SERVER_PID
rm -f /tmp/st-e2e.db /tmp/st-e2e.db-shm /tmp/st-e2e.db-wal
```

- [ ] **Step 4: Commit**

```bash
git add web/src/routes/Result.tsx
git commit -m "feat(web): /r/:publicId single-test view"
```

---

## Phase 7 — Build, ship, document

### Task 26: Multi-stage Dockerfile

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`

- [ ] **Step 1: Write `.dockerignore`**

```
.git
.github
docs
node_modules
web/node_modules
web/dist
internal/server/dist
data
*.db
*.db-shm
*.db-wal
.idea
.vscode
.DS_Store
```

- [ ] **Step 2: Write `Dockerfile`**

```dockerfile
# syntax=docker/dockerfile:1.7

# Stage 1: build the frontend
FROM node:20-alpine AS web
WORKDIR /web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install
COPY web/ ./
RUN pnpm build

# Stage 2: build the Go binary with the embedded frontend
FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# Replace the placeholder embed dir with the freshly built frontend.
RUN rm -rf internal/server/dist && mkdir -p internal/server/dist
COPY --from=web /web/dist/ internal/server/dist/
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath \
    -ldflags="-s -w -X github.com/seitzbg/speedtest/internal/server.AppVersion=${VERSION}" \
    -o /out/speedtest ./cmd/speedtest

# Stage 3: minimal final image
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /
COPY --from=build /out/speedtest /speedtest
EXPOSE 8080
VOLUME /data
USER nonroot:nonroot
ENTRYPOINT ["/speedtest"]
```

- [ ] **Step 3: Build the image**

Run:
```bash
docker build -t speedtest:dev .
```
Expected: image `speedtest:dev` built successfully. Final size ~25 MB:
```bash
docker images speedtest:dev --format "{{.Size}}"
```

- [ ] **Step 4: Run the image and smoke-test**

```bash
mkdir -p /tmp/speedtest-data
docker run -d --rm --name speedtest-test -p 8081:8080 \
  -v /tmp/speedtest-data:/data speedtest:dev
sleep 2
curl -s -o /dev/null -w "%{http_code} healthz\n" http://localhost:8081/healthz
curl -s -o /dev/null -w "%{http_code} root\n" http://localhost:8081/
curl -s -o /dev/null -w "%{http_code} ping\n" http://localhost:8081/__ping
docker stop speedtest-test
rm -rf /tmp/speedtest-data
```
Expected: `200 healthz`, `200 root`, `204 ping`.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile .dockerignore
git commit -m "build: multi-stage Dockerfile producing distroless image"
```

---

### Task 27: docker-compose.yml example

**Files:**
- Create: `docker-compose.yml`

- [ ] **Step 1: Write `docker-compose.yml`**

```yaml
services:
  speedtest:
    build: .
    image: speedtest:dev
    container_name: speedtest
    ports:
      - "8080:8080"
    volumes:
      - ./data:/data
    restart: unless-stopped
    environment:
      SPEEDTEST_IGNORE_FORWARDED: "false"
      # SPEEDTEST_ADMIN_TOKEN: "set-me-to-see-client-ips"
    healthcheck:
      test: ["CMD", "/speedtest", "--health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 5s
```

NOTE: distroless has no shell, so the healthcheck above is a stub. Either:
(a) drop the healthcheck (Docker reports container as healthy by default), or
(b) change the final stage from `distroless/static` to `alpine:3.19` and use `wget -q -O- http://localhost:8080/healthz`.

For v1, drop the healthcheck. Replace the healthcheck block in `docker-compose.yml` with a comment:
```yaml
    # healthcheck: distroless image has no shell; rely on Docker restart policy.
```

Updated `docker-compose.yml`:
```yaml
services:
  speedtest:
    build: .
    image: speedtest:dev
    container_name: speedtest
    ports:
      - "8080:8080"
    volumes:
      - ./data:/data
    restart: unless-stopped
    environment:
      SPEEDTEST_IGNORE_FORWARDED: "false"
      # SPEEDTEST_ADMIN_TOKEN: "set-me-to-see-client-ips"
    # healthcheck: distroless image has no shell; rely on restart policy.
```

- [ ] **Step 2: Verify it works**

```bash
docker compose up -d --build
sleep 2
curl -s -o /dev/null -w "%{http_code} healthz\n" http://localhost:8080/healthz
docker compose down
rm -rf data
```
Expected: `200 healthz`.

- [ ] **Step 3: Commit**

```bash
git add docker-compose.yml
git commit -m "build: docker-compose.yml convenience wrapper"
```

---

### Task 28: Full README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Replace the README skeleton**

```markdown
# speedtest

Self-hosted internet speed test, distributed as a single ~25 MB Docker image.
Browser-side measurements use the open-source
[`@cloudflare/speedtest`](https://github.com/cloudflare/speedtest) library
against an HTTP server in this repo. History is persisted to SQLite with
shareable per-test URLs (UUIDv7).

Measures download throughput, upload throughput, idle latency, jitter, and
loaded latency.

## Quick start

```bash
docker run -d --restart unless-stopped \
  -p 8080:8080 \
  -v $PWD/data:/data \
  ghcr.io/seitzbg/speedtest:latest
```

Or with compose:

```bash
docker compose up -d
```

Then open http://localhost:8080.

## Configuration

All config is via environment variables; defaults are sane for a homelab.

| Var | Default | Purpose |
|---|---|---|
| `SPEEDTEST_LISTEN` | `:8080` | Bind address |
| `SPEEDTEST_DB_PATH` | `/data/speedtest.db` | SQLite file path |
| `SPEEDTEST_MAX_DOWN_BYTES` | `1073741824` | Per-request download cap (1 GiB) |
| `SPEEDTEST_MAX_UP_BYTES` | `1073741824` | Per-request upload cap (1 GiB) |
| `SPEEDTEST_IGNORE_FORWARDED` | `false` | Set `true` only when binary is directly internet-exposed |
| `SPEEDTEST_ADMIN_TOKEN` | _(unset)_ | If set, requests with `Authorization: Bearer <token>` see `client_ip` in API responses |
| `SPEEDTEST_LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |

## Deployment notes

**Behind a reverse proxy** (Caddy/Traefik/nginx in homelab): default config is
correct. The leftmost `X-Forwarded-For` value becomes the recorded client IP.

**Direct internet exposure** (no proxy): set
`SPEEDTEST_IGNORE_FORWARDED=true` so callers can't spoof their IP via
`X-Forwarded-For`.

**Privacy:** API responses omit `client_ip` by default. Only requests
bearing the admin bearer token see IPs. This protects visitor IPs from
casually leaking through shareable result URLs.

## Endpoints

- `GET /` — SPA
- `GET /__down?bytes=N` — streams N zero bytes
- `POST /__up` — accepts and discards body
- `GET /__ping` — 204 with `Server-Timing: cfRequestDuration;dur=0`
- `GET /__meta` — JSON `{clientIp, hostname, version}` for the SPA
- `GET /__trace` — `text/plain` cf-trace format for `@cloudflare/speedtest`
- `GET /healthz` — DB-aware liveness
- `POST /api/results` — submit a finished test summary
- `GET /api/results?limit=N&since=RFC3339` — list, newest first
- `GET /api/results/:public_id` — single test
- `DELETE /api/results/:public_id` — delete
- `GET /api/results.csv` — CSV export

## Local development

```bash
# Frontend dev server (proxies to backend on :8080):
cd web && pnpm install && pnpm dev

# In a second terminal:
cd web && pnpm build && cp -r dist ../internal/server/dist
SPEEDTEST_DB_PATH=/tmp/speedtest-dev.db go run ./cmd/speedtest
```

Or just rebuild the Docker image: `docker compose up -d --build`.

## Architecture

See [`docs/superpowers/specs/2026-05-01-speedtest-clone-design.md`](docs/superpowers/specs/2026-05-01-speedtest-clone-design.md).

## License

MIT — see [`LICENSE`](LICENSE).

This project would not exist without `@cloudflare/speedtest` (MIT, © Cloudflare),
which provides the in-browser measurement engine. We use it as a library
dependency; we do not include any Cloudflare branding.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: full README with quick-start, config, endpoints"
```

---

### Task 29: Playwright smoke test

**Files:**
- Create: `tests/e2e/package.json`
- Create: `tests/e2e/playwright.config.ts`
- Create: `tests/e2e/smoke.spec.ts`

- [ ] **Step 1: Write `tests/e2e/package.json`**

```json
{
  "name": "speedtest-e2e",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "playwright test"
  },
  "devDependencies": {
    "@playwright/test": "^1.46.0"
  }
}
```

- [ ] **Step 2: Write `tests/e2e/playwright.config.ts`**

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 5 * 60 * 1000, // a real test can take >1 minute
  use: {
    baseURL: process.env.SPEEDTEST_URL ?? 'http://localhost:8080',
    headless: true,
  },
  reporter: 'list',
});
```

- [ ] **Step 3: Write `tests/e2e/smoke.spec.ts`**

```ts
import { test, expect } from '@playwright/test';

test('runs a speed test and records history', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'speedtest' })).toBeVisible();

  // Click Start.
  await page.getByRole('button', { name: /start test/i }).click();

  // Wait for the run to finish — the button label changes back.
  await expect(page.getByRole('button', { name: /run again/i })).toBeVisible({
    timeout: 4 * 60 * 1000,
  });

  // Share link appears.
  await expect(page.getByText(/share:/i)).toBeVisible();

  // History panel has at least one row showing this test.
  const historyRows = page.locator('table tr');
  await expect(historyRows).toHaveCount(2); // header + 1 data row
});
```

- [ ] **Step 4: Run it against a running container**

```bash
docker compose up -d --build
cd tests/e2e
pnpm install
pnpm exec playwright install --with-deps chromium
pnpm test
cd ../..
docker compose down
rm -rf data
```
Expected: PASS.

NOTE: this test takes 1–4 minutes because it runs a real speed test. CI must allow that.

- [ ] **Step 5: Commit**

```bash
git add tests/
git commit -m "test(e2e): Playwright smoke runs a real speedtest end-to-end"
```

---

### Task 30: GitHub Actions CI

**Files:**
- Create: `.github/workflows/ci.yml`

- [ ] **Step 1: Write `.github/workflows/ci.yml`**

```yaml
name: ci

on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

jobs:
  backend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-go@v5
        with:
          go-version: '1.22'
      - name: prepare embed dir
        run: |
          mkdir -p internal/server/dist
          echo '<html>placeholder</html>' > internal/server/dist/index.html
      - run: go vet ./...
      - run: go test ./...

  frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: corepack enable
      - run: pnpm -C web install --frozen-lockfile
      - run: pnpm -C web build

  docker-image:
    runs-on: ubuntu-latest
    needs: [backend, frontend]
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - name: build
        uses: docker/build-push-action@v6
        with:
          context: .
          push: false
          tags: speedtest:ci
          load: true
      - name: run smoke
        run: |
          docker run -d --rm --name st -p 8080:8080 \
            -v /tmp/st-data:/data speedtest:ci
          sleep 3
          curl --fail-with-body http://localhost:8080/healthz
          docker stop st

  e2e:
    runs-on: ubuntu-latest
    needs: docker-image
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: corepack enable
      - uses: docker/setup-buildx-action@v3
      - name: build image
        run: docker build -t speedtest:ci .
      - name: start container
        run: |
          mkdir -p /tmp/st-data
          docker run -d --rm --name st -p 8080:8080 \
            -v /tmp/st-data:/data speedtest:ci
          for i in $(seq 1 20); do
            curl -fsS http://localhost:8080/healthz && break
            sleep 1
          done
      - run: pnpm -C tests/e2e install --frozen-lockfile
      - run: pnpm -C tests/e2e exec playwright install --with-deps chromium
      - run: pnpm -C tests/e2e test
      - if: always()
        run: docker stop st || true
```

- [ ] **Step 2: Commit**

```bash
git add .github/
git commit -m "ci: GitHub Actions for backend, frontend, image build, e2e smoke"
```

---

### Task 31: Final verification

- [ ] **Step 1: Build everything from scratch**

```bash
cd web && pnpm install && pnpm build && cd ..
cp -r web/dist/* internal/server/dist/
go test ./...
go build -o /tmp/speedtest ./cmd/speedtest
docker build -t speedtest:dev .
```
Expected: every step succeeds.

- [ ] **Step 2: Spin up via compose, exercise in a real browser**

```bash
docker compose up -d --build
```

Open http://localhost:8080. Verify in order:
1. Page loads with title "speedtest" and shows the client IP / hostname meta line.
2. Click **Start test**. Live chart updates during the test.
3. Final stats (download / upload / latency / jitter+loaded) populate.
4. Share link appears.
5. History panel shows one row.
6. Click the share link's URL — opens `/r/<uuid>` showing the same stats.
7. Refresh the home page — history row persists, "Mine" filter shows it.
8. Toggle to "All on this server" — same row visible.
9. Click `✕` on the row, confirm — row disappears.

```bash
docker compose down
rm -rf data
```

- [ ] **Step 3: Final commit (only if cleanups needed)**

If any small fixes were needed during manual testing:
```bash
git add -A
git commit -m "fix: post-verification cleanups"
```

Otherwise, no commit.

---

## Self-review checklist (run by the engineer at end)

Before declaring this plan complete, the executor should verify:

- [ ] Every endpoint in spec §5 is implemented and tested. Map: `/__down`→Task 7, `/__up`→Task 8, `/__ping`→Task 5, `/__meta`→Task 6, `/__trace`→Task 6, `POST /api/results`→Task 9, `GET /api/results`→Task 10, `GET /api/results/:id`→Task 11, `DELETE /api/results/:id`→Task 12, `GET /api/results.csv`→Task 13, `/healthz`→Task 17.
- [ ] All env vars from spec §8 are wired in `internal/config` (Task 15).
- [ ] `client_ip` redaction without admin token verified end-to-end (Task 14).
- [ ] X-Forwarded-For leftmost-wins behavior verified (Task 4).
- [ ] UUIDv7 used (not v4) — confirm in `internal/results/handler.go` (`uuid.NewV7`).
- [ ] SQLite WAL mode + busy timeout in DSN (Task 2 `Open`).
- [ ] Final image runs as non-root (Task 26 Dockerfile).
- [ ] No GeoIP, no auth, no packet loss, no AIM scores — verify nothing snuck in beyond v1 scope (spec §1.2).
- [ ] README documents every env var (Task 28).

If a gap is found, add a task to address it before claiming done.
