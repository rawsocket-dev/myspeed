# History Table Redesign

**Date:** 2026-05-02
**Scope:** Frontend-only restyle of `web/src/components/History.tsx` to match the gauge/chart/stats neon aesthetic. Mobile-responsive: clean readout on phones, full-detail table on desktop. No engine, API, schema, or e2e changes.

## Goals

1. Match the rest of the redesign — radial-gradient panel, mono numerics, per-column accent colors, glow on values.
2. Keep the existing table semantics so the e2e test still finds `[data-testid="history-table"] tr`.
3. Stay readable on a 320 px mobile screen *and* a wide desktop. Drop non-essential columns at small breakpoints rather than horizontal scroll.

## Non-goals

- No new functionality (still Mine/All filter, still delete-button, still link-to-result).
- No new data fields fetched.
- The `data-testid="history-table"` attribute stays exactly where it is so the existing Playwright smoke selector keeps matching.

## Visual treatment

### Outer panel

- Same dark radial-gradient frame as the gauge / chart / stats panels:
  - `background: radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)`
  - `border: 1px solid #1e293b`
  - `border-radius: 12px`
  - `padding: 14px 16px`

### Header

A flex row, `mb: 10px`:

- **Left** — `History` label in `11 px uppercase, letter-spacing 0.18em, color: #94a3b8, font-weight 600` (replaces the existing `<h2 class="text-lg font-semibold">`).
- **Right** — pill-shaped Mine/All toggle:
  - Outer `<span>`: `inline-flex; background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(56, 189, 248, 0.18); border-radius: 6px; padding: 2px; font-size: 11px; font-family: ui-monospace, Menlo, monospace;`
  - Each `<button>`: `padding: 3px 10px; border: none; background: transparent; color: #64748b; border-radius: 4px;`
  - Active button: `background: rgba(56, 189, 248, 0.18); color: #38bdf8; box-shadow: 0 0 6px rgba(56, 189, 248, 0.35);`
  - Labels: `Mine` / `All` (the existing "All on this server" wording is dropped — too long for the pill toggle, especially on mobile).

### Empty state

Unchanged from today: `text-sm text-slate-400 py-4`, message `No tests run from this browser yet.` for `mine` filter or `No tests recorded yet.` for `all`.

### Error state

Unchanged: `text-rose-400 text-sm` row above the table.

### Table

`width: 100%; font-family: ui-monospace, Menlo, monospace; font-size: 11px; border-collapse: collapse;`

- **`thead`** — `9 px uppercase, letter-spacing 0.16em, color: #64748b, font-weight 600`. Each `<th>` `padding: 6px 8px`. The When column is left-aligned; the rest right-aligned. Bottom border `1px solid rgba(56, 189, 248, 0.12)`.
- **`tbody tr`** — bottom border `1px solid #0f172a`. Hover: `background: rgba(56, 189, 248, 0.05)`.
- **`tbody td`** — `padding: 7px 8px`. Numeric cells right-aligned with `tabular-nums`.

### Per-column treatment

| col | mobile | desktop | accent | glow |
|---|---|---|---|---|
| When | shown | shown | link `#38bdf8` (cyan-400) | none |
| Down | shown | shown | `#38bdf8` (cyan-400) | `0 0 6px rgba(56,189,248,0.25)` |
| Up | shown | shown | `#a78bfa` (violet-400) | `0 0 6px rgba(167,139,250,0.25)` |
| Lat | hidden | shown | `#fbbf24` (amber-400) | none |
| Jit | hidden | shown | `#34d399` (emerald-400) | none |
| × delete | shown | shown | `#475569` slate, hover `#f43f5e` rose | none |

The Lat / Jit columns use Tailwind's `hidden sm:table-cell` so they only appear at `≥ 640 px`. The header `<th>`s use the same modifier so the column structure stays aligned.

The "Mine" indicator is a glowing 5-px cyan dot prepended to the When column when `myIds.has(r.public_id)`:

```html
<span class="inline-block w-[5px] h-[5px] rounded-full bg-sky-400 mr-2"
      style="box-shadow: 0 0 4px #38bdf8"></span>
```

When the row is *not* mine, render an 11-px-wide spacer so the link text stays vertically aligned with mine rows:

```html
<span class="inline-block w-[11px]"></span>
```

This keeps the table grid clean instead of having staggered indents.

### Date formatting

The current code does `new Date(r.started_at).toLocaleString()`, which produces strings like `5/2/2026, 2:32:08 PM` — too long for mobile, and locale-dependent.

Replace with a fixed compact format:

- Same calendar day as today: `HH:mm` (24-hour, e.g. `14:32`).
- Within the last 7 days: `<weekday> HH:mm` (e.g. `Sat 14:32`).
- Older: `MMM D HH:mm` (e.g. `May 2 14:32`). Year only when not the current year.

Implementation lives inside `History.tsx` as a small `formatWhen(date: Date, now: Date): string` helper. No new dependencies — everything is plain `Date.prototype` access.

### Delete button

`color: #475569` (slate-600) idle, `#f43f5e` (rose-500) on hover.
Touch target: `padding: 0 8px; min-width: 28px; cursor: pointer`. The native button stays — keyboard / accessibility unchanged.

## Mobile vs desktop summary

- **< 640 px** (Tailwind default): 4 visible columns — When, Down, Up, ×. Lat and Jit hidden. Tap the date to open `/r/<id>` for full detail.
- **≥ 640 px**: full 6-column table.

The header (label + Mine/All pill toggle) stays as a flex row at all sizes — both elements are short enough to coexist on one line down to ~280 px.

## Architecture / files touched

- **Modify** `web/src/components/History.tsx` — the entire change. Replace the JSX and the date-formatting call site; keep the data-fetch and delete logic identical.
- **Untouched:** `Home.tsx`, `Result.tsx`, the API client, the engine, the e2e test (the `data-testid="history-table"` attribute stays where it is).

## Testing

- **Manual:**
  - Run a fresh test, verify the new row lights up the Mine dot on the most recent row.
  - Hover over a row, verify the subtle background tint.
  - Toggle Mine / All, verify the active pill glows cyan and the inactive one stays muted.
  - Resize the browser below 640 px, confirm Lat / Jit columns disappear cleanly and the row stays readable.
  - On a real phone (or DevTools mobile emulation at 375 × 667), verify the table fits without horizontal scroll, the date string isn't cropped, and the delete button is tappable.
  - Empty state: clear localStorage's myTests, refresh, confirm the "No tests run from this browser yet." message renders inside the new panel frame.
- **e2e:** the existing Playwright smoke selects on `[data-testid="history-table"] tr` — that stays. No new test changes needed.
- **Reduced motion:** nothing in this panel animates. Sanity-check: confirm no surprise motion is introduced.

## Risks and tradeoffs

- **Hiding Lat / Jit on mobile sacrifices a column of data.** The user can still tap the row to see the full result page (`/r/<id>`) which has the network-stats panel from the previous redesign. Acceptable tradeoff for legibility.
- **Compact date format is locale-agnostic** — uses English weekday and month names. Existing speedtest UI is English-only, so consistent.
- **Pill-toggle short labels** (`Mine` / `All`) drops the descriptive `All on this server` wording. The "all" set is implicitly clear from context (this *is* a per-server install). Acceptable.

## Open questions

None.
