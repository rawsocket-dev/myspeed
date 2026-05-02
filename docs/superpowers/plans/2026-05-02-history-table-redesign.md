# History Table Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle `web/src/components/History.tsx` to match the rest of the neon UI — radial-gradient panel, mono numerics with per-column accents, glowing cyan dot for "your" rows, pill Mine/All toggle, compact locale-agnostic date format. Below the `sm` breakpoint (640 px), hide the Lat / Jit columns so the table fits cleanly on a phone without horizontal scroll.

**Architecture:** Single-file change. The data-fetch / delete / Mine-vs-All filter logic stays exactly as it is; only the JSX and the date formatter change. The `data-testid="history-table"` attribute stays put on the table so the existing Playwright e2e selector keeps matching.

**Tech Stack:** React 18, TypeScript, Tailwind CSS 3. No new dependencies, no new helpers.

**Spec:** `docs/superpowers/specs/2026-05-02-history-table-redesign-design.md`

---

## File map

- **Modify** `web/src/components/History.tsx` — full JSX rewrite of the render block; add a `formatWhen` helper for the compact date format. The component's hooks, effects, `onDelete`, `myIds` derivation, and prop signature stay byte-identical.
- **Untouched:** every other file. No CSS additions, no Tailwind config changes, no API changes.

## Color reference (locked)

| col | accent | glow / shadow |
|---|---|---|
| When (link) | `#38bdf8` (cyan-400) | none |
| Down | `#38bdf8` (cyan-400) | `0 0 6px rgba(56,189,248,0.25)` |
| Up | `#a78bfa` (violet-400) | `0 0 6px rgba(167,139,250,0.25)` |
| Lat | `#fbbf24` (amber-400) | none |
| Jit | `#34d399` (emerald-400) | none |
| × delete | `#475569` slate; hover `#f43f5e` rose | none |
| Mine dot | `#38bdf8` (cyan-400) | `box-shadow: 0 0 4px #38bdf8` |
| Toggle active | bg `rgba(56,189,248,0.18)`, text `#38bdf8` | `box-shadow: 0 0 6px rgba(56,189,248,0.35)` |
| Panel | `radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)` | `border: 1px solid #1e293b` |
| Header label | `#94a3b8` | none |
| Table head text | `#64748b` | none |
| Header divider | `rgba(56,189,248,0.12)` | none |
| Row divider | `#0f172a` | none |
| Row hover | `rgba(56,189,248,0.05)` | none |

These match the rest of the redesign — same cyan/violet pair as the gauge & chart download/upload, same amber/emerald pair as the network-stats panel.

---

## Task 1: Replace `History.tsx` with the neon-restyled version

**Files:**
- Modify: `web/src/components/History.tsx` (full render-block rewrite + `formatWhen` helper)

This is a single-task plan because every visual change (panel frame, header pill, mine-dot, column accents, mobile hiding, date format) shares the same render tree. Splitting them across multiple commits would mean each intermediate commit re-paints the table partially and looks worse than either the before or the after — not worth the diff hygiene.

- [ ] **Step 1.1: Replace the entire `web/src/components/History.tsx` file with this version**

```tsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listResults, deleteResult, type Result } from '../api';
import { getMyTests, removeMyTest } from '../lib/myTests';

type Filter = 'mine' | 'all';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Compact, locale-agnostic timestamp.
//   Today:           "14:32"
//   Within 7 days:   "Sat 14:32"
//   This year:       "May 2 14:32"
//   Older:           "May 2 2025 14:32"
function formatWhen(d: Date, now: Date): string {
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const time = `${hh}:${mm}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return time;
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays >= 0 && diffDays < 7) return `${WEEKDAYS[d.getDay()]} ${time}`;
  if (d.getFullYear() === now.getFullYear()) return `${MONTHS[d.getMonth()]} ${d.getDate()} ${time}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${d.getFullYear()} ${time}`;
}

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
  const now = new Date();

  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="flex items-center justify-between mb-3">
        <span
          className="text-[11px] font-semibold uppercase"
          style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
        >
          History
        </span>
        <span
          className="inline-flex p-[2px] text-[11px]"
          style={{
            background: 'rgba(15, 23, 42, 0.7)',
            border: '1px solid rgba(56, 189, 248, 0.18)',
            borderRadius: '6px',
            fontFamily: 'ui-monospace, Menlo, monospace',
          }}
        >
          <FilterButton label="Mine" active={filter === 'mine'} onClick={() => setFilter('mine')} />
          <FilterButton label="All" active={filter === 'all'} onClick={() => setFilter('all')} />
        </span>
      </div>

      {error && <div className="text-rose-400 text-sm mb-2">Failed to load history: {error}</div>}

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {filter === 'mine' ? 'No tests run from this browser yet.' : 'No tests recorded yet.'}
        </div>
      ) : (
        <table
          data-testid="history-table"
          className="w-full"
          style={{
            fontFamily: 'ui-monospace, Menlo, monospace',
            fontSize: '11px',
            borderCollapse: 'collapse',
          }}
        >
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(56, 189, 248, 0.12)' }}>
              <th
                className="text-left"
                style={{
                  padding: '6px 8px',
                  color: '#64748b',
                  fontSize: '9px',
                  fontWeight: 600,
                  letterSpacing: '0.16em',
                  textTransform: 'uppercase',
                }}
              >
                When
              </th>
              <th className="text-right" style={headTh}>Down</th>
              <th className="text-right" style={headTh}>Up</th>
              <th className="text-right hidden sm:table-cell" style={headTh}>Lat</th>
              <th className="text-right hidden sm:table-cell" style={headTh}>Jit</th>
              <th style={headTh}></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const mine = myIds.has(r.public_id);
              return (
                <tr
                  key={r.public_id}
                  className="hover:bg-[rgba(56,189,248,0.05)]"
                  style={{ borderBottom: '1px solid #0f172a' }}
                >
                  <td className="py-[7px] px-2">
                    {mine ? (
                      <span
                        className="inline-block w-[5px] h-[5px] rounded-full mr-2 align-middle"
                        style={{ background: '#38bdf8', boxShadow: '0 0 4px #38bdf8' }}
                        aria-label="your test"
                      />
                    ) : (
                      <span className="inline-block w-[13px] mr-0 align-middle" />
                    )}
                    <Link
                      to={`/r/${r.public_id}`}
                      className="hover:underline"
                      style={{ color: '#38bdf8' }}
                    >
                      {formatWhen(new Date(r.started_at), now)}
                    </Link>
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#38bdf8', textShadow: '0 0 6px rgba(56,189,248,0.25)' }}
                  >
                    {r.download_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#a78bfa', textShadow: '0 0 6px rgba(167,139,250,0.25)' }}
                  >
                    {r.upload_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2 hidden sm:table-cell"
                    style={{ color: '#fbbf24' }}
                  >
                    {r.latency_ms.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2 hidden sm:table-cell"
                    style={{ color: '#34d399' }}
                  >
                    {r.jitter_ms.toFixed(1)}
                  </td>
                  <td className="text-right py-[7px]">
                    <button
                      onClick={() => onDelete(r.public_id)}
                      title="Delete"
                      className="px-2 hover:text-rose-500"
                      style={{ color: '#475569', minWidth: '28px' }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

const headTh: React.CSSProperties = {
  padding: '6px 8px',
  color: '#64748b',
  fontSize: '9px',
  fontWeight: 600,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
};

function FilterButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '3px 10px',
        border: 'none',
        background: active ? 'rgba(56, 189, 248, 0.18)' : 'transparent',
        color: active ? '#38bdf8' : '#64748b',
        borderRadius: '4px',
        boxShadow: active ? '0 0 6px rgba(56, 189, 248, 0.35)' : 'none',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}
```

The file is ~190 lines. Three named exports inside (default `History`, internal `FilterButton`, internal `headTh` style object). The `formatWhen` helper sits at module scope so it's straightforward to read.

The `headTh` style object lives at module scope to avoid duplicating the same 6 CSS properties on every `<th>`. (TypeScript's `React.CSSProperties` type catches typos — used since the gauge work, no new pattern.)

`React.CSSProperties` is referenced by name; an import is required. Add at the top of the file (before or after the existing React import — order doesn't matter):

```tsx
import type React from 'react';
```

(Placement note: this is a type-only import for the namespace, same pattern Gauge.tsx and StatCards.tsx already use after the previous redesigns.)

- [ ] **Step 1.2: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed.

- [ ] **Step 1.3: Visually verify on desktop and mobile widths**

Run `pnpm -C /home/seitz/git/myspeed/web dev` plus the Go backend (`go run ./cmd/speedtest` from the repo root). Open `http://localhost:5173/`.

Walk this checklist:

1. **Desktop ≥ 640 px** — six columns visible (When, Down, Up, Lat, Jit, ×). Mine rows have a glowing cyan dot prefix. Down/Up values glow with cyan/violet halos. Lat/Jit are colored amber/emerald. Hovering a row tints the background faintly cyan. The Mine/All pill toggle's active button glows cyan; the inactive one is muted slate.

2. **Mobile < 640 px** (Chrome DevTools → toggle device toolbar → 375 × 667) — four columns visible (When, Down, Up, ×). Lat/Jit hidden cleanly (no empty header cells). Date renders compact (`14:32` if today, `Sat 14:32` recent, `May 2 14:32` older). Delete button still tappable (28-px min width).

3. **Empty state** — clear `localStorage` key `myspeed.myTests`, refresh, confirm the "No tests run from this browser yet." message renders inside the new panel frame (radial gradient).

4. **Run a fresh test** — confirm the new row lights up the Mine dot at the top and the date renders as `HH:mm` since it's seconds old.

If any of those is wrong, debug and re-verify before committing.

- [ ] **Step 1.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/History.tsx && git commit -m "feat(web): neon-restyle the history table; mobile-responsive columns"
```

---

## Notes for the implementing agent

- **The data-testid stays put.** The Playwright smoke selects on `[data-testid="history-table"] tr`. Don't accidentally drop the attribute or rename it.
- **Inline styles vs Tailwind.** This file mixes Tailwind utility classes (layout, hover) with inline `style={{ ... }}` (theme colors, glows, font-family). Same convention used in `StatCards.tsx` and the gauge/chart components after the previous redesigns. Don't try to convert everything to Tailwind — the per-column accent colors aren't in the project's theme.
- **`formatWhen` is locale-agnostic.** It hand-formats English weekdays and months so different browser locales render the same string. Don't switch back to `toLocaleString()`.
- **No new helpers needed.** `myIds`, `visible`, `onDelete`, the `useEffect` data fetch — all stay as in the current file.
- If a typecheck or build fails, fix and re-run before moving forward. Don't bundle multiple steps into one commit.
