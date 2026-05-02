# Network Stats Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the existing `StatCards` (4 cards: Download / Upload / Latency / Jitter+Loaded) with a focused 3-card *network* panel — Idle Latency with a sparkline, Jitter with a min–max spread tag, Loaded Latency with a `+Δ vs idle` delta tag — matching the gauge/chart neon aesthetic.

**Architecture:** Frontend-only. Three changes: (1) the engine surfaces a new `latency_points: number[]` field on `FinalResults`, populated from the Cloudflare library's `getUnloadedLatencyPoints()`. (2) `StatCards` is rewritten — drops the throughput cards, adds three latency cards inside a dark radial-gradient panel. (3) `Home.tsx` passes `latencyPoints` through. `Result.tsx` is untouched (the optional prop just stays undefined, sparkline collapses).

**Tech Stack:** React 18, TypeScript, Tailwind CSS 3, Vite 5. No new dependencies. The Cloudflare speedtest library already exposes the per-packet series via `getUnloadedLatencyPoints()` and `getDownLoadedLatencyPoints()` (verified in `web/node_modules/@cloudflare/speedtest/dist/speedtest.d.ts:75,78`).

**Spec:** `docs/superpowers/specs/2026-05-02-network-stats-panel-design.md`

---

## File map

- **Modify** `web/src/lib/speedtest.ts` — add `latency_points: number[]` to `FinalResults`; populate it in `run()` from `main.getUnloadedLatencyPoints()` with a fallback to the probe's points.
- **Modify** `web/src/components/StatCards.tsx` — full rewrite. Drops the two throughput cards. Adds three latency cards (idle, jitter, loaded) inside a single radial-gradient panel. Defines an inline `Sparkline` helper.
- **Modify** `web/src/routes/Home.tsx` — pass `latencyPoints={state.final.latency_points}` to `<StatCards>` when in the `done` state.
- **Untouched:** `web/src/routes/Result.tsx` (the new prop defaults to undefined, sparkline area collapses), `Gauge.tsx`, `DirectionChart.tsx`, `History.tsx`, `ShareLink.tsx`, the API client, the Go server, the e2e tests.

## Card colors (locked)

| card | accent | soft accent (text-shadow / fill) |
|---|---|---|
| Idle Latency | `#fbbf24` (amber-400) | `rgba(251, 191, 36, 0.25)` |
| Jitter | `#34d399` (emerald-400) | `rgba(52, 211, 153, 0.25)` |
| Loaded Latency | `#f97316` (orange-500) | `rgba(249, 115, 22, 0.25)` |

These three are distinct from the gauge/chart palette so the latency family doesn't visually compete with the throughput pair above.

---

## Task 1: Add `latency_points` to `FinalResults`

**Files:**
- Modify: `web/src/lib/speedtest.ts`

- [ ] **Step 1.1: Extend the `FinalResults` type**

In `web/src/lib/speedtest.ts`, find the `FinalResults` type declaration and add a `latency_points` field:

```ts
export type FinalResults = {
  download_mbps: number;
  upload_mbps: number;
  latency_ms: number;
  jitter_ms: number;
  loaded_latency_ms: number | null;
  /** Per-packet idle-latency samples (ms). Empty if the run aborted before
   *  the latency phase produced points. Not persisted to the server. */
  latency_points: number[];
  duration_ms: number;
};
```

- [ ] **Step 1.2: Populate `latency_points` in `run()`**

In the same file, find the `return { ... }` at the end of `run()` (currently building a `FinalResults` from `main` / `probeResults`). Add a `latency_points` line that prefers `main.getUnloadedLatencyPoints()` and falls back to the probe's points or an empty array:

```ts
return {
  download_mbps: Math.max(probeDown, toMbps(main.getDownloadBandwidth())),
  upload_mbps: Math.max(probeUp, toMbps(main.getUploadBandwidth())),
  latency_ms: main.getUnloadedLatency() ?? probeResults.getUnloadedLatency() ?? 0,
  jitter_ms: main.getUnloadedJitter() ?? probeResults.getUnloadedJitter() ?? 0,
  loaded_latency_ms: main.getDownLoadedLatency() ?? null,
  latency_points: main.getUnloadedLatencyPoints?.() ?? probeResults.getUnloadedLatencyPoints?.() ?? [],
  duration_ms: Date.now() - start,
};
```

The `?.()` optional-call guards against the method not existing in some future minor version of the library.

- [ ] **Step 1.3: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. The new field is unused by any caller yet — Task 3 wires it into `Home.tsx`.

- [ ] **Step 1.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/lib/speedtest.ts && git commit -m "feat(web): expose latency_points on FinalResults"
```

---

## Task 2: Rewrite `StatCards` as the 3-card network panel

**Files:**
- Modify: `web/src/components/StatCards.tsx` (full rewrite)

This task replaces the entire file. The exported component name (`StatCards`) and the `Stats` shape stay so that `Home.tsx` and `Result.tsx` callers continue compiling without changes.

- [ ] **Step 2.1: Replace `web/src/components/StatCards.tsx` wholesale with this version**

```tsx
import type React from 'react';

type Stats = {
  // Download/Upload no longer rendered — left on the type so the existing
  // callers in Home.tsx and Result.tsx don't need to change. Unused.
  downloadMbps: number;
  uploadMbps: number;
  latencyMs: number;
  jitterMs: number;
  loadedLatencyMs: number | null;
};

type Props = {
  stats: Stats;
  /** Per-packet idle-latency samples in ms. Optional — Result.tsx doesn't
   *  have these because they aren't persisted in the schema. When absent,
   *  the sparkline area collapses. */
  latencyPoints?: number[];
};

// Latency on a fast LAN can be sub-millisecond. Show enough digits that
// 0.42 ms doesn't render as "0.0".
function fmtLat(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

type Variant = {
  label: string;
  accent: string;
  glow: string;
};

const IDLE: Variant = {
  label: 'Idle Latency',
  accent: '#fbbf24',
  glow: 'rgba(251, 191, 36, 0.25)',
};
const JITTER: Variant = {
  label: 'Jitter',
  accent: '#34d399',
  glow: 'rgba(52, 211, 153, 0.25)',
};
const LOADED: Variant = {
  label: 'Loaded Latency',
  accent: '#f97316',
  glow: 'rgba(249, 115, 22, 0.25)',
};

function Card({
  variant,
  value,
  children,
}: {
  variant: Variant;
  value: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-lg p-3 flex flex-col gap-1 min-w-0"
      style={{
        background: 'rgba(15, 23, 42, 0.5)',
        border: '1px solid rgba(56, 189, 248, 0.18)',
        borderLeft: `3px solid ${variant.accent}`,
      }}
    >
      <span
        className="text-[9px] font-semibold uppercase"
        style={{
          color: variant.accent,
          letterSpacing: '0.16em',
        }}
      >
        {variant.label}
      </span>
      <span className="flex items-baseline gap-1">
        <span
          className="text-[22px] font-semibold leading-none"
          style={{
            fontFamily: 'ui-monospace, Menlo, monospace',
            color: '#e2e8f0',
            textShadow: `0 0 8px ${variant.glow}`,
          }}
        >
          {value}
        </span>
        <span className="text-[10px] text-slate-500">ms</span>
      </span>
      {children}
    </div>
  );
}

function Sparkline({ points, accent }: { points: number[]; accent: string }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = Math.max(max - min, 0.01);
  const xs = points.map((_, i) => (i / (points.length - 1)) * 200);
  // SVG y is inverted; pad 2 px top + bottom so the line never touches the edge.
  const ys = points.map((p) => 24 - 2 - ((p - min) / range) * 20);
  const linePath = xs
    .map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`)
    .join(' ');
  const fillPath = `${linePath} L ${xs[xs.length - 1].toFixed(1)} 24 L ${xs[0].toFixed(1)} 24 Z`;
  return (
    <svg
      className="w-full"
      height={24}
      viewBox="0 0 200 24"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path d={fillPath} fill={accent} opacity={0.1} />
      <path
        d={linePath}
        stroke={accent}
        strokeWidth={1.25}
        fill="none"
        style={{ filter: `drop-shadow(0 0 3px ${accent})` }}
      />
    </svg>
  );
}

export default function StatCards({ stats, latencyPoints }: Props) {
  const points = latencyPoints ?? [];
  const hasPoints = points.length >= 2;
  const min = hasPoints ? Math.min(...points) : null;
  const max = hasPoints ? Math.max(...points) : null;

  // Loaded-vs-idle delta. Threshold of 0.05 ms below the floor counts as
  // "no measurable load impact" so we don't display a misleading "+0.00".
  const delta =
    stats.loadedLatencyMs == null
      ? null
      : stats.loadedLatencyMs - stats.latencyMs;
  const showDelta = delta != null && delta >= 0.05;

  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Card variant={IDLE} value={fmtLat(stats.latencyMs)}>
          <Sparkline points={points} accent={IDLE.accent} />
        </Card>
        <Card variant={JITTER} value={fmtLat(stats.jitterMs)}>
          <span
            className="text-[10px] text-slate-400 mt-1"
            style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}
          >
            {hasPoints && min != null && max != null
              ? `spread: ${fmtLat(min)} — ${fmtLat(max)} ms`
              : '—'}
          </span>
        </Card>
        <Card
          variant={LOADED}
          value={stats.loadedLatencyMs == null ? '—' : fmtLat(stats.loadedLatencyMs)}
        >
          <span
            className="text-[10px] mt-1"
            style={{
              fontFamily: 'ui-monospace, Menlo, monospace',
              color: showDelta
                ? 'rgba(249, 115, 22, 0.85)'
                : 'rgb(148, 163, 184)' /* slate-400 */,
            }}
          >
            {showDelta ? `+${fmtLat(delta!)} ms vs idle` : 'no measurable load impact'}
          </span>
        </Card>
      </div>
    </div>
  );
}
```

This is a complete replacement — wipe the entire existing contents of the file and replace with this code.

The `import type React from 'react';` is unnecessary because we're using `React.ReactNode` only in the `children` prop type. TypeScript with the modern JSX runtime handles this without an explicit import. If your typecheck complains, add `import type { ReactNode } from 'react';` and change `React.ReactNode` to `ReactNode` in the Card prop type.

- [ ] **Step 2.2: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. The Result page (`/r/<id>`) renders without `latencyPoints` (the prop defaults to undefined → sparkline collapses, jitter sub-line shows `—`, loaded sub-line shows the delta or "no measurable load impact"). The Home page still passes the old `stats` shape (no `latencyPoints` yet — Task 3 wires that).

- [ ] **Step 2.3: Commit**

The intermediate state (Home not yet passing `latencyPoints`) is renderable and works — the sparkline / spread sub-line fall back to the empty-state behavior, so the commit isn't broken. Keeping Task 2 in its own commit makes the diff readable in `git log`.

```bash
cd /home/seitz/git/myspeed && git add web/src/components/StatCards.tsx && git commit -m "feat(web): rewrite StatCards as 3-card network panel"
```

---

## Task 3: Wire `latencyPoints` from `Home.tsx`

**Files:**
- Modify: `web/src/routes/Home.tsx`

- [ ] **Step 3.1: Pass `latencyPoints` to `<StatCards>` when the test is `done`**

In `web/src/routes/Home.tsx`, find the existing `<StatCards stats={liveStats} />` JSX. Replace it with a version that conditionally adds `latencyPoints`:

```tsx
<StatCards
  stats={liveStats}
  latencyPoints={state.kind === 'done' ? state.final.latency_points : undefined}
/>
```

`liveStats` already covers idle, running, and done states — it's the existing throughput-and-latency snapshot. The new prop only carries data in the `done` state, where `state.final` is a `FinalResults` (and Task 1 added `latency_points` to that type).

- [ ] **Step 3.2: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed.

- [ ] **Step 3.3: Visually verify**

Run `pnpm -C /home/seitz/git/myspeed/web dev` plus the Go backend. Run a real test and confirm:

- After the test completes, the Idle Latency card now shows a tiny amber sparkline of the per-packet samples.
- Jitter card sub-line reads `spread: <min> — <max> ms` with the actual range.
- Loaded card sub-line reads either `+<n> ms vs idle` (orange) or `no measurable load impact` (slate-400).

Open `/r/<publicId>` for any saved run. Confirm:

- The same three cards render.
- The Idle Latency card has **no** sparkline (no points in the saved schema).
- Jitter sub-line reads `—`.
- Loaded sub-line shows the correct delta from the persisted values.

- [ ] **Step 3.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/routes/Home.tsx && git commit -m "feat(web): pass latencyPoints to StatCards on test completion"
```

---

## Task 4: Manual visual sanity pass

**Files:** none (verification only)

- [ ] **Step 4.1: Walk the visual checklist**

With the dev server still running, walk through these states:

1. **Idle (page load, before clicking Start)** — three cards visible, all values read `—`, no sparkline, jitter sub-line `—`, loaded sub-line `no measurable load impact`. The panel sits where the old 4-card grid used to.
2. **During the run (after clicking Start)** — cards stay visible but values stay at `—` (the `liveStats` partial doesn't populate latency until the test ends). No sparkline. This is the same behavior the previous StatCards had during the test — just with the new layout.
3. **Test complete** — values populate, sparkline appears under Idle Latency, jitter sub-line shows the spread, loaded sub-line shows the delta tag in the variant orange.
4. **Reduced motion** (DevTools → Rendering → "Emulate prefers-reduced-motion" → "reduce") — nothing in this panel animates, so nothing should change. Sparkline is static. Confirm no surprise motion shows up.
5. **Result page** — open `/r/<publicId>` for a previously-saved run. Same three cards, no sparkline (points aren't persisted), jitter sub-line `—`, loaded sub-line still computes the delta correctly.

- [ ] **Step 4.2: No commit needed for this task.**

If any item fails, file the issue against the relevant earlier task and revisit.

---

## Notes for the implementing agent

- **No new dependencies.** The Cloudflare library already exposes `getUnloadedLatencyPoints()` per `node_modules/@cloudflare/speedtest/dist/speedtest.d.ts:75`.
- **The unused `downloadMbps` / `uploadMbps` fields on the `Stats` type** are dead weight kept solely so `Home.tsx` and `Result.tsx` don't need updating in this plan. A future cleanup can drop them or rename the type once nothing else reads them.
- **Sparkline auto-scales its y-axis** to the data's min/max with a 10 % visual pad. On a stable connection with sub-millisecond variation, the line might look more "wiggly" than the actual variation suggests — that's intentional, the sparkline shows relative spread, not an absolute scale.
- If a typecheck fails on any step, fix and re-run before moving forward. Don't bundle multiple steps into one commit.
