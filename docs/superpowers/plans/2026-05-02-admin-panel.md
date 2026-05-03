# Admin Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `/admin` route gated by the existing `SPEEDTEST_ADMIN_TOKEN` that renders an analytical dashboard (KPIs, activity heatmap, speed/latency time series, top-IPs bars, hour-of-day bars, augmented table) over all recorded tests.

**Architecture:** One new GET-only backend endpoint (`/api/admin/verify`) that returns 200/401/503 so the login form can validate a pasted token. Frontend stores the token in `localStorage`, attaches it as `Authorization: Bearer` on every read of `/api/results*` via a small `authedFetch` wrapper, and reuses the existing handler's `client_ip` exposure. Aggregations are computed client-side from a 200-row payload.

**Tech Stack:** Go 1.22 (`net/http` w/ method-aware mux), React 18, react-router-dom 6, TypeScript 5, Tailwind, uPlot 1.6 (already a dep), Vitest + jsdom (added in this plan).

**Reference spec:** `docs/superpowers/specs/2026-05-02-admin-panel-design.md`

---

## File Structure

**Created:**
- `internal/admin/handler.go` — verify endpoint handler + `New(Config) http.Handler`.
- `internal/admin/handler_test.go` — Go handler tests for verify.
- `web/src/lib/admin.ts` — `getToken/setToken/clearToken/authedFetch`.
- `web/src/lib/admin.test.ts` — vitest suite for the above.
- `web/src/lib/adminAggregate.ts` — pure aggregation functions over `Result[]`.
- `web/src/lib/adminAggregate.test.ts` — vitest suite.
- `web/vitest.config.ts` — vitest config with jsdom env.
- `web/src/test-setup.ts` — empty for now; lets vitest discover the file.
- `web/src/routes/Admin.tsx` — branches login vs dashboard on token presence.
- `web/src/components/admin/AdminLogin.tsx` — single-input login form.
- `web/src/components/admin/AdminDashboard.tsx` — fetches results, holds shared filter state, composes the panels.
- `web/src/components/admin/KpiStrip.tsx` — 4 stat cards.
- `web/src/components/admin/ActivityHeatmap.tsx` — SVG calendar heatmap.
- `web/src/components/admin/SpeedTimeSeries.tsx` — uPlot wrapper for down/up/latency.
- `web/src/components/admin/TopIpsBar.tsx` — SVG horizontal bar chart.
- `web/src/components/admin/HourOfDayBar.tsx` — SVG vertical bar chart.
- `web/src/components/admin/AdminTable.tsx` — data table with filter logic.

**Modified:**
- `internal/server/server.go` — mount `/api/admin/`.
- `web/package.json` — add `vitest`, `jsdom`, `@types/jsdom`; add `test` script.
- `web/src/api.ts` — add `verifyAdmin()`; switch `listResults()` and `getResult()` to `authedFetch`.
- `web/src/App.tsx` — add `/admin` route.

---

## Conventions

- All commits are direct to `master` (per project workflow).
- Backend: tests live next to the code (`foo.go` + `foo_test.go`); run with `go test ./...` from the repo root.
- Frontend: vitest + jsdom; run with `pnpm --dir web test` (added in Task 2).
- After every code change, end the task with a single commit. Co-author every commit per the existing pattern.

---

## Task 1: Backend — `/api/admin/verify` endpoint

**Files:**
- Create: `internal/admin/handler.go`
- Create: `internal/admin/handler_test.go`
- Modify: `internal/server/server.go`

- [ ] **Step 1: Write the failing tests**

Create `internal/admin/handler_test.go`:

```go
package admin

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestVerify_CorrectToken(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer secret")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if got, want := rec.Header().Get("Content-Type"), "application/json"; got != want {
		t.Errorf("content-type: got %q, want %q", got, want)
	}
}

func TestVerify_WrongToken(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer wrong")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}

func TestVerify_NoHeader(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}

func TestVerify_AdminDisabled(t *testing.T) {
	h := New(Config{AdminToken: ""})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Bearer anything")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status: got %d, want 503", rec.Code)
	}
}

func TestVerify_NonBearerScheme(t *testing.T) {
	h := New(Config{AdminToken: "secret"})
	req := httptest.NewRequest("GET", "/api/admin/verify", nil)
	req.Header.Set("Authorization", "Basic c2VjcmV0")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d, want 401", rec.Code)
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `go test ./internal/admin/...`
Expected: build failure ("no Go files" or "undefined: New, Config").

- [ ] **Step 3: Implement the handler**

Create `internal/admin/handler.go`:

```go
// Package admin provides the /api/admin/* HTTP endpoints. Today this is
// just a verify endpoint used by the SPA login form to validate a pasted
// bearer token before storing it. Read paths that expose admin-only fields
// (currently `client_ip`) live in internal/results and check the same
// bearer themselves.
package admin

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"
)

// Config is the runtime config the admin handler needs.
type Config struct {
	AdminToken string
}

// New constructs the /api/admin/* HTTP handler.
func New(cfg Config) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /api/admin/verify", verify(cfg))
	return mux
}

func verify(cfg Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if cfg.AdminToken == "" {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "admin disabled"})
			return
		}
		if !isAdmin(r, cfg) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid token"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
}

// isAdmin mirrors the helper in internal/results/handler.go. We duplicate
// six lines instead of factoring a shared package because there are only
// two call sites; we'll factor when there's a third.
func isAdmin(r *http.Request, cfg Config) bool {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") {
		return false
	}
	token := strings.TrimPrefix(auth, "Bearer ")
	return subtle.ConstantTimeCompare([]byte(token), []byte(cfg.AdminToken)) == 1
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `go test ./internal/admin/... -v`
Expected: all five tests PASS.

- [ ] **Step 5: Wire the route into the server mux**

Edit `internal/server/server.go`. Add the import and the new mux line. The full file after the edit:

```go
package server

import (
	"database/sql"
	"net/http"
	"os"

	"github.com/seitzbg/speedtest/internal/admin"
	"github.com/seitzbg/speedtest/internal/asn"
	"github.com/seitzbg/speedtest/internal/config"
	"github.com/seitzbg/speedtest/internal/measure"
	"github.com/seitzbg/speedtest/internal/results"
)

// New constructs the top-level HTTP handler combining all routes. asnReader
// may be nil; results.New treats a nil/empty reader as "ISP enrichment off".
func New(cfg config.Config, conn *sql.DB, asnReader *asn.Reader) http.Handler {
	hostname, _ := os.Hostname()
	metaCfg := measure.MetaConfig{
		Hostname:  hostname,
		Version:   AppVersion,
		IgnoreXFF: cfg.IgnoreXFF,
		ASN:       asnReader,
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
		ASN:        asnReader,
	}))
	mux.Handle("/api/admin/", admin.New(admin.Config{AdminToken: cfg.AdminToken}))

	// Health.
	mux.Handle("GET /healthz", Health(conn))

	// SPA / static fallback (must be last).
	mux.Handle("/", Static())

	return mux
}

// AppVersion can be overridden via -ldflags="-X github.com/.../server.AppVersion=v0.1.0".
var AppVersion = "dev"
```

> Note: Go's `http.ServeMux` does not flag overlapping route registration between `/api/` and `/api/admin/`; the more specific pattern wins per Go 1.22 mux semantics. The `results.New` mux only registers `/api/results*`, so no overlap exists with `/api/admin/verify`.

- [ ] **Step 6: Run all backend tests**

Run: `go test ./...`
Expected: all packages PASS.

- [ ] **Step 7: Commit**

```bash
git add internal/admin/ internal/server/server.go
git commit -m "$(cat <<'EOF'
feat(api): add GET /api/admin/verify for token validation

The frontend admin login form needs a way to confirm a pasted token
matches SPEEDTEST_ADMIN_TOKEN before saving it to localStorage. A
dedicated endpoint cleanly distinguishes 200 (good token) from 401
(wrong token) from 503 (admin not configured), which a probe of
/api/results cannot.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Frontend test runner — install vitest + jsdom

**Files:**
- Modify: `web/package.json`
- Create: `web/vitest.config.ts`
- Create: `web/src/test-setup.ts`

The web workspace has no test runner today. Subsequent tasks need one for the pure-function modules. Vitest is the natural pick (fast, vite-native, TS out of the box).

- [ ] **Step 1: Install dev deps**

Run from the repo root:
```bash
pnpm --dir web add -D vitest@^2 jsdom@^25 @types/jsdom@^21
```

Expected: `package.json` gets new entries under `devDependencies`; lockfile updates.

- [ ] **Step 2: Add the `test` script to `web/package.json`**

Edit `web/package.json` so its `"scripts"` section becomes:

```json
"scripts": {
  "dev": "vite",
  "build": "tsc -b && vite build",
  "preview": "vite preview",
  "test": "vitest run",
  "test:watch": "vitest"
}
```

- [ ] **Step 3: Create `web/vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Vitest config inherits Vite's plugin pipeline so React components and
// `import.meta` work in tests. We don't render components from tests in
// v1 (only pure-function modules), so jsdom is sufficient for
// localStorage-using libs without RTL.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    globals: false,
  },
});
```

- [ ] **Step 4: Create empty setup file**

Create `web/src/test-setup.ts`:

```ts
// Reserved for future test setup (e.g., extending matchers). Empty for now
// so vitest.config.ts can reference a real path.
export {};
```

- [ ] **Step 5: Run vitest to verify it picks up the config**

Run: `pnpm --dir web test`
Expected: vitest reports "No test files found" with exit code 0 (or 1 — both are acceptable; we just need to confirm the runner starts without config errors).

- [ ] **Step 6: Commit**

```bash
git add web/package.json web/pnpm-lock.yaml web/vitest.config.ts web/src/test-setup.ts
git commit -m "$(cat <<'EOF'
chore(web): add vitest + jsdom for unit tests

Web workspace had no test runner. Adding vitest with a jsdom
environment so the upcoming admin token storage and aggregation
modules can have unit tests covering edge cases.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Frontend — token storage and `authedFetch`

**Files:**
- Create: `web/src/lib/admin.ts`
- Create: `web/src/lib/admin.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `web/src/lib/admin.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { getToken, setToken, clearToken, authedFetch } from './admin';

describe('token storage', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips a token through localStorage', () => {
    setToken('abc');
    expect(getToken()).toBe('abc');
  });

  it('returns null when no token is set', () => {
    expect(getToken()).toBeNull();
  });

  it('clearToken removes the value', () => {
    setToken('abc');
    clearToken();
    expect(getToken()).toBeNull();
  });
});

describe('authedFetch', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
  });
  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('attaches Bearer when a token is set', async () => {
    setToken('xyz');
    await authedFetch('/foo');
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer xyz');
  });

  it('passes through to plain fetch when no token is set', async () => {
    await authedFetch('/foo');
    const args = fetchSpy.mock.calls[0]!;
    expect(args[1]).toBeUndefined();
  });

  it('does not clobber a caller-supplied Authorization header', async () => {
    setToken('xyz');
    await authedFetch('/foo', { headers: { Authorization: 'Bearer caller' } });
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer caller');
  });

  it('preserves caller-supplied non-Authorization headers', async () => {
    setToken('xyz');
    await authedFetch('/foo', { headers: { 'X-Foo': 'bar' } });
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer xyz');
    expect(headers.get('X-Foo')).toBe('bar');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir web test`
Expected: import errors / module not found for `./admin`.

- [ ] **Step 3: Implement `web/src/lib/admin.ts`**

```ts
// Admin auth helpers. Stores the bearer token in localStorage and
// provides a fetch wrapper that attaches `Authorization: Bearer <token>`
// when a token is present. authedFetch is a no-op (delegates to plain
// fetch) when no token is set, so it's safe to substitute for fetch
// anywhere in the read path.

const KEY = 'speedtest:admin-token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setToken(t: string): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    // Storage unavailable (e.g., disabled cookies / quota). Best-effort.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Same rationale as setToken.
  }
}

export function authedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = getToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir web test`
Expected: all 7 admin.test cases PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/admin.ts web/src/lib/admin.test.ts
git commit -m "$(cat <<'EOF'
feat(web): add admin token storage and authedFetch helper

Stores the admin bearer token in localStorage and exposes a fetch
wrapper that attaches Authorization: Bearer when a token is set. The
wrapper is a no-op without a token so existing public read paths can
adopt it safely.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Frontend — aggregation module

**Files:**
- Create: `web/src/lib/adminAggregate.ts`
- Create: `web/src/lib/adminAggregate.test.ts`

These pure functions feed every viz on the dashboard. Doing them up-front, fully tested, lets the viz components stay mostly view code.

- [ ] **Step 1: Write the failing tests**

Create `web/src/lib/adminAggregate.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  totalTests,
  testsThisWeek,
  medianDownUp,
  uniqueIpsThisWeek,
  dailyCounts,
  hourlyCounts,
  topIps,
} from './adminAggregate';
import type { Result } from '../api';

function row(over: Partial<Result>): Result {
  return {
    public_id: 'p',
    started_at: '2026-05-02T12:00:00Z',
    duration_ms: 1000,
    download_mbps: 100,
    upload_mbps: 10,
    latency_ms: 5,
    jitter_ms: 1,
    loaded_latency_ms: null,
    user_agent: 'ua',
    created_at: '2026-05-02T12:00:00Z',
    ...over,
  };
}

describe('totalTests', () => {
  it('returns row count', () => {
    expect(totalTests([row({}), row({}), row({})])).toBe(3);
  });
});

describe('medianDownUp', () => {
  it('handles odd count', () => {
    const rs = [10, 20, 30].map((d) => row({ download_mbps: d, upload_mbps: d }));
    expect(medianDownUp(rs)).toEqual({ down: 20, up: 20 });
  });

  it('handles even count by averaging two middles', () => {
    const rs = [10, 20, 30, 40].map((d) => row({ download_mbps: d, upload_mbps: d }));
    expect(medianDownUp(rs)).toEqual({ down: 25, up: 25 });
  });

  it('returns zeros for empty input', () => {
    expect(medianDownUp([])).toEqual({ down: 0, up: 0 });
  });
});

describe('testsThisWeek', () => {
  const now = new Date('2026-05-08T12:00:00Z');
  it('counts only rows within the last 7 days', () => {
    const rs = [
      row({ started_at: '2026-05-02T13:00:00Z' }), // 6 days ago — IN
      row({ started_at: '2026-05-08T11:00:00Z' }), // today — IN
      row({ started_at: '2026-04-25T12:00:00Z' }), // 13 days ago — prev week
      row({ started_at: '2026-04-15T12:00:00Z' }), // way out — neither
    ];
    expect(testsThisWeek(rs, now)).toEqual({ count: 2, deltaVsPrev: 2 - 1 });
  });
});

describe('uniqueIpsThisWeek', () => {
  const now = new Date('2026-05-08T12:00:00Z');
  it('counts distinct IPs in the last 7 days only', () => {
    const rs = [
      row({ started_at: '2026-05-02T13:00:00Z', client_ip: '1.1.1.1' }),
      row({ started_at: '2026-05-03T13:00:00Z', client_ip: '1.1.1.1' }), // dup
      row({ started_at: '2026-05-04T13:00:00Z', client_ip: '2.2.2.2' }),
      row({ started_at: '2026-04-25T13:00:00Z', client_ip: '3.3.3.3' }), // out
      row({ started_at: '2026-05-05T13:00:00Z' }), // missing client_ip
    ];
    expect(uniqueIpsThisWeek(rs, now)).toBe(2);
  });
});

describe('dailyCounts', () => {
  const now = new Date('2026-05-08T12:00:00Z');
  it('returns exactly N entries oldest-first', () => {
    const out = dailyCounts([], 3, now);
    expect(out.map((d) => d.date)).toEqual(['2026-05-06', '2026-05-07', '2026-05-08']);
    expect(out.every((d) => d.count === 0)).toBe(true);
  });

  it('buckets by local Y-M-D', () => {
    const rs = [
      row({ started_at: '2026-05-08T01:00:00Z' }),
      row({ started_at: '2026-05-08T02:00:00Z' }),
      row({ started_at: '2026-05-07T05:00:00Z' }),
    ];
    const out = dailyCounts(rs, 3, now);
    expect(out.find((d) => d.date === '2026-05-08')!.count).toBe(2);
    expect(out.find((d) => d.date === '2026-05-07')!.count).toBe(1);
  });
});

describe('hourlyCounts', () => {
  it('returns length 24', () => {
    expect(hourlyCounts([])).toHaveLength(24);
  });

  it('buckets by local hour', () => {
    // Construct a fixed local-time string the impl reads via new Date(...).
    const at = (h: number) => `2026-05-02T${String(h).padStart(2, '0')}:30:00`;
    const rs = [row({ started_at: at(0) }), row({ started_at: at(0) }), row({ started_at: at(13) })];
    const out = hourlyCounts(rs);
    expect(out[0]).toBe(2);
    expect(out[13]).toBe(1);
    expect(out.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe('topIps', () => {
  it('groups by client_ip and sorts by count desc', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', started_at: '2026-05-02T12:00:00Z' }),
      row({ client_ip: '2.2.2.2', started_at: '2026-05-03T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', started_at: '2026-05-04T12:00:00Z' }),
    ];
    const out = topIps(rs, 10);
    expect(out[0]).toMatchObject({ ip: '1.1.1.1', count: 3 });
    expect(out[1]).toMatchObject({ ip: '2.2.2.2', count: 1 });
  });

  it('breaks ties by lastSeen desc', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '2.2.2.2', started_at: '2026-05-05T12:00:00Z' }),
    ];
    const out = topIps(rs, 10);
    expect(out[0].ip).toBe('2.2.2.2');
    expect(out[1].ip).toBe('1.1.1.1');
  });

  it('skips rows with no client_ip', () => {
    const rs = [row({ client_ip: undefined }), row({ client_ip: '1.1.1.1' })];
    expect(topIps(rs, 10)).toHaveLength(1);
  });

  it('respects the limit', () => {
    const rs = ['a', 'b', 'c', 'd'].flatMap((ip) => [row({ client_ip: ip })]);
    expect(topIps(rs, 2)).toHaveLength(2);
  });

  it('takes ISP from the most recent row for a given IP', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', isp: 'Old ISP', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', isp: 'New ISP', started_at: '2026-05-02T12:00:00Z' }),
    ];
    expect(topIps(rs, 1)[0].isp).toBe('New ISP');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --dir web test`
Expected: module not found for `./adminAggregate`.

- [ ] **Step 3: Implement `web/src/lib/adminAggregate.ts`**

```ts
// Pure aggregation helpers over Result[]. Used by the admin dashboard.
// All functions accept an optional `now` to make time-window logic
// deterministic in tests.

import type { Result } from '../api';

export function totalTests(rows: Result[]): number {
  return rows.length;
}

export function testsThisWeek(
  rows: Result[],
  now: Date = new Date(),
): { count: number; deltaVsPrev: number } {
  const day = 24 * 60 * 60 * 1000;
  const week1Start = now.getTime() - 7 * day;
  const week2Start = now.getTime() - 14 * day;
  let week1 = 0;
  let week2 = 0;
  for (const r of rows) {
    const t = new Date(r.started_at).getTime();
    if (t >= week1Start) week1++;
    else if (t >= week2Start) week2++;
  }
  return { count: week1, deltaVsPrev: week1 - week2 };
}

export function medianDownUp(rows: Result[]): { down: number; up: number } {
  if (rows.length === 0) return { down: 0, up: 0 };
  const downs = rows.map((r) => r.download_mbps).sort((a, b) => a - b);
  const ups = rows.map((r) => r.upload_mbps).sort((a, b) => a - b);
  return { down: median(downs), up: median(ups) };
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function uniqueIpsThisWeek(rows: Result[], now: Date = new Date()): number {
  const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const ips = new Set<string>();
  for (const r of rows) {
    if (!r.client_ip) continue;
    if (new Date(r.started_at).getTime() < cutoff) continue;
    ips.add(r.client_ip);
  }
  return ips.size;
}

// Returns exactly `days` entries, oldest first, keyed by local YYYY-MM-DD.
export function dailyCounts(
  rows: Result[],
  days: number,
  now: Date = new Date(),
): Array<{ date: string; count: number }> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: Array<{ date: string; count: number }> = [];
  const idx = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = ymd(d);
    idx.set(key, out.length);
    out.push({ date: key, count: 0 });
  }
  for (const r of rows) {
    const key = ymd(new Date(r.started_at));
    const i = idx.get(key);
    if (i !== undefined) out[i].count++;
  }
  return out;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function hourlyCounts(rows: Result[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const r of rows) {
    const h = new Date(r.started_at).getHours();
    out[h]++;
  }
  return out;
}

export function topIps(
  rows: Result[],
  limit: number,
): Array<{ ip: string; count: number; lastSeen: string; isp?: string }> {
  type Agg = { ip: string; count: number; lastSeen: string; isp?: string };
  const map = new Map<string, Agg>();
  for (const r of rows) {
    if (!r.client_ip) continue;
    const cur = map.get(r.client_ip);
    if (!cur) {
      map.set(r.client_ip, { ip: r.client_ip, count: 1, lastSeen: r.started_at, isp: r.isp });
    } else {
      cur.count++;
      if (r.started_at > cur.lastSeen) {
        cur.lastSeen = r.started_at;
        if (r.isp) cur.isp = r.isp;
      }
    }
  }
  return [...map.values()]
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastSeen > a.lastSeen) return 1;
      if (b.lastSeen < a.lastSeen) return -1;
      return 0;
    })
    .slice(0, limit);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --dir web test`
Expected: all admin.test + adminAggregate.test cases PASS (7 + 13 = 20 tests).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/adminAggregate.ts web/src/lib/adminAggregate.test.ts
git commit -m "$(cat <<'EOF'
feat(web): add adminAggregate pure functions

Pure aggregation helpers over Result[] that drive every admin viz:
total/median/this-week metrics, daily/hourly counts, and top IPs.
Pulled out so the dashboard components stay mostly view code and the
edge cases (medians, week boundaries, IP grouping/tie-breaking) get
proper unit coverage.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: Frontend — `verifyAdmin` and `authedFetch` adoption in `api.ts`

**Files:**
- Modify: `web/src/api.ts`

- [ ] **Step 1: Edit `web/src/api.ts`**

Replace the file contents with:

```ts
// API client for /api/results* and /__meta. Throws on non-2xx.
//
// Read paths (listResults, getResult) use authedFetch so an admin token in
// localStorage is automatically attached. The public Home and Result pages
// don't display client_ip even when it's present in the response, so this
// is invisible to anonymous visitors.

import { authedFetch } from './lib/admin';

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
  isp?: string;       // omitted when the ASN DB has no record / is unavailable
};

export type Meta = {
  clientIp: string;
  hostname: string;
  version: string;
  isp?: string; // omitted when the ASN DB has no record / is unavailable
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
  const res = await authedFetch(`/api/results?limit=${limit}`);
  await expectOk(res);
  const body = await res.json();
  return body.results ?? [];
}

export async function getResult(publicId: string): Promise<Result> {
  const res = await authedFetch(`/api/results/${encodeURIComponent(publicId)}`);
  await expectOk(res);
  return res.json();
}

export async function deleteResult(publicId: string): Promise<void> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`, { method: 'DELETE' });
  await expectOk(res);
}

// verifyAdmin probes /api/admin/verify with an explicit Bearer (the token
// being verified isn't yet in localStorage during the login flow).
export async function verifyAdmin(token: string): Promise<'ok' | 'invalid' | 'disabled'> {
  const res = await fetch('/api/admin/verify', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 200) return 'ok';
  if (res.status === 401) return 'invalid';
  if (res.status === 503) return 'disabled';
  const text = await res.text().catch(() => '');
  throw new Error(`verifyAdmin: ${res.status} ${res.statusText}: ${text}`);
}
```

- [ ] **Step 2: Type-check the workspace**

Run: `pnpm --dir web exec tsc -b`
Expected: no errors. (Existing tests still pass; existing components consume `listResults`/`getResult` unchanged.)

- [ ] **Step 3: Run tests**

Run: `pnpm --dir web test`
Expected: all 20 tests still PASS (we didn't change any tested module's behavior).

- [ ] **Step 4: Commit**

```bash
git add web/src/api.ts
git commit -m "$(cat <<'EOF'
feat(web): add verifyAdmin and authedFetch read paths

Adds verifyAdmin() for the upcoming admin login form, and switches
listResults/getResult to authedFetch so a stored admin token is
automatically attached. Public components don't display client_ip
even when present in the response, so this has no visible effect
without an admin token.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Frontend — `/admin` route, login form, and dashboard skeleton

**Files:**
- Modify: `web/src/App.tsx`
- Create: `web/src/routes/Admin.tsx`
- Create: `web/src/components/admin/AdminLogin.tsx`
- Create: `web/src/components/admin/AdminDashboard.tsx`

This task brings up the end-to-end login → dashboard → logout loop with a placeholder dashboard. Subsequent tasks add the visualizations one by one.

- [ ] **Step 1: Add the route to `App.tsx`**

```tsx
import { Routes, Route } from 'react-router-dom';
import Home from './routes/Home';
import Result from './routes/Result';
import Admin from './routes/Admin';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/r/:publicId" element={<Result />} />
      <Route path="/admin" element={<Admin />} />
    </Routes>
  );
}
```

- [ ] **Step 2: Create `web/src/routes/Admin.tsx`**

```tsx
import { useState } from 'react';
import { getToken, setToken, clearToken } from '../lib/admin';
import AdminLogin from '../components/admin/AdminLogin';
import AdminDashboard from '../components/admin/AdminDashboard';

export default function Admin() {
  const [token, setTokenState] = useState<string | null>(getToken());
  if (!token) {
    return (
      <AdminLogin
        onLogin={(t) => {
          setToken(t);
          setTokenState(t);
        }}
      />
    );
  }
  return (
    <AdminDashboard
      onLogout={() => {
        clearToken();
        setTokenState(null);
      }}
    />
  );
}
```

- [ ] **Step 3: Create `web/src/components/admin/AdminLogin.tsx`**

```tsx
import { useState } from 'react';
import { verifyAdmin } from '../../api';

type Props = {
  onLogin: (token: string) => void;
};

export default function AdminLogin({ onLogin }: Props) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await verifyAdmin(token);
      if (res === 'ok') {
        onLogin(token);
        return;
      }
      if (res === 'disabled') {
        setError('Admin is not configured on this server.');
      } else {
        setError('Invalid token.');
      }
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-sm mx-auto p-6 mt-24">
      <h1 className="text-2xl font-semibold mb-4">Admin</h1>
      <form
        onSubmit={onSubmit}
        className="rounded-xl border border-slate-800 p-5 space-y-4"
        style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
      >
        <label className="block text-sm">
          <span className="text-slate-400">Admin token</span>
          <input
            type="password"
            autoComplete="current-password"
            autoFocus
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1 w-full rounded bg-slate-900 border border-slate-700 px-3 py-2 font-mono text-sm focus:border-sky-500 focus:outline-none"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !token.trim()}
          className="w-full rounded bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 px-4 py-2 font-semibold"
        >
          {busy ? 'Verifying…' : 'Log in'}
        </button>
        {error && (
          <div className="rounded bg-rose-900/40 border border-rose-700 p-2 text-sm">{error}</div>
        )}
      </form>
    </div>
  );
}
```

- [ ] **Step 4: Create `web/src/components/admin/AdminDashboard.tsx` (skeleton)**

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && <div className="text-sm text-slate-400">Loaded {rows.length} rows.</div>}
    </div>
  );
}
```

- [ ] **Step 5: Manually smoke the loop**

Run: `pnpm --dir web dev` and the Go binary in another terminal with `SPEEDTEST_ADMIN_TOKEN` set. Visit `http://localhost:8080/admin`.

- Pasting a wrong token → "Invalid token."
- With env unset → "Admin is not configured on this server."
- Pasting the correct token → dashboard says "Loaded N rows."
- Clicking Log out → returned to the form.
- Refreshing after login → still logged in (localStorage persists).

(If you don't have a fresh build hooked up, run the frontend in dev against the Go server: dev server proxies `/api/*` and `/__*` to localhost:8080 if vite is configured for it, or use `vite preview` after `pnpm --dir web build`. Skip the manual smoke if there's no convenient harness; subsequent tasks build on this and will exercise the loop.)

- [ ] **Step 6: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: tsc clean, 20 tests pass.

- [ ] **Step 7: Commit**

```bash
git add web/src/App.tsx web/src/routes/Admin.tsx web/src/components/admin/AdminLogin.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add /admin route with token login and dashboard skeleton

Adds the /admin route, a single-input password form that verifies
against /api/admin/verify, and a placeholder dashboard that fetches
the most recent 200 results and shows a count. Subsequent commits
fill the dashboard with KPIs, charts, and the augmented table.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: KPI strip

**Files:**
- Create: `web/src/components/admin/KpiStrip.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/KpiStrip.tsx`**

```tsx
import type { Result } from '../../api';
import { totalTests, testsThisWeek, medianDownUp, uniqueIpsThisWeek } from '../../lib/adminAggregate';

type Props = {
  rows: Result[];
};

export default function KpiStrip({ rows }: Props) {
  const total = totalTests(rows);
  const week = testsThisWeek(rows);
  const med = medianDownUp(rows);
  const ips = uniqueIpsThisWeek(rows);

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Card label="Tests" value={String(total)} sub="loaded" />
      <Card
        label="This week"
        value={String(week.count)}
        sub={
          <span className={week.deltaVsPrev >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
            {week.deltaVsPrev >= 0 ? '↑' : '↓'} {Math.abs(week.deltaVsPrev)} vs prev
          </span>
        }
      />
      <Card
        label="Median Down / Up"
        value={`${med.down.toFixed(0)} / ${med.up.toFixed(0)} Mbps`}
      />
      <Card label="Unique IPs (7d)" value={String(ips)} />
    </div>
  );
}

function Card({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[10px] font-semibold uppercase"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        {label}
      </div>
      <div
        className="mt-1 text-2xl tabular-nums"
        style={{ color: '#38bdf8', textShadow: '0 0 8px rgba(56,189,248,0.25)' }}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-slate-400">{sub}</div>}
    </div>
  );
}
```

- [ ] **Step 2: Wire into `AdminDashboard.tsx`**

Replace the file contents:

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && <KpiStrip rows={rows} />}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/admin/KpiStrip.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add KPI strip to admin dashboard

Four cards across the top: tests loaded, this-week count with
delta vs prior week, median Down/Up, and unique IPs in the last 7
days. Style mirrors the rest of the app.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Activity heatmap

**Files:**
- Create: `web/src/components/admin/ActivityHeatmap.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/ActivityHeatmap.tsx`**

```tsx
import { useState } from 'react';
import type { Result } from '../../api';
import { dailyCounts } from '../../lib/adminAggregate';

const WEEKS = 12;
const DAYS = WEEKS * 7;
const CELL = 14;
const GAP = 3;

type Props = {
  rows: Result[];
  onDayClick: (yyyymmdd: string) => void;
};

export default function ActivityHeatmap({ rows, onDayClick }: Props) {
  const cells = dailyCounts(rows, DAYS);
  const max = Math.max(1, ...cells.map((c) => c.count));
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  // Layout: WEEKS columns × 7 rows. The heatmap reads left-to-right, oldest
  // first. cells is also oldest-first, so a flat index i maps to:
  //   col = Math.floor(i / 7), row = i % 7
  const width = WEEKS * (CELL + GAP) + 30; // + left labels
  const height = 7 * (CELL + GAP) + 18; // + top month labels

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Activity (last {WEEKS} weeks)
      </div>
      <div className="relative">
        <svg width={width} height={height}>
          {/* Day labels (Mon, Wed, Fri) */}
          {[1, 3, 5].map((d) => (
            <text
              key={d}
              x={0}
              y={18 + d * (CELL + GAP) + CELL - 3}
              fontSize={9}
              fill="#475569"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]}
            </text>
          ))}
          {/* Month labels along the top */}
          {monthLabels(cells).map((m) => (
            <text
              key={m.col}
              x={30 + m.col * (CELL + GAP)}
              y={10}
              fontSize={9}
              fill="#475569"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {m.label}
            </text>
          ))}
          {cells.map((cell, i) => {
            const col = Math.floor(i / 7);
            const row = i % 7;
            const x = 30 + col * (CELL + GAP);
            const y = 18 + row * (CELL + GAP);
            const fill = colorFor(cell.count, max);
            return (
              <rect
                key={cell.date}
                x={x}
                y={y}
                width={CELL}
                height={CELL}
                rx={2}
                ry={2}
                fill={fill}
                stroke="rgba(56, 189, 248, 0.08)"
                style={{ cursor: 'pointer' }}
                onMouseEnter={(e) =>
                  setHover({
                    x: e.clientX,
                    y: e.clientY,
                    text: `${cell.date} · ${cell.count} test${cell.count === 1 ? '' : 's'}`,
                  })
                }
                onMouseLeave={() => setHover(null)}
                onClick={() => onDayClick(cell.date)}
              />
            );
          })}
        </svg>
        {hover && (
          <div
            className="fixed pointer-events-none rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
            style={{ left: hover.x + 10, top: hover.y + 10, fontFamily: 'ui-monospace, Menlo, monospace' }}
          >
            {hover.text}
          </div>
        )}
      </div>
    </div>
  );
}

function colorFor(count: number, _max: number): string {
  // Bucketed (not linear) — matches the GitHub feel and reads better at a
  // glance than a smooth gradient over noisy counts.
  if (count === 0) return '#1e293b'; // slate-800
  if (count === 1) return '#0e3a5b'; // dim cyan
  if (count <= 4) return '#0e7490'; // cyan-700
  if (count <= 9) return '#06b6d4'; // cyan-500
  return '#67e8f9'; // cyan-300
}

function monthLabels(cells: Array<{ date: string; count: number }>): Array<{ col: number; label: string }> {
  const labels: Array<{ col: number; label: string }> = [];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let lastMonth = -1;
  for (let i = 0; i < cells.length; i++) {
    if (i % 7 !== 0) continue; // top of column
    const m = parseInt(cells[i].date.slice(5, 7), 10) - 1;
    if (m !== lastMonth) {
      labels.push({ col: Math.floor(i / 7), label: months[m] });
      lastMonth = m;
    }
  }
  return labels;
}
```

- [ ] **Step 2: Wire heatmap into the dashboard with a placeholder filter handler**

Edit `web/src/components/admin/AdminDashboard.tsx`. The filter state is added now (used by Task 13's table); for this task it just gets logged so we can verify clicks fire.

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          {filter && <div className="text-xs text-slate-500">filter: {filter}</div>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Manual smoke**

Hover cells → tooltip with date and count. Click a cell → temporary "filter: date:2026-04-28" string appears below.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/admin/ActivityHeatmap.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add activity heatmap to admin dashboard

12-week × 7-day GitHub-contributions-style SVG. Buckets test counts
into 5 cyan tiers; tooltip on hover, click sets a date: filter on
the dashboard for the upcoming admin table.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: Speed/latency time series

**Files:**
- Create: `web/src/components/admin/SpeedTimeSeries.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/SpeedTimeSeries.tsx`**

```tsx
import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';
import type { Result } from '../../api';

type Props = {
  rows: Result[];
};

export default function SpeedTimeSeries({ rows }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    // Sort oldest → newest for the chart axis, regardless of API order.
    const sorted = [...rows].sort(
      (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime(),
    );
    const xs = sorted.map((r) => Math.floor(new Date(r.started_at).getTime() / 1000));
    const downs = sorted.map((r) => r.download_mbps);
    const ups = sorted.map((r) => r.upload_mbps);
    const lats = sorted.map((r) => r.latency_ms);

    const data: AlignedData = [xs, downs, ups, lats];

    const width = containerRef.current.clientWidth;
    const opts: Options = {
      width,
      height: 280,
      legend: { show: true },
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: { time: true },
        mbps: {},
        ms: {},
      },
      axes: [
        { stroke: '#475569', grid: { stroke: 'rgba(56, 189, 248, 0.06)' } },
        { scale: 'mbps', stroke: '#475569', grid: { stroke: 'rgba(56, 189, 248, 0.06)' } },
        { scale: 'ms', side: 1, stroke: '#475569', grid: { show: false } },
      ],
      series: [
        {},
        {
          label: 'Download (Mbps)',
          stroke: '#38bdf8',
          width: 2,
          scale: 'mbps',
          paths: uPlot.paths.spline?.(),
        },
        {
          label: 'Upload (Mbps)',
          stroke: '#a78bfa',
          width: 2,
          scale: 'mbps',
          paths: uPlot.paths.spline?.(),
        },
        {
          label: 'Latency (ms)',
          stroke: '#fbbf24',
          width: 1.5,
          scale: 'ms',
          paths: uPlot.paths.spline?.(),
        },
      ],
    };

    plotRef.current = new uPlot(opts, data, containerRef.current);

    const resize = () => {
      if (containerRef.current && plotRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 280 });
      }
    };
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [rows]);

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Speed &amp; latency over loaded tests
      </div>
      <div ref={containerRef} />
    </div>
  );
}
```

- [ ] **Step 2: Wire into the dashboard**

Edit `web/src/components/admin/AdminDashboard.tsx`. Add the import and render `<SpeedTimeSeries rows={rows} />` after `<ActivityHeatmap />`.

The full file:

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';
import SpeedTimeSeries from './SpeedTimeSeries';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          <SpeedTimeSeries rows={rows} />
          {filter && <div className="text-xs text-slate-500">filter: {filter}</div>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Manual smoke**

Reload `/admin` → time-series chart renders with three lines. Toggle each via the legend.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/admin/SpeedTimeSeries.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add speed/latency time series to admin dashboard

uPlot wrapper plotting download (cyan), upload (purple), and
latency (amber, right axis) over the loaded results in chronological
order. Spline paths and a clickable legend; zoom/pan disabled for v1.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Top-IPs horizontal bar chart

**Files:**
- Create: `web/src/components/admin/TopIpsBar.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/TopIpsBar.tsx`**

```tsx
import type { Result } from '../../api';
import { topIps } from '../../lib/adminAggregate';

type Props = {
  rows: Result[];
  onIpClick: (ip: string) => void;
};

const ROW_H = 22;
const ROWS = 10;

export default function TopIpsBar({ rows, onIpClick }: Props) {
  const top = topIps(rows, ROWS);
  const max = Math.max(1, ...top.map((t) => t.count));

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Top IPs
      </div>
      {top.length === 0 ? (
        <div className="text-sm text-slate-400">No IPs to display.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {top.map((t, i) => {
            const opacity = 0.3 + 0.7 * (t.count / max);
            const widthPct = (t.count / max) * 100;
            return (
              <button
                key={t.ip}
                onClick={() => onIpClick(t.ip)}
                title={`${t.ip} — ${t.count} tests`}
                style={{
                  position: 'relative',
                  height: ROW_H,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  textAlign: 'left',
                  padding: 0,
                }}
                className="hover:bg-[rgba(56,189,248,0.06)] rounded"
              >
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: `${widthPct}%`,
                    background: `rgba(56, 189, 248, ${opacity})`,
                    borderRadius: '3px',
                  }}
                />
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    height: '100%',
                    padding: '0 8px',
                    fontFamily: 'ui-monospace, Menlo, monospace',
                    fontSize: '11px',
                    color: '#e2e8f0',
                  }}
                >
                  <span style={{ display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0 }}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t.ip}
                    </span>
                    {t.isp && (
                      <span
                        className="hidden sm:inline-block"
                        style={{
                          fontSize: '9px',
                          color: '#94a3b8',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          background: 'rgba(15, 23, 42, 0.7)',
                          border: '1px solid rgba(56, 189, 248, 0.18)',
                          whiteSpace: 'nowrap',
                          maxWidth: '180px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {t.isp}
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums" style={{ color: '#38bdf8' }}>
                    {t.count}
                  </span>
                </div>
                {i < 0 && null /* keep React happy with i unused */}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Wire into the dashboard with the to-be-built two-column row**

Edit `web/src/components/admin/AdminDashboard.tsx`. The next task adds the right side (HourOfDayBar); for now TopIpsBar takes the full row width.

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';
import SpeedTimeSeries from './SpeedTimeSeries';
import TopIpsBar from './TopIpsBar';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          <SpeedTimeSeries rows={rows} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TopIpsBar rows={rows} onIpClick={setFilter} />
          </div>
          {filter && <div className="text-xs text-slate-500">filter: {filter}</div>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/admin/TopIpsBar.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add top-IPs bar chart to admin dashboard

Horizontal bars sized by test count, top 10 by count with ties
broken by most-recent. Click a row to drive the dashboard filter
state (consumed by the upcoming admin table).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 11: Hour-of-day bar chart

**Files:**
- Create: `web/src/components/admin/HourOfDayBar.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/HourOfDayBar.tsx`**

```tsx
import { useState } from 'react';
import type { Result } from '../../api';
import { hourlyCounts } from '../../lib/adminAggregate';

const BAR_W = 14;
const GAP = 4;
const HEIGHT = 110;

type Props = {
  rows: Result[];
};

export default function HourOfDayBar({ rows }: Props) {
  const counts = hourlyCounts(rows);
  const max = Math.max(1, ...counts);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const width = 24 * (BAR_W + GAP) + 20;

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Hour of day
      </div>
      <div className="relative">
        <svg width={width} height={HEIGHT + 18}>
          {counts.map((c, h) => {
            const barH = (c / max) * HEIGHT;
            const x = 10 + h * (BAR_W + GAP);
            const y = HEIGHT - barH;
            return (
              <rect
                key={h}
                x={x}
                y={y}
                width={BAR_W}
                height={barH}
                rx={2}
                fill="#fbbf24"
                fillOpacity={0.85}
                onMouseEnter={(e) =>
                  setHover({
                    x: e.clientX,
                    y: e.clientY,
                    text: `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00 · ${c} test${c === 1 ? '' : 's'}`,
                  })
                }
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
          {[0, 6, 12, 18, 23].map((h) => (
            <text
              key={h}
              x={10 + h * (BAR_W + GAP) + BAR_W / 2}
              y={HEIGHT + 12}
              fontSize={9}
              fill="#475569"
              textAnchor="middle"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {String(h).padStart(2, '0')}
            </text>
          ))}
        </svg>
        {hover && (
          <div
            className="fixed pointer-events-none rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
            style={{
              left: hover.x + 10,
              top: hover.y + 10,
              fontFamily: 'ui-monospace, Menlo, monospace',
            }}
          >
            {hover.text}
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Wire into the dashboard's two-column row**

Edit `web/src/components/admin/AdminDashboard.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';
import SpeedTimeSeries from './SpeedTimeSeries';
import TopIpsBar from './TopIpsBar';
import HourOfDayBar from './HourOfDayBar';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          <SpeedTimeSeries rows={rows} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TopIpsBar rows={rows} onIpClick={setFilter} />
            <HourOfDayBar rows={rows} />
          </div>
          {filter && <div className="text-xs text-slate-500">filter: {filter}</div>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/admin/HourOfDayBar.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add hour-of-day bar chart to admin dashboard

24 amber bars showing test count by local hour. Sits beside the
top-IPs bar in a two-column row.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 12: Augmented results table with filter

**Files:**
- Create: `web/src/components/admin/AdminTable.tsx`
- Modify: `web/src/components/admin/AdminDashboard.tsx`

- [ ] **Step 1: Create `web/src/components/admin/AdminTable.tsx`**

```tsx
import type React from 'react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { deleteResult, type Result } from '../../api';

type Props = {
  rows: Result[];
  filter: string;
  setFilter: (s: string) => void;
  onDelete: (publicId: string) => void;
};

export default function AdminTable({ rows, filter, setFilter, onDelete }: Props) {
  const visible = useMemo(() => applyFilter(rows, filter), [rows, filter]);

  async function handleDelete(publicId: string) {
    if (!confirm('Delete this test result?')) return;
    try {
      await deleteResult(publicId);
      onDelete(publicId);
    } catch (e) {
      alert('Delete failed: ' + e);
    }
  }

  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="flex items-center gap-2 mb-3">
        <span
          className="text-[11px] font-semibold uppercase"
          style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
        >
          Tests
        </span>
        <input
          type="text"
          placeholder="filter by IP, or date:YYYY-MM-DD"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="ml-auto rounded bg-slate-900 border border-slate-700 px-2 py-1 font-mono text-xs focus:border-sky-500 focus:outline-none w-72"
        />
        {filter && (
          <button
            onClick={() => setFilter('')}
            className="px-2 text-slate-400 hover:text-slate-200"
            title="Clear filter"
          >
            ✕
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {rows.length === 0 ? 'No tests recorded yet.' : 'No tests match the filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table
            className="w-full"
            style={{
              fontFamily: 'ui-monospace, Menlo, monospace',
              fontSize: '11px',
              borderCollapse: 'collapse',
            }}
          >
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(56, 189, 248, 0.12)' }}>
                <th style={headTh} className="text-left">When</th>
                <th style={headTh} className="text-right">Down</th>
                <th style={headTh} className="text-right">Up</th>
                <th style={headTh} className="text-right">Lat</th>
                <th style={headTh} className="text-right">Jit</th>
                <th style={headTh} className="text-left">IP</th>
                <th style={headTh} className="text-left">ISP</th>
                <th style={headTh} className="text-left">UA</th>
                <th style={headTh}></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.public_id}
                  className="hover:bg-[rgba(56,189,248,0.05)]"
                  style={{ borderBottom: '1px solid #0f172a' }}
                >
                  <td className="py-[7px] px-2">
                    <Link
                      to={`/r/${r.public_id}`}
                      className="hover:underline"
                      style={{ color: '#38bdf8' }}
                    >
                      {formatTimestamp(r.started_at)}
                    </Link>
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#38bdf8' }}
                  >
                    {r.download_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#a78bfa' }}
                  >
                    {r.upload_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#fbbf24' }}
                  >
                    {r.latency_ms.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#34d399' }}
                  >
                    {r.jitter_ms.toFixed(1)}
                  </td>
                  <td className="py-[7px] px-2" style={{ color: '#e2e8f0' }}>
                    {r.client_ip ?? '—'}
                  </td>
                  <td className="py-[7px] px-2" style={{ color: '#94a3b8' }}>
                    {r.isp ?? '—'}
                  </td>
                  <td
                    className="py-[7px] px-2"
                    style={{ color: '#64748b', maxWidth: 280 }}
                    title={r.user_agent}
                  >
                    {truncate(r.user_agent, 40)}
                  </td>
                  <td className="text-right py-[7px]">
                    <button
                      onClick={() => handleDelete(r.public_id)}
                      title="Delete"
                      className="px-2 hover:text-rose-500"
                      style={{ color: '#475569', minWidth: '28px' }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 text-[10px] text-slate-500">
        Visualizations and table computed from the most recent {rows.length} tests.
      </div>
    </div>
  );
}

function applyFilter(rows: Result[], filter: string): Result[] {
  const f = filter.trim();
  if (!f) return rows;
  if (f.startsWith('date:')) {
    const day = f.slice(5);
    return rows.filter((r) => ymd(new Date(r.started_at)) === day);
  }
  const needle = f.toLowerCase();
  return rows.filter((r) => (r.client_ip ?? '').toLowerCase().includes(needle));
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

const headTh: React.CSSProperties = {
  padding: '6px 8px',
  color: '#64748b',
  fontSize: '9px',
  fontWeight: 600,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
};
```

- [ ] **Step 2: Wire into the dashboard, including delete propagation**

Edit `web/src/components/admin/AdminDashboard.tsx` to its final form:

```tsx
import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';
import SpeedTimeSeries from './SpeedTimeSeries';
import TopIpsBar from './TopIpsBar';
import HourOfDayBar from './HourOfDayBar';
import AdminTable from './AdminTable';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          <SpeedTimeSeries rows={rows} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TopIpsBar rows={rows} onIpClick={setFilter} />
            <HourOfDayBar rows={rows} />
          </div>
          <AdminTable
            rows={rows}
            filter={filter}
            setFilter={setFilter}
            onDelete={(id) => setRows((rs) => (rs ? rs.filter((x) => x.public_id !== id) : rs))}
          />
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Type-check and run tests**

Run: `pnpm --dir web exec tsc -b && pnpm --dir web test`
Expected: clean.

- [ ] **Step 4: Manual smoke (full end-to-end)**

Set `SPEEDTEST_ADMIN_TOKEN`, run a few tests from a couple of devices/IPs, then:

1. Navigate to `/admin` → login form. Try a wrong token (Invalid). Try the right token.
2. Dashboard renders with: KPI strip, heatmap, time-series chart, top-IPs + hour-of-day row, augmented table.
3. Click a top-IPs bar → filter input fills with that IP, table filters.
4. Click "✕" on the filter input → clears, full table back.
5. Click a heatmap cell → filter becomes `date:YYYY-MM-DD`, table filters by that day.
6. Type a partial IP into the filter → substring matches.
7. Delete a row from the table → row disappears, KPIs re-flow.
8. Click "Log out" → back to the form.
9. Open the public Home page → no IPs, identical to pre-feature.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/admin/AdminTable.tsx web/src/components/admin/AdminDashboard.tsx
git commit -m "$(cat <<'EOF'
feat(web): add augmented results table to admin dashboard

Final piece of the admin panel: a table with When/Down/Up/Lat/Jit/IP/
ISP/UA columns, an IP-substring or date: filter input, per-row
delete, and live re-aggregation of all visualizations on row delete.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-Review

**1. Spec coverage:**

- [x] Backend `GET /api/admin/verify` with 200/401/503 → Task 1.
- [x] Existing `/api/results*` unchanged → confirmed in Task 1 wire-up; no edits to `internal/results/`.
- [x] localStorage token storage → Task 3.
- [x] `authedFetch` wrapper that's no-op without token → Task 3.
- [x] `verifyAdmin` in `api.ts` returning `'ok' | 'invalid' | 'disabled'` → Task 5.
- [x] `listResults` and `getResult` switched to `authedFetch` → Task 5.
- [x] `postResult`/`deleteResult`/`fetchMeta` left as plain fetch → Task 5 (intentional in code).
- [x] `/admin` route in App.tsx → Task 6.
- [x] `<Admin>` route component branching on token → Task 6.
- [x] `<AdminLogin>` with `verifyAdmin` and three error messages → Task 6.
- [x] `<AdminDashboard>` with results fetch + Log out → Task 6.
- [x] `<KpiStrip>` four cards (Tests/loaded, This week + delta, Median Down/Up, Unique IPs 7d) → Task 7. Spec note: "Total tests" was renamed to just "Tests" with "loaded" caption (matches the resolved spec edit).
- [x] `<ActivityHeatmap>` 12×7 SVG with click → Task 8.
- [x] `<SpeedTimeSeries>` uPlot down/up/latency → Task 9.
- [x] `<TopIpsBar>` horizontal SVG bars with click → Task 10.
- [x] `<HourOfDayBar>` 24 vertical SVG bars → Task 11.
- [x] `<AdminTable>` with filter (substring or `date:`), delete, footer caption → Task 12.
- [x] Aggregation pure functions in `web/src/lib/adminAggregate.ts` → Task 4.
- [x] No nav link to `/admin` from public UI → confirmed; only the route is added.
- [x] Backend test: handler tests for verify (correct/wrong/none/disabled) → Task 1. Added a fifth test (`Non-Bearer scheme`) for completeness.
- [x] Frontend tests: admin storage round-trip, clear, authedFetch with/without token, header preservation → Task 3. adminAggregate edge cases → Task 4.
- [x] Manual smoke checklist → Task 12 step 4.

**2. Placeholder scan:** no TBDs, no "implement later," every code-step has full code. The one "(if you don't have a fresh build hooked up...)" note in Task 6 is an explicit fallback, not a placeholder — the manual smoke is fully described in Task 12 instead.

**3. Type consistency:**

- `Config` (Go) shape — `{ AdminToken string }` consistent across Tasks 1 and the server wire-up.
- `verifyAdmin(token)` returns `'ok' | 'invalid' | 'disabled'` consistently in Tasks 5 and 6.
- `authedFetch(input, init?)` signature matches across Tasks 3 and 5.
- `Result` type is unchanged from existing `api.ts`; the optional `client_ip?` and `isp?` are reused as-is.
- Aggregation function names (`totalTests`, `testsThisWeek`, `medianDownUp`, `uniqueIpsThisWeek`, `dailyCounts`, `hourlyCounts`, `topIps`) match between Task 4 (definitions) and Tasks 7/8/10/11 (consumers).
- Filter convention `date:YYYY-MM-DD` introduced in Task 8 (heatmap onDayClick), consumed in Task 12 (`applyFilter`).
- Dashboard prop signatures: `onIpClick: (ip: string) => void` in TopIpsBar matches `setFilter` (which is `(s: string) => void`).

No inconsistencies found.

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-05-02-admin-panel.md`. Two execution options:**

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
