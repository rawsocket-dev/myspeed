# Self-Hosted Speedtest — Design

- **Date:** 2026-05-01
- **Status:** Approved (brainstorming complete; pending implementation plan)
- **Author:** seitzbg (with Claude)

## 1. Overview

A self-hostable internet speed test, distributed as a single Docker image. The browser-side measurement engine reuses the open-source [`@cloudflare/speedtest`](https://github.com/cloudflare/speedtest) npm library; the server provides the measurement endpoints that library expects, hosts the SPA, and persists test results to SQLite. One container, one volume, no external dependencies at runtime.

### Goals

- Drop-in `docker run` / `docker compose up` for both LAN ("test against my homelab") and internet-facing ("test my ISP from anywhere") use cases.
- UI inspired by speed.cloudflare.com — same information density and chart types, fresh styling.
- Measure download throughput, upload throughput, idle latency, jitter, and loaded latency.
- Server-side history in SQLite, with shareable per-test URLs and per-device "my tests" filtering — no user accounts.
- Single static binary, ~20–30 MB final image.

### Non-goals (v1)

- Packet-loss measurement / WebRTC TURN server.
- AIM streaming/gaming/RTC scores.
- GeoIP / ASN lookup.
- Authentication, multi-user accounts.
- Scheduled / automated tests run by the server itself.

## 2. Architecture

Single Go binary serves four surfaces from one process on one port:

```
┌────────────────────────────────────────────────┐
│  speedtest:latest   (single Go binary)         │
│                                                │
│   /                  → embedded SPA            │
│   /__down /__up      → measurement endpoints   │
│   /__ping /__meta    → measurement endpoints   │
│   /api/results       → history CRUD            │
│   /healthz           → liveness                │
│                                                │
│   embed.FS: web/dist/  (built React app)       │
│   sqlite3: /data/speedtest.db  (volume)        │
└────────────────────────────────────────────────┘
```

The frontend is a React/Vite SPA built ahead of time and embedded into the Go binary via `//go:embed`. SQLite is opened in WAL mode against a path on a mounted volume.

## 3. Tech stack

**Backend (Go 1.22+):**

- `net/http` standard library only (no framework).
- `modernc.org/sqlite` — pure-Go SQLite driver, lets the final image use a CGO-free build.
- `github.com/google/uuid` (or equivalent) for UUIDv7 generation.
- Frontend `dist/` embedded via `//go:embed`.

**Frontend:**

- React + Vite + TypeScript.
- Tailwind CSS for styling.
- `@cloudflare/speedtest` (npm) — measurement engine, configured to point at our own endpoints.
- `uPlot` for the live throughput chart (~10 updates/sec without jank).

**License:** MIT, with attribution to Cloudflare's library in the README.

## 4. Repository layout

```
speedtest/
├── cmd/speedtest/main.go              # entry: flag/env parsing, wiring
├── internal/
│   ├── server/                        # http.Handler, routing, middleware
│   ├── measure/                       # /__down, /__up, /__ping, /__meta
│   ├── results/                       # /api/results CRUD
│   └── db/                            # sqlite open, migrations, queries
├── web/                               # frontend project root
│   ├── src/
│   │   ├── App.tsx
│   │   ├── components/{Gauge,LiveChart,StatCards,History,ShareLink}.tsx
│   │   ├── routes/{Home,Result}.tsx   # /, /r/:public_id
│   │   ├── lib/speedtest.ts           # @cloudflare/speedtest wrapper
│   │   └── api.ts                     # fetch helpers for /api/results
│   ├── dist/                          # build output, embedded by Go (gitignored)
│   ├── index.html
│   ├── vite.config.ts
│   └── package.json
├── Dockerfile
├── docker-compose.yml                 # convenience example
├── README.md
├── LICENSE
└── go.mod / go.sum
```

## 5. HTTP surface

### 5.1 Measurement endpoints (compatible with `@cloudflare/speedtest`)

| Method | Path | Purpose | Behavior |
|---|---|---|---|
| `GET` | `/__down?bytes=N` | Download throughput | Streams N bytes (max `SPEEDTEST_MAX_DOWN_BYTES`, default 1 GiB) using `io.CopyN` from a pre-allocated 64 KiB zero buffer. Sets `Content-Length: N`, `Cache-Control: no-store`, `Server-Timing: cfRequestDuration;dur=0`, permissive CORS. Returns 400 if `bytes` is non-numeric or exceeds the cap. |
| `POST` | `/__up` | Upload throughput | Reads body via `io.Copy(io.Discard, r.Body)` up to `SPEEDTEST_MAX_UP_BYTES` (default 1 GiB), returns `204 No Content` plus the same headers. |
| `GET` | `/__ping` | Idle latency | `204` immediately, with `Server-Timing: cfRequestDuration;dur=0` so the library can subtract server-side time and compute pure network RTT. |
| `GET` | `/__meta` | Client metadata (our SPA) | JSON `{"clientIp": "...", "hostname": "<server hostname>", "version": "<app version>"}`. Powers the "you / server" panel. |
| `GET` | `/__trace` | Client metadata (cf library) | `text/plain` cf-trace format, `key=value\n` per line. Includes at minimum `ip=<client>` and `h=<server>`. Lets the unmodified `@cloudflare/speedtest` library populate its `serverInfoApiUrl` cleanly without us having to fork. |

The `Server-Timing: cfRequestDuration;dur=X` header is the protocol contract that `@cloudflare/speedtest` reads to extract pure network latency. The `cfRequestDuration` metric name is the exact token the unmodified library parses; we keep it for compatibility, not for branding.

CORS is permissive by default (`Access-Control-Allow-Origin: *`) — the SPA is same-origin, but permissive CORS makes the endpoints reusable from third-party tools running locally.

### 5.2 App API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/results` | Frontend submits the summary at end of test. Body: `{download_mbps, upload_mbps, latency_ms, jitter_ms, loaded_latency_ms, started_at, duration_ms}`. Server stamps `client_ip`, `user_agent`, generates `public_id` (UUIDv7), and returns the saved row including its `public_id`. |
| `GET` | `/api/results?limit=50&since=...` | Paginated history, newest first, JSON. Default limit 50, max 500. |
| `GET` | `/api/results/:public_id` | Fetch a single result by its shareable UUID. 404 if missing. |
| `GET` | `/api/results.csv` | Same data as the list endpoint, CSV export. |
| `DELETE` | `/api/results/:public_id` | Delete a single result. |
| `GET` | `/healthz` | `200` with `{"ok":true}` once DB is reachable; `503` otherwise. |

`client_ip` is **omitted from API responses by default**. It is included only when the request bears `Authorization: Bearer <SPEEDTEST_ADMIN_TOKEN>`. This keeps internet-facing instances from leaking visitor IPs through shareable URLs while preserving the ability for the operator to diagnose.

### 5.3 Client IP determination

For both the `/__meta` response and the `client_ip` column on stored results, the server resolves the client IP as follows:

1. If `SPEEDTEST_IGNORE_FORWARDED=true`, use `r.RemoteAddr` only.
2. Otherwise, if `X-Forwarded-For` is present, parse it and take the **leftmost** entry (the established XFF convention — proxies append, so leftmost is the original client).
3. Otherwise, fall back to `r.RemoteAddr`.

This matches the typical self-hosted deployment (behind Caddy/Traefik/nginx in a homelab) while providing a one-flag escape hatch for the rare case of direct internet exposure where header spoofing matters.

## 6. Data model

Single SQLite table, single migration baked into the binary, applied at startup.

```sql
CREATE TABLE results (
  id                 INTEGER  PRIMARY KEY AUTOINCREMENT,
  public_id          TEXT     NOT NULL UNIQUE,        -- UUIDv7
  started_at         DATETIME NOT NULL,
  duration_ms        INTEGER  NOT NULL,
  download_mbps      REAL     NOT NULL,
  upload_mbps        REAL     NOT NULL,
  latency_ms         REAL     NOT NULL,
  jitter_ms          REAL     NOT NULL,
  loaded_latency_ms  REAL,                            -- nullable
  client_ip          TEXT     NOT NULL,
  user_agent         TEXT     NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_results_started_at ON results(started_at DESC);
CREATE INDEX idx_results_public_id  ON results(public_id);
```

UUIDv7 is preferred over v4 because its timestamp prefix gives index locality matching `started_at` and produces share URLs whose ordering reflects insertion time.

The integer `id` never appears in API responses. All external references use `public_id`.

## 7. Frontend behavior

### 7.1 Test flow

1. SPA loads. Calls `GET /__meta` to display client IP and "testing against `<hostname>`".
2. User clicks **Start**. Frontend constructs a `@cloudflare/speedtest` instance configured with our endpoint URLs and `measureDownloadLoadedLatency: true`.
3. Library runs sequence: ping → idle latency/jitter → download (multiple sizes, ramping) → upload (multiple sizes) → loaded latency.
4. Library emits incremental measurements; the SPA feeds them to `uPlot` for the live chart and updates stat cards.
5. On `onFinish`, frontend `POST`s the summary to `/api/results`, displays the resulting `public_id` as a copyable share link, and refreshes the history list.

### 7.2 Routes

- `/` — home / test page (gauge, live chart, stat cards, history panel).
- `/r/:public_id` — read-only single-result view (same stat cards, no live chart since there is no replay data).

### 7.3 History panel

- Each browser maintains a `localStorage` list of `public_id`s of tests it ran.
- Default view: "**My tests**" — filters the history list to the current browser's stored IDs.
- Toggle: "**All on this server**" — shows the full table. Uses a single `GET /api/results` request and filters client-side for the "mine" view (cheap; history is small).
- Delete is allowed from either view; the action confirms before issuing `DELETE /api/results/:public_id`.

## 8. Configuration

All configuration via environment variables; all optional with sane defaults.

| Var | Default | Purpose |
|---|---|---|
| `SPEEDTEST_LISTEN` | `:8080` | Bind address. |
| `SPEEDTEST_DB_PATH` | `/data/speedtest.db` | SQLite file. |
| `SPEEDTEST_MAX_DOWN_BYTES` | `1073741824` (1 GiB) | Per-request download cap. |
| `SPEEDTEST_MAX_UP_BYTES` | `1073741824` (1 GiB) | Per-request upload cap. |
| `SPEEDTEST_IGNORE_FORWARDED` | `false` | If true, ignore `X-Forwarded-For` and use `RemoteAddr` only. Set when binary is directly exposed to the internet without a proxy. |
| `SPEEDTEST_ADMIN_TOKEN` | _(unset)_ | If set, requests bearing `Authorization: Bearer <token>` may see `client_ip` in API responses. |
| `SPEEDTEST_LOG_LEVEL` | `info` | One of `debug`, `info`, `warn`, `error`. |

## 9. Docker / build

### 9.1 Dockerfile (multi-stage)

1. **Stage `web`** — `node:20-alpine`. `pnpm install --frozen-lockfile && pnpm build`. Output: `web/dist/`.
2. **Stage `build`** — `golang:1.22-alpine`. Copies `web/dist/` into the source tree, runs `CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/speedtest ./cmd/speedtest`.
3. **Final** — `gcr.io/distroless/static-debian12` (or `alpine:3.19` if shell access is desired). Copies the binary, exposes 8080, declares `VOLUME /data`, runs as a non-root user, `ENTRYPOINT ["/speedtest"]`.

CGO is disabled because we use `modernc.org/sqlite` (pure-Go), enabling a `distroless/static` final image and producing ~20 MB total.

### 9.2 docker-compose.yml (committed as example)

```yaml
services:
  speedtest:
    image: ghcr.io/<owner>/speedtest:latest
    build: .
    ports: ["8080:8080"]
    volumes: ["./data:/data"]
    restart: unless-stopped
    environment:
      SPEEDTEST_IGNORE_FORWARDED: "false"
```

## 10. Error handling

- **Measurement endpoints** never return 5xx for normal traffic. Aborted client connections are logged at `debug`. Bad input (`bytes` non-numeric, exceeds cap) → 400 with a JSON error body.
- **`POST /api/results` DB errors** → 503 with a JSON error body. Frontend keeps the in-memory result, surfaces a toast with a retry button. A test result is never lost just because the DB hiccuped.
- **`GET /api/results*` DB errors** → 503; frontend hides the history panel and shows a small inline error.
- **SQLite** opens with WAL mode and a 5-second busy timeout, so concurrent writers never deadlock under modest load.
- **Cancelled tests** (user navigates away, network drops) — the library reports an error to the SPA, which clears the live chart and shows a "test cancelled" message; nothing is persisted.

## 11. Testing

- **Backend (`go test ./...`):**
  - `internal/measure` — `httptest` covers `/__down` (response size correctness, headers, content-length, cap enforcement), `/__up` (body discard, cap enforcement), `/__ping` (status, headers), `/__meta` (XFF parsing with multiple proxy hops, `IGNORE_FORWARDED` flag).
  - `internal/db` — in-memory SQLite, migration application, basic CRUD.
  - `internal/results` — POST→GET round-trip; public_id uniqueness; `client_ip` redaction without admin token; CSV format correctness.
- **Frontend** — no unit tests. One Playwright smoke test that loads `/`, clicks Start, waits for completion, asserts a result row appears and the share link is present.
- **CI** (GitHub Actions) — `go test ./...`, `pnpm build`, `docker build`, Playwright smoke against the built image. Image pushed to GHCR on tagged release.

## 12. Security considerations

- `client_ip` redaction-by-default in API responses.
- Permissive CORS is intentional; no auth-bearing endpoints accept cross-origin credentials.
- Upload body cap (`SPEEDTEST_MAX_UP_BYTES`) prevents trivial disk/memory abuse via `/__up`.
- SQLite file is the only persistent state and is sized by row count alone (history rows are small).
- The `SPEEDTEST_ADMIN_TOKEN` is the only privilege boundary; if unset, no request can read `client_ip` from the API.
- Direct internet exposure without a reverse proxy: documented in README with the `SPEEDTEST_IGNORE_FORWARDED=true` recommendation.

## 13. References

- `@cloudflare/speedtest` — https://github.com/cloudflare/speedtest (MIT)
- speed.cloudflare.com — reference UI
- RFC 7239 (Forwarded HTTP extension) — companion to the `X-Forwarded-For` convention used here
- UUIDv7 — draft-ietf-uuidrev-rfc4122bis
