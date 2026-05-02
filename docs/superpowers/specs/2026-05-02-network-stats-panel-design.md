# Network Stats Panel

**Date:** 2026-05-02
**Scope:** Frontend-only. Replace the four-card `StatCards` (Download / Upload / Latency / Jitter+Loaded) with a focused three-card *network* panel: Idle Latency (with sparkline), Jitter (with min–max range tag), Loaded Latency (with `+Δ vs idle` delta tag). Match the gauge/chart neon aesthetic.

## Goals

1. Drop the Download / Upload cards — they duplicate the gauges directly above.
2. Surface the latency family more prominently: idle latency, jitter, loaded latency, plus the loaded-vs-idle delta that's currently missing.
3. Render a tiny sparkline of the per-packet idle-latency series so the user can see *spread*, not just the median.
4. Match the rest of the redesign: dark radial-gradient panel, mono readouts, accent borders, soft glow.

## Non-goals

- No engine / endpoint changes. The Cloudflare library already exposes `getUnloadedLatencyPoints()` and `getDownLoadedLatencyPoints()`; we just extract them.
- No schema change to stored Results. The saved row still has `latency_ms` / `jitter_ms` / `loaded_latency_ms`. The per-packet series is *not* persisted, so the sparkline only renders on the Home route after a fresh run; the shared `Result.tsx` page renders the cards without a sparkline.
- No StatCards usage on `Result.tsx` is retired — same component, latencyPoints prop is optional, sparkline simply omits itself when missing.
- No new colors introduced. We reuse the gauge/chart palette: amber for the latency family.

## Visual treatment (per card)

```
┌──────────────────────┐ ┌──────────────────────┐ ┌────────────────────────┐
│ ▌ IDLE LATENCY       │ │ ▌ JITTER             │ │ ▌ LOADED LATENCY       │
│   8.4   ms           │ │   1.2   ms           │ │   14.0  ms             │
│   ╲ ── ╱ ╲ ╱ ╲ ── ╱  │ │   spread: 6.8 — 11.2 │ │   +5.6 ms vs idle      │
│   (sparkline, amber) │ │   ms                 │ │   (orange Δ tag)       │
└──────────────────────┘ └──────────────────────┘ └────────────────────────┘
```

- **Card frame.** Each card uses the same body as the existing chart/gauge sub-frames: `bg: rgba(15, 23, 42, 0.5)`, `border: 1px solid rgba(56, 189, 248, 0.18)`, plus a 3-px **left** accent border in the card's own color. `rounded-lg`, `padding: 12px 14px`.
- **Container.** The three cards live inside a single dark panel that matches the gauge/chart frame: `radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)`, `border-radius: 12px`, `padding: 14px 16px`. The panel sits where the existing 4-card grid lives in `Home.tsx`.
- **Layout.** `grid grid-cols-1 md:grid-cols-3 gap-3`. On narrow screens the cards stack; on `md+` they sit in a row.
- **Label.** Top line, `9 px ui-monospace, Menlo, monospace`, uppercase, `letter-spacing: 0.16em`, accent color, weight 600.
- **Value.** Big mono readout: `22 px ui-monospace`, weight 600, color `#e2e8f0`, with a soft `text-shadow: 0 0 8px <accent-soft>` so the number glows lightly.
- **Unit.** Inline with value: `10 px`, color `#64748b`, with `4 px` left margin. (Format: `8.4 ms` — the unit is part of the readout, not a separate field.)
- **Sub-line.** Below the value: `10 px ui-monospace`, color varies by card (see below).

## Per-card content

### 1. Idle Latency

- **Accent:** `#fbbf24` (amber-400)
- **Soft accent (glow):** `rgba(251, 191, 36, 0.25)` for the value's text-shadow
- **Label:** `IDLE LATENCY`
- **Value:** `formatLat(latency_ms)` — uses the existing `fmtLat` rule from `StatCards.tsx` (2 decimals when < 10, 1 decimal when ≥ 10).
- **Sub-line:** an SVG sparkline (height 24 px) rendering the per-packet series from `latency_points`. Stroke width 1.25, color matches the accent, with a 3-px drop-shadow halo. A faint amber translucent fill (alpha ~0.10) sits under the line. The sparkline auto-scales its y-axis to the series' min and max with a 10% pad.
  - When `latency_points` is undefined or empty (e.g., the shared Result view), the sparkline area is hidden — no placeholder text, no empty box, the card just compresses by 24 px.

### 2. Jitter

- **Accent:** `#34d399` (emerald-400)
- **Soft accent (glow):** `rgba(52, 211, 153, 0.25)`
- **Label:** `JITTER`
- **Value:** `formatLat(jitter_ms)`
- **Sub-line:** `spread: <min> — <max> ms` in the slate-400 sub-text style, computed from `latency_points`. Min and max formatted with `formatLat`. When the points are missing, the sub-line reads `—` instead.

### 3. Loaded Latency

- **Accent:** `#f97316` (orange-500) — distinct from the idle amber so the two latencies don't collide visually
- **Soft accent (glow):** `rgba(249, 115, 22, 0.25)`
- **Label:** `LOADED LATENCY`
- **Value:** `formatLat(loaded_latency_ms)`. When `loaded_latency_ms` is `null`, the card renders the value as `—`.
- **Sub-line:** `+<delta> ms vs idle` where `delta = loaded_latency_ms - latency_ms`, formatted with `formatLat`. When `loaded_latency_ms` is null OR the computed delta is < 0.05 ms, the sub-line reads `no measurable load impact` instead. Color is the orange accent at 0.85 alpha so the delta tag is the most prominent thing in the sub-row.

## Architecture

### Component changes

`web/src/components/StatCards.tsx` is rewritten. The exported component keeps its name (`StatCards`) so callers in `Home.tsx` and `Result.tsx` don't move, but the props grow:

```ts
type Stats = {
  // Download/Upload no longer rendered here, but kept on the type for
  // backward compatibility with callers that still pass them. Unused.
  downloadMbps: number;
  uploadMbps: number;
  latencyMs: number;
  jitterMs: number;
  loadedLatencyMs: number | null;
};

type Props = {
  stats: Stats;
  /** Per-packet idle-latency samples in ms. Optional — the Result.tsx page
   *  doesn't have these because they aren't persisted in the schema. */
  latencyPoints?: number[];
};
```

The unused `downloadMbps` / `uploadMbps` fields stay on the type so callers don't break, but the rendered output ignores them. They're effectively dead weight; a future cleanup can drop them once we're sure nothing else reads them.

### Engine surface

`FinalResults` (in `web/src/lib/speedtest.ts`) gains:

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

`run()` populates the new field via `main.getUnloadedLatencyPoints()` (with a fallback to `probeResults.getUnloadedLatencyPoints()` if the main run somehow returned nothing). Result:

```ts
return {
  download_mbps: ...,
  upload_mbps: ...,
  latency_ms: main.getUnloadedLatency() ?? probeResults.getUnloadedLatency() ?? 0,
  jitter_ms: main.getUnloadedJitter() ?? probeResults.getUnloadedJitter() ?? 0,
  loaded_latency_ms: main.getDownLoadedLatency() ?? null,
  latency_points: main.getUnloadedLatencyPoints?.() ?? probeResults.getUnloadedLatencyPoints?.() ?? [],
  duration_ms: Date.now() - start,
};
```

### Caller changes

- **`Home.tsx`** — pass `latencyPoints={state.final.latency_points}` to `<StatCards>` when in the `done` state. During `running` and `idle`, the prop is `undefined` (which the component already handles).
- **`Result.tsx`** — leave as-is. The stat values come from the API response and `latencyPoints` stays undefined, so the sparkline area collapses naturally.

### Sparkline

A small inline `<svg>` with `viewBox="0 0 200 24"` and `preserveAspectRatio="none"` so it stretches to the card's full width. The component does no caching — at ≤20 latency points (the configured number for the latency phase) there's no perf concern.

```tsx
function Sparkline({ points, accent }: { points: number[]; accent: string }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = Math.max(max - min, 0.01);
  const xs = points.map((_, i) => (i / (points.length - 1)) * 200);
  const ys = points.map((p) => {
    // Pad 10% top and bottom; invert (SVG y is downward).
    const norm = (p - min) / range;
    return 24 - 2 - norm * 20;
  });
  const linePath = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
  const fillPath = `${linePath} L ${xs[xs.length - 1].toFixed(1)} 24 L ${xs[0].toFixed(1)} 24 Z`;
  return (
    <svg className="w-full" height={24} viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden>
      <path d={fillPath} fill={accent} opacity={0.10} />
      <path d={linePath} stroke={accent} strokeWidth={1.25} fill="none"
            style={{ filter: `drop-shadow(0 0 3px ${accent})` }} />
    </svg>
  );
}
```

## Files touched

- **Modify** `web/src/lib/speedtest.ts` — add `latency_points: number[]` to `FinalResults` and populate it in `run()`.
- **Modify** `web/src/components/StatCards.tsx` — rewrite. Drop the two throughput cards, render the three latency cards with the new layout, accept the optional `latencyPoints` prop, define the inline `Sparkline` helper.
- **Modify** `web/src/routes/Home.tsx` — pass `latencyPoints` to `<StatCards>` when `state.kind === 'done'`.
- **Untouched:** `Result.tsx` (no caller change needed — `latencyPoints` defaults to undefined), `Gauge.tsx`, `DirectionChart.tsx`, `History.tsx`, `ShareLink.tsx`, the API client, the engine, the e2e tests.

## Testing

- **Manual:** `pnpm -C web dev`, run a real test on a connection where the loaded latency is materially higher than idle (any wifi). Verify:
  - Three cards render in a single panel below the chart stack.
  - Each card has its accent left-border in the right color (amber / emerald / orange).
  - Idle Latency card shows a sparkline of the latency phase samples.
  - Jitter card sub-line reads `spread: <min> — <max> ms`.
  - Loaded Latency card sub-line reads `+<n> ms vs idle` in orange.
  - On a connection where loaded latency ≈ idle, the loaded card sub-line falls back to `no measurable load impact`.
- **Result page:** open `/r/<id>` for any saved run. Verify the same three cards render, with the sparkline area collapsed (no points in the saved schema).
- **No new unit tests** — the component is presentational, the sparkline path math is short, and the existing Playwright smoke doesn't assert on stat-card text.

## Risks and tradeoffs

- **Dead-weight `downloadMbps`/`uploadMbps` fields on `Stats` type.** Kept for now to avoid touching `Result.tsx` or refactoring the call sites. A follow-up can either drop them or rename `Stats` to `LatencyStats` and update callers.
- **`getUnloadedLatencyPoints` undocumented in our pinned version.** It's in the library's `.d.ts` (`@cloudflare/speedtest@^1.4.0`), so safe to call. The optional-call (`?.()`) plus `?? []` fallback guards against future minor-version changes.
- **Sparkline auto-scale on a tight latency series can amplify visual noise.** A connection with 8.4-ms latency and 0.2 ms of variation will look like a wild zigzag because the sparkline's y-axis fits to the data's range. The 10%-pad helps but doesn't fix it. Acceptable: the sparkline is meant to communicate *spread*, and on stable links the line should look mostly flat with tiny wiggles. If the noise reads as misleading, switch to a fixed y-range based on the median ± 50%.
- **Visual collision with the existing footer or Share link** — the new panel is the same height as the previous 4-card grid (slightly taller because of the sparkline), so the page reflow is minimal. Sanity-check during the manual pass.

## Open questions

None.
