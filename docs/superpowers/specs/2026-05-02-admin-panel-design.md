# Admin Panel Design

**Date:** 2026-05-02
**Status:** Approved (pending user review of this spec)

## Goal

Add a self-contained `/admin` panel where the operator logs in with the existing `SPEEDTEST_ADMIN_TOKEN` env var and sees an analytical dashboard over all recorded tests — including each request's `client_ip`, ISP, and user agent — without changing the public Home or Result pages in any way that's visible to anonymous visitors.

The token-bearing capability already exists on the backend (`internal/results/handler.go:isAdmin`); this work adds the UI surface that lets a human use it from a browser, plus enough visual aggregation to make the panel genuinely useful as an operations view rather than a glorified `curl` wrapper.

## Non-goals

- Multi-user / role-based admin. There is exactly one admin token.
- Rotating or managing tokens through the UI. The token is still set via env var; logout just clears it from the browser.
- Backwards-compatibility migrations. Nothing about the public surface changes.
- Scaling beyond ~thousands of result rows. Aggregations are computed client-side over the most recent 200 results; if storage ever grows past the point where that's lossy, we add a SQL-side aggregator. Out of scope for v1.
- Server-side admin actions beyond what's already exposed (delete is already public; no new mutating endpoints).
- HttpOnly cookie sessions, CSRF tokens, MFA. The threat model is "self-hosted speedtest run by one person on their own LAN-or-VPS"; localStorage is fine.

## Architecture overview

```
┌──────────────────────────────────────────────────────┐
│ Browser                                              │
│                                                      │
│  /admin route ──► <AdminLogin> if no token           │
│                   <AdminDashboard> if token          │
│                                                      │
│  localStorage["speedtest:admin-token"] = "<token>"   │
│                                                      │
│  authedFetch() ──► attaches `Authorization: Bearer`  │
│                    when token is present;            │
│                    plain fetch otherwise.            │
└──────────────────────────────────────────────────────┘
                           │
                           │ HTTP
                           ▼
┌──────────────────────────────────────────────────────┐
│ Server (Go)                                          │
│                                                      │
│  GET /api/admin/verify  ──► 200 if Bearer matches,   │
│                              401 otherwise. (NEW)    │
│                                                      │
│  GET /api/results       ──► already returns          │
│  GET /api/results/{id}      `client_ip` when Bearer  │
│                              matches. UNCHANGED.     │
└──────────────────────────────────────────────────────┘
```

The request path for a logged-in admin viewing the dashboard is exactly: `authedFetch(/api/results?limit=200)` → backend's existing `list()` handler → `isAdmin(r, cfg)` returns true → `toAPI()` includes `client_ip` for each row. No new code paths on the read side.

## Backend changes

A single new endpoint and a tiny new package, mounted in the existing `internal/server/server.go` mux.

### `GET /api/admin/verify`

```
GET /api/admin/verify
Authorization: Bearer <token>

200 OK
{"ok": true}

401 Unauthorized
{"error": "invalid token"}
```

- If `cfg.AdminToken == ""`, returns `503 Service Unavailable` with body `{"error": "admin disabled"}`. This lets the login form render a clear message ("Admin is not configured on this server") rather than the misleading "invalid token."
- Otherwise: applies the same `isAdmin()` check used by `/api/results*`. The check uses `subtle.ConstantTimeCompare`, so a `verify` request leaks the same timing info as a regular `list` request — i.e., none.

### Implementation location

New package `internal/admin/handler.go`, exporting `New(cfg Config) http.Handler` where `Config` is `{ AdminToken string }`. The handler internally reuses an `isAdmin` helper that's a copy of the one in `internal/results/handler.go` — duplicating six lines is preferable to introducing a shared `auth` package for one consumer; we factor when there's a third call site.

Mounted via `mux.Handle("/api/admin/", admin.New(...))` in `internal/server/server.go`.

### What does NOT change

- `internal/results/handler.go` — already correct.
- `Config` struct in `internal/config/config.go` — already has `AdminToken`.
- `docker-compose.yml` and `README.md` — already document the env var.
- The CSV export, delete, and create endpoints — unchanged.

## Frontend changes

### File layout (new and edited)

```
web/src/
  api.ts                      (edit)  add verifyAdmin(); switch list/get to authedFetch
  App.tsx                     (edit)  add /admin route
  lib/
    admin.ts                  (NEW)   token storage + authedFetch
    adminAggregate.ts         (NEW)   pure aggregation functions
  routes/
    Admin.tsx                 (NEW)   branches login vs dashboard on token presence
  components/admin/
    AdminLogin.tsx            (NEW)
    AdminDashboard.tsx        (NEW)   composes the rest
    KpiStrip.tsx              (NEW)
    ActivityHeatmap.tsx       (NEW)   SVG
    SpeedTimeSeries.tsx       (NEW)   uPlot wrapper
    TopIpsBar.tsx             (NEW)   SVG
    HourOfDayBar.tsx          (NEW)   SVG
    AdminTable.tsx            (NEW)
```

### `web/src/lib/admin.ts`

```ts
const KEY = 'speedtest:admin-token';

export function getToken(): string | null;
export function setToken(t: string): void;
export function clearToken(): void;

// authedFetch wraps fetch(). When a token is present in localStorage, it
// sets `Authorization: Bearer <token>` on the outgoing request. When no
// token is present, it behaves identically to plain fetch().
export function authedFetch(input: RequestInfo, init?: RequestInit): Promise<Response>;
```

The wrapper merges headers without clobbering caller-supplied ones — caller's `init.headers` wins on conflict.

### `web/src/api.ts`

Three concrete edits:

1. Add `verifyAdmin(token: string): Promise<'ok' | 'invalid' | 'disabled'>`. Calls `GET /api/admin/verify` with an explicit `Authorization: Bearer <token>` header (NOT `authedFetch`, since the token to verify isn't yet in storage). Maps `200 → 'ok'`, `401 → 'invalid'`, `503 → 'disabled'`. Other statuses throw.

2. `listResults()` and `getResult()` switch from `fetch` to `authedFetch`. This is the "loose B" interpretation of the public-page question: when an admin token is present, public pages technically receive `client_ip` in the JSON response, but neither Home nor Result has any code that displays it, so the visible UI is unchanged. This avoids duplicating endpoints into admin/public twins.

3. `postResult()`, `deleteResult()`, `fetchMeta()` are left as plain `fetch()`. They don't need or benefit from auth, and not auth-decorating them makes the boundary clearer.

### Routing

`App.tsx` adds:

```tsx
<Route path="/admin" element={<Admin />} />
```

No links to `/admin` from anywhere in the public UI. Reach it by typing the URL.

### `routes/Admin.tsx`

Single component:

```tsx
export default function Admin() {
  const [token, setTokenState] = useState(getToken());
  if (!token) return <AdminLogin onLogin={(t) => { setToken(t); setTokenState(t); }} />;
  return <AdminDashboard onLogout={() => { clearToken(); setTokenState(null); }} />;
}
```

No `<Navigate>`, no route guards. The route component itself swaps subviews based on token presence.

### `<AdminLogin>`

- Single `<input type="password" autoComplete="current-password">` labeled "Admin token."
- Submit button "Log in."
- On submit: call `verifyAdmin(value)`. Branch on result:
  - `'ok'` → `onLogin(value)`. Parent saves and re-renders.
  - `'invalid'` → inline error: "Invalid token."
  - `'disabled'` → inline error: "Admin is not configured on this server."
  - thrown error → display `String(err.message ?? err)`.
- No "remember me" checkbox; localStorage is the only mode.
- Visual style matches the rest of the app's dark/cyan theme.

### `<AdminDashboard>`

Composes the dashboard. On mount, fetches `listResults(200)` once. Holds the result list in component state and passes it down to every child viz. A small "Log out" button in the top-right calls `props.onLogout()`.

A single piece of cross-cutting state — the **IP filter string** — lives in the dashboard. Every viz that can drive it (heatmap day click, top-IPs bar click) calls `setFilter()`. The table reads `filter` to filter rows. A small "✕" button next to the filter input clears it.

Dashboard layout (top to bottom):

1. `<KpiStrip />` — 4 cards.
2. `<ActivityHeatmap onDayClick={day => setFilter('date:' + day)} />`
3. `<SpeedTimeSeries />`
4. Two-column row: `<TopIpsBar onIpClick={setFilter} />` + `<HourOfDayBar />`
5. `<AdminTable filter={filter} setFilter={setFilter} rows={...} />`
6. Footer caption: *"Visualizations computed from the most recent 200 tests."*

The `'date:YYYY-MM-DD'` filter prefix is a small convention so the heatmap can drive the same filter input — the table parses it and filters by `started_at` date when the prefix is present, by IP substring otherwise.

### `<KpiStrip>`

Four cards across, plain dark backgrounds with cyan accents:

- **Tests** — count of loaded rows (caps at 200 in v1, with caption *"loaded"*). Lifetime count would require a second fetch or a new endpoint and isn't worth the complexity for a cosmetic number.
- **Tests this week** — count of rows where `started_at` falls within the last 7 days. Subscript shows delta vs the previous 7 days: `↑ 12` or `↓ 4`. Color the delta green/red.
- **Median Down/Up** — over the loaded window. Format: `940 / 35 Mbps`.
- **Unique IPs this week** — distinct `client_ip` values among rows in the last 7 days.

### `<ActivityHeatmap>`

GitHub-contributions style:

- 12 columns × 7 rows (84 cells = ~12 weeks of days), most recent week on the right.
- Each cell colored by test count for that day. Buckets: 0 (slate-800), 1 (slate-600 with cyan tint), 2–4 (cyan-700), 5–9 (cyan-500), 10+ (cyan-300, brightest).
- SVG, ~16×16 px cells with 2px gap.
- Hover: tooltip — `2026-04-28 · 14 tests`.
- Click: `onDayClick(yyyy-mm-dd)` → dashboard sets filter to `date:yyyy-mm-dd`.
- Day labels (Mon/Wed/Fri) on the left axis; month labels along the top above the column where each month begins.

### `<SpeedTimeSeries>`

uPlot wrapper. `uplot` is already in `web/package.json`.

- X axis: `started_at` timestamps (chronological order — oldest left).
- Three series:
  - **Download** (cyan, left axis, Mbps)
  - **Upload** (purple, left axis, Mbps)
  - **Latency** (amber, right axis, ms)
- Legend: clickable to toggle series on/off (uPlot default).
- No markers, smooth lines, ~280 px tall.
- Zoom/pan disabled for v1.

### `<TopIpsBar>`

Horizontal bar chart, SVG.

- Aggregate by `client_ip`. Top 10 by count, ties broken by most-recent `started_at` desc.
- Each bar: full-width row, label `192.168.1.50`, bar length proportional to count, count printed at the bar's right end.
- If ISP is known for the IP, render a small ISP chip next to the IP (uses the most recent ISP for that IP).
- Click anywhere on a row → `onIpClick(ip)` → dashboard sets filter.
- Bar color: cyan, with opacity scaled by relative count (top entry = 100%, bottom = 30%).

### `<HourOfDayBar>`

Vertical bar chart, SVG.

- 24 bars, one per hour 0–23 (local time of each `started_at`).
- Bar height proportional to count.
- X axis labels at 0, 6, 12, 18, 23.
- Hover tooltip: `14:00–15:00 · 23 tests`.
- Color: amber (matches latency series — the "operational" feel).
- No interaction beyond hover.

### `<AdminTable>`

The data table.

- Columns: **When** (full local timestamp `YYYY-MM-DD HH:MM:SS`), **Down**, **Up**, **Lat**, **Jit**, **IP**, **ISP**, **UA** (truncated to 40 chars, full text in `title`).
- Filter input above the table. Behaviour:
  - `192.168` → substring (case-insensitive) match against `client_ip`.
  - `date:2026-04-28` → match rows where `started_at` falls on that day.
  - Empty → show all loaded rows.
- "✕" button clears the filter.
- Page size 200 (driven by initial `listResults(200)`).
- Each row has a delete `✕` (uses existing `deleteResult` / `removeMyTest` flow). After delete, the row is removed from local state; visualizations re-aggregate.

### `web/src/lib/adminAggregate.ts`

Pure functions, no React, easy to unit test:

```ts
export function totalTests(rows: Result[]): number;
export function testsThisWeek(rows: Result[], now?: Date): { count: number; deltaVsPrev: number };
export function medianDownUp(rows: Result[]): { down: number; up: number };
export function uniqueIpsThisWeek(rows: Result[], now?: Date): number;

export function dailyCounts(rows: Result[], days: number, now?: Date): Array<{ date: string; count: number }>;
export function hourlyCounts(rows: Result[]): number[]; // length 24
export function topIps(rows: Result[], limit: number):
  Array<{ ip: string; count: number; lastSeen: string; isp?: string }>;
```

Rows missing `client_ip` (which shouldn't happen in admin context, but defensively) are excluded from `topIps` and `uniqueIpsThisWeek`.

## Data flow

1. User navigates to `/admin`. `<Admin>` reads `getToken()`. Null → render `<AdminLogin>`.
2. User pastes token, hits Log in. `<AdminLogin>` calls `verifyAdmin(token)`.
3. Backend `/api/admin/verify` checks bearer with `subtle.ConstantTimeCompare`. 200 if match.
4. Frontend calls `setToken(token)`, parent re-renders, mounts `<AdminDashboard>`.
5. `<AdminDashboard>` calls `listResults(200)`. `authedFetch` attaches the Bearer.
6. Backend's existing `/api/results` handler sees `isAdmin == true`, includes `client_ip` (and `isp`) in each row's JSON.
7. Dashboard passes `rows` to every child viz; each viz computes from the in-memory array.
8. User interacts: clicking a heatmap day or a top-IP bar updates the dashboard's `filter` state, which the table reads.
9. User clicks Log out: `clearToken()` removes from localStorage; parent re-renders; `<AdminLogin>` shown again.

## Error handling

- **Bad token at login** — `verifyAdmin` returns `'invalid'`; inline form error.
- **Admin disabled (no env var set)** — `verifyAdmin` returns `'disabled'`; explicit message.
- **Token expired/wrong after dashboard loaded** — happens if the operator changes the env var on the server while the browser still has the old token. Practical effect: `listResults` returns rows without `client_ip`, dashboard renders with empty IP/ISP columns. We don't poll-validate; the operator clicks Log out and logs back in. Acceptable for v1.
- **Network failure on dashboard load** — show inline error in the dashboard area: "Failed to load results: <message>". Keep the Log out button visible.
- **Empty result set** — KPI strip shows zeros; heatmap shows 12×7 of empty cells; charts render empty axes; table shows "No tests recorded yet." Same idle treatment as the public history.
- **Delete fails on a row** — keep the existing public alert("Delete failed: ...") behavior; don't redesign that path.

## Testing

### Backend

- New `internal/admin/handler_test.go`:
  - `verify` with correct bearer → 200, body `{"ok": true}`.
  - `verify` with wrong bearer → 401.
  - `verify` with no Authorization header → 401.
  - `verify` when `cfg.AdminToken == ""` → 503.
  - Constant-time compare path is exercised via the matching-token test (no separate timing test).

### Frontend

- New `web/src/lib/admin.test.ts`:
  - `setToken` then `getToken` round-trips.
  - `clearToken` removes the value.
  - `authedFetch` attaches Bearer when token is set.
  - `authedFetch` does not attach Authorization when token is unset.
  - Caller-supplied `Authorization` header wins (sanity).

- New `web/src/lib/adminAggregate.test.ts`:
  - `medianDownUp` over odd/even row counts.
  - `testsThisWeek` correctly partitions by date boundary at local midnight.
  - `dailyCounts` returns exactly `days` entries, oldest-first, including zero days.
  - `hourlyCounts` returns length 24.
  - `topIps` ties on count broken by `lastSeen` desc.

- Component-level: skip exhaustive RTL tests for the SVG visualizations in v1. Hand-verify in the browser; we keep the per-component code small enough that a reviewer can read it.

### Manual smoke (golden path)

1. Set `SPEEDTEST_ADMIN_TOKEN`, run a few tests from different IPs (use a phone, the dev VM, your laptop).
2. Open `/admin`. Pastes garbage → "Invalid token." Pastes the right token → dashboard mounts.
3. KPI strip shows non-zero numbers. Heatmap shows recent activity. Time-series renders three lines. Top IPs bar lists distinct IPs. Hour-of-day shows a non-flat distribution.
4. Click a top-IP bar → table filters. Clear the filter. Click a heatmap day → table filters by that date. Clear.
5. Delete a row → row disappears from table; aggregations re-flow.
6. Log out → returned to login form. Re-open `/admin` in a fresh tab → still logged out (localStorage cleared).
7. Open public Home in a separate browser session (no token) → no IPs visible anywhere; identical to before this work.

## Security considerations

- The token is the only privilege boundary. Don't log it; don't include it in error messages; don't put it in URLs.
- localStorage is JS-readable. Acceptable per scope ("isn't some super secure app"). If we ever want to harden: switch to HttpOnly cookies via a server-set session — requires a `POST /api/admin/login` and `POST /api/admin/logout`, plus CSRF on `DELETE /api/results/...`.
- No new mutating endpoints. The single new endpoint is GET-only and idempotent.
- `subtle.ConstantTimeCompare` already used; we don't change the comparison.
- The verify endpoint reveals whether admin is configured (200/401 vs 503). That's intentional — the login form needs to distinguish "wrong token" from "no token configured" — and reveals nothing an attacker can't already learn from the absence of any admin features.

## Open questions

None at design time. Resolved during brainstorming:

- ~~Strict vs loose interpretation of "public pages unchanged"~~ → loose (single fetch path, no visible change since public components don't display `client_ip`).
- ~~localStorage vs sessionStorage~~ → localStorage.
- ~~Backend aggregation endpoint vs client-side aggregation~~ → client-side from the loaded 200 rows.
- ~~Visualization scope~~ → KPI strip + heatmap + time series + top-IPs bar + hour-of-day bar + augmented table.
