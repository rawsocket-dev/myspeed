# Fancy Charts (Live-Cursor Treatment)

**Date:** 2026-05-02
**Scope:** Frontend-only. Extend `DirectionChart.tsx` with monospaced y-axis labels, faint gridlines, a dashed-amber peak horizontal line, a variant gradient stroke + richer fill, a glowing pulsing cursor at the latest sample, the current Mbps floating above the cursor, and a faint dashed "now" line dropping from the cursor to the x-axis. Match the gauge's instrument vibe.

## Goals

1. Bring the chart's visual density up to "match the gauge" (the user's words).
2. Strengthen the visual link between the gauge above and the chart below — same gradient on the active arc and the line, same dashed-amber for the peak marker.
3. Add a glance-readable current-value annotation to the chart so the page reads as a live instrument, not just a sparkline.

## Non-goals

- No engine / endpoint / schema changes.
- No restyling of the StatCards, Gauge, History, ShareLink, Result page.
- No new metrics surfaced on the chart (e.g., loaded latency overlay, packet loss markers — out of scope).
- No interactive cursor / crosshair on hover. The "cursor" here is *the latest sample only*, not a mouse-driven tracking line.
- No `prefers-reduced-motion` work specific to the chart cursor — see "Animations" below for what gets disabled.

## Visual treatment (per chart)

```
                    ┌─ peak horizontal line + "PEAK 820" amber tag (when peak > 0)
                    │
 1k │ ─ ─ ─ ─ ─ ─ ─ ⋯ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─    ┐
    │                                                                    ╭───● 680  │
500 │                              ╭─╮       ╭───╮                       │      ┊   │
    │                       ╭──────╯ ╰───────╯   ╰───────────────────────╯      ┊   │  ← 160 px tall
250 │              ╭────────╯                                                   ┊   │
    │      ╭───────╯                                                            ┊   │
  0 │──────╯                                                                    ┊   │
    └──────────────────────────────────────────────────────────────────────────────  ┘
                                                                                ↑
                                                     vertical "now" dashed line ┘
```

- **Y-axis labels** at `0`, `25%`, `50%`, `75%`, `max` of the auto-scaled range, formatted via the existing `formatScale` helper (compresses `1000 → "1k"`). Color `#64748b`, font `8px ui-monospace, Menlo, monospace`.
- **Gridlines** stay at the existing color `#1e293b`.
- **Peak horizontal line:** dashed amber stroke (`rgba(245, 158, 11, 0.7)`, `dasharray: 3 3`, width 1.25, drop-shadow blur 3 px), drawn at the y-position corresponding to the chart's `peak` prop. Hidden when `peak <= 0`.
- **Peak label:** `PEAK <value>` in amber (`rgba(245, 158, 11, 0.85)`, `8 px ui-monospace`), anchored at the right edge of the chart, vertically aligned just above the peak line.
- **Line stroke:** horizontal `CanvasGradient` matching the gauge's variant gradient *exactly* (two stops, same colors as the gauge arc). Download: `#38bdf8 → #a855f7` at stops `0 / 1`. Upload: `#a78bfa → #f472b6` at stops `0 / 1`. Width 2.
- **Fill below the line:** vertical multi-stop `CanvasGradient`. Download: `rgba(168, 85, 247, 0.22)` → `rgba(56, 189, 248, 0.14)` → `rgba(56, 189, 248, 0)` at stops `0 / 0.5 / 1`. Upload: analogous violet → pink fade.
- **Glow on the line:** existing `ctx.shadowBlur = 6` (set in `drawAxes` hook) keeps. The gradient stroke inherits it automatically.
- **Cursor dot:** circle at the latest sample's `(x, y)`, radius 3.5, fill matches the variant's accent (`#38bdf8` for down, `#a78bfa` for up), CSS-animated radius pulse `2.6 → 3.6` over 1.4 s. Drop-shadow halo (4 px) in the variant accent.
- **Current-value tag:** the latest sample's Mbps (formatted via `formatMbps`) anchored just above the cursor dot. Color `#e2e8f0`, font `9 px ui-monospace`, weight 600. Painted with a 3 px stroke in `#050912` so it stays readable when it crosses the line/fill (SVG `paint-order: stroke`).
- **"Now" line:** dashed vertical line from the cursor dot down to the chart's bottom edge. Stroke `rgba(248, 250, 252, 0.18)`, `dasharray: 2 3`. Subtle — frames the cursor without competing with the chart line.

## Architecture

The chart already owns a uPlot canvas. The new chrome splits cleanly across two layers:

- **uPlot canvas** (existing): line, fill, axes, grid, peak horizontal line + label, glow.
- **React-rendered SVG overlay**: cursor dot, current-value tag, vertical "now" line.

```
┌──────────────────────────────────────────────────────┐
│ DirectionChart container (relative)                  │
│  ┌──────────────────────────────────────────────────┐│
│  │ uPlot canvas (z=0)                               ││
│  │   axes / grid / line / fill / peak line / glow   ││
│  └──────────────────────────────────────────────────┘│
│  ┌──────────────────────────────────────────────────┐│
│  │ SVG overlay (z=1, absolute, pointer-events: none)││
│  │   cursor dot + value tag + "now" line            ││
│  └──────────────────────────────────────────────────┘│
└──────────────────────────────────────────────────────┘
```

The split is intentional: cursor pulse is animated, and CSS keyframes on a static SVG element are simpler than driving a canvas animation loop. Peak line is static once peak settles, so canvas is fine for it.

## Component changes

### `DirectionChart` props (additive)

```ts
type Props = {
  samples: LiveSample[];
  direction: Exclude<Direction, 'none'>;
  active: boolean;
  /** Run-peak Mbps for this direction; 0 hides the peak line. */
  peak: number;
};
```

`Home.tsx` already tracks `peakDown` / `peakUp` (Task 6 of the previous redesign). It just needs to pass them to the two `<DirectionChart>` instances.

### Internals

The `VARIANT` table grows two fields per direction:

```ts
const VARIANT = {
  down: {
    label: 'Download',
    accent: '#38bdf8',
    strokeStops: ['#38bdf8', '#a855f7'],
    fillStops: ['rgba(168, 85, 247, 0.22)', 'rgba(56, 189, 248, 0.14)', 'rgba(56, 189, 248, 0)'],
    shadow: 'rgba(56, 189, 248, 0.7)',
  },
  up: {
    label: 'Upload',
    accent: '#a78bfa',
    strokeStops: ['#a78bfa', '#f472b6'],
    fillStops: ['rgba(244, 114, 182, 0.22)', 'rgba(167, 139, 250, 0.14)', 'rgba(167, 139, 250, 0)'],
    shadow: 'rgba(167, 139, 250, 0.7)',
  },
} as const;
```

The `series.stroke` callback returns a horizontal `CanvasGradient` from the bbox left to bbox right. The `series.fill` callback returns a vertical multi-stop gradient, replacing the current two-stop one.

A new `hooks.draw` callback (chained after the existing shadow-clear) draws the peak line + label when `peak > 0`. It uses `u.valToPos(peak, 'y', true)` to convert peak Mbps to a canvas y-pixel and strokes a dashed line across the bbox, then fills `PEAK <value>` text.

A new SVG overlay child `<svg className="absolute inset-0 pointer-events-none">` renders inside the chart container. Its size matches the uPlot canvas's outer rect. It contains:

- `<line>` for the dashed "now" connector (only when there's at least one sample for this direction).
- `<circle>` for the cursor dot, with a CSS class `chart-cursor` whose keyframe pulses `r` 2.6 → 3.6.
- `<text>` for the current-value tag with `paintOrder="stroke"` and a dark stroke for legibility.

Cursor positions are read via `plot.valToPos(t, 'x')` and `plot.valToPos(mbps, 'y')` after each `setData`. uPlot returns CSS-pixel coordinates by default — exactly the coordinate space the absolute-positioned overlay SVG lives in. The result is committed to React state so the SVG re-renders.

### `axes` config

```ts
axes: [
  // x: time axis, kept as-is (no labels relevant to a 30-second window).
  { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
  // y: monospaced labels, "1k"-compressed via formatScale.
  {
    stroke: '#94a3b8',
    grid: { stroke: '#1e293b' },
    font: '8px ui-monospace, Menlo, monospace',
    values: (_u, vals) => vals.map((v) => formatScale(v)),
  },
],
```

`formatScale` is currently a helper inside `Gauge.tsx`. Extract to `web/src/lib/format.ts` so both the gauge and the chart import it. Move `formatMbps` along with it for symmetry. Both files re-import from the new location.

## Animations

Three animations on the chart, all paused or absent under `prefers-reduced-motion: reduce`:

1. **Header active dot** (existing, `animate-pulse`). Tailwind already disables this under reduced motion via its plugin defaults.
2. **Cursor dot pulse**: new CSS keyframe `chart-cursor-pulse` (1.4 s ease-in-out infinite, `r: 2.6 → 3.6`, `opacity: 0.85 → 1`). Disabled under `prefers-reduced-motion: reduce` via the same `@media` block in `index.css` that disables the gauge animations.
3. **Position update on new samples**: cursor jumps to the latest sample on each `setData`. No tween — the chart's value is the real reading. (No reduced-motion handling needed; there's no animation to disable.)

## Files touched

- **Modify** `web/src/components/DirectionChart.tsx` — the bulk of the change. Adds the `peak` prop, the new variant fields, the gradient stroke / fill callbacks, the peak-line draw hook, the SVG overlay, the React state for cursor positions, the axis font + values formatter.
- **Modify** `web/src/routes/Home.tsx` — pass `peak={peakDown}` / `peak={peakUp}` to the two charts.
- **Modify** `web/src/index.css` — add the `chart-cursor-pulse` keyframe, the `.chart-cursor` rule, and add the cursor selectors to the existing `prefers-reduced-motion: reduce` block.
- **Create** `web/src/lib/format.ts` — extract `formatMbps` and `formatScale` from `Gauge.tsx`.
- **Modify** `web/src/components/Gauge.tsx` — re-import `formatMbps` and `formatScale` from `../lib/format` instead of defining them locally.
- **Untouched:** the engine (`speedtest.ts`), API client, `StatCards`, `History`, `ShareLink`, `Result.tsx`, the e2e tests.

## Risks and tradeoffs

- **uPlot stroke gradient + canvas shadow interaction.** The `drawAxes` hook sets `ctx.shadowBlur = 6` before the series stroke. With a `CanvasGradient` stroke, the shadow is computed from the rendered stroke, so the glow color depends on the gradient color at each x. That's the intended look — multi-color glow. If profiling shows it's expensive, fall back to a solid-color stroke and keep the gradient on the fill only.
- **SVG overlay sized to the uPlot rect.** uPlot's canvas occupies the outer `containerRef` div. The overlay must use the same coordinate space. Approach: read `plot.valToPos(value, scale, true)` (the `true` flag returns canvas pixels), and bind the SVG's `viewBox` to the canvas pixel size. On window resize, both the canvas and the overlay refresh.
- **Cursor position update timing.** React state updates after `setData` in the data-push effect. Order: `plot.setData → plot.valToPos returns updated positions → setCursor(...) → React re-renders SVG`. Timing is fine — the new positions are visible within one frame of the data update.
- **Performance:** at ≤200 samples/run, the existing TODO ("rebuild xs/ys per render") still holds; this design adds one extra `valToPos` call per sample-push and one React render of a single SVG with ~3 elements. Negligible.

## Testing

- **Manual:** start the dev server, run a real test on a fast and a slow connection. Verify:
  - Y-axis shows `0` / `~mid` / `1k`-style labels in mono font.
  - Faint gridlines at every major tick.
  - During a download with rising values, the cyan→violet gradient sweeps along the line; the fill below picks up the same gradient.
  - The cursor dot pulses at the latest sample, with the current Mbps floating above it in mono with a readable dark outline.
  - The "now" line drops cleanly from the dot to the bottom edge.
  - When a sample tops the previous peak, the dashed amber peak line moves up and the `PEAK <value>` tag follows.
  - Both charts render independently — peak markers don't bleed across directions.
- **Reduced-motion:** toggle `prefers-reduced-motion: reduce` in DevTools. Confirm the cursor dot stops pulsing (radius locks at 3.5) but stays visible at the latest sample.
- **No new unit tests** — the change is presentational; the existing Playwright smoke is unaffected (it doesn't assert anything inside the chart).
- **Reuse the `formatMbps`/`formatScale` extraction.** Spot-check the gauge readout still formats values identically after the helper move.

## Open questions

None.
