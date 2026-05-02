# Fancy Charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the per-direction charts as instrument-rich as the gauges: monospaced y-axis labels, dashed amber peak horizontal line, variant gradient stroke, multi-stop fill, glowing pulsing cursor at the latest sample with a current-Mbps annotation, and a faint dashed "now" line.

**Architecture:** Frontend-only. Bulk of the change is in `web/src/components/DirectionChart.tsx`. The chart already owns its uPlot canvas; this plan adds an SVG overlay sibling for cursor / value tag / "now" line, layered over the canvas via absolute positioning. Static chrome (peak line, axis labels, gradient stroke/fill) goes through uPlot's hooks/config; animated chrome (cursor pulse) lives in the SVG overlay with a CSS keyframe so we don't write a per-frame canvas animation loop.

**Tech Stack:** React 18, TypeScript, uPlot 1.6, Tailwind 3. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-05-02-fancy-charts-design.md`

---

## File map

- **Create** `web/src/lib/format.ts` — shared `formatMbps` and `formatScale` helpers, extracted from `Gauge.tsx` so both the gauge and the chart import the same functions.
- **Modify** `web/src/components/Gauge.tsx` — drop the local `formatMbps` / `formatScale` definitions and import them from `../lib/format`. No other Gauge changes.
- **Modify** `web/src/components/DirectionChart.tsx` — bulk of the work. New `peak` prop, expanded `VARIANT` table (accent, strokeStops, fillStops, shadow), monospaced y-axis with `formatScale`, gradient stroke + multi-stop fill, peak horizontal line draw hook, SVG overlay for cursor/value/now-line, React state for cursor position.
- **Modify** `web/src/routes/Home.tsx` — pass `peak={peakDown}` and `peak={peakUp}` to the two `<DirectionChart>` instances. Already tracks the peaks; just needs to forward them.
- **Modify** `web/src/index.css` — add the `chart-cursor-pulse` keyframe and selector; add the cursor selector to the existing `prefers-reduced-motion: reduce` block.
- **Untouched:** speedtest engine, API client, StatCards, History, ShareLink, Result.tsx, e2e tests.

## Direction colors (locked)

These match the gauge's variant gradient *exactly* so the line and the gauge arc above it sweep through the same colors.

- **Download** (`'down'`)
  - `accent`: `#38bdf8` (cursor dot fill, header label)
  - `strokeStops`: `['#38bdf8', '#a855f7']` at offsets `0` and `1`
  - `fillStops`: `['rgba(168, 85, 247, 0.22)', 'rgba(56, 189, 248, 0.14)', 'rgba(56, 189, 248, 0)']` at offsets `0` / `0.5` / `1`
  - `shadow` (existing): `'rgba(56, 189, 248, 0.7)'`
- **Upload** (`'up'`)
  - `accent`: `#a78bfa`
  - `strokeStops`: `['#a78bfa', '#f472b6']`
  - `fillStops`: `['rgba(244, 114, 182, 0.22)', 'rgba(167, 139, 250, 0.14)', 'rgba(167, 139, 250, 0)']`
  - `shadow` (existing): `'rgba(167, 139, 250, 0.7)'`

---

## Task 1: Extract format helpers to a shared module

**Files:**
- Create: `web/src/lib/format.ts`
- Modify: `web/src/components/Gauge.tsx` (remove local definitions, add import)

- [ ] **Step 1.1: Create `web/src/lib/format.ts`**

```ts
// Shared number-formatting helpers used by the gauge and the chart so both
// surfaces format Mbps the same way.

/** Mbps with sensible precision regardless of magnitude. */
export function formatMbps(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(0);
  if (n >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

/** Scale-axis labels: compresses 1000+ to k-suffixed strings ("1k", "2.5k"). */
export function formatScale(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return Math.round(n).toString();
}
```

- [ ] **Step 1.2: Update `web/src/components/Gauge.tsx`**

Add this import near the top (immediately below the existing React imports):

```tsx
import { formatMbps, formatScale } from '../lib/format';
```

Then **delete** the two local function definitions of `formatMbps` and `formatScale` (lines 96-109 in the current file). Leave the rest of the file alone.

- [ ] **Step 1.3: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. The Gauge component should still render identically — same helpers, just imported.

- [ ] **Step 1.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/lib/format.ts web/src/components/Gauge.tsx && git commit -m "refactor(web): extract formatMbps/formatScale to shared lib/format"
```

---

## Task 2: Add the `peak` prop to `DirectionChart` and pass it from `Home`

**Files:**
- Modify: `web/src/components/DirectionChart.tsx` (add `peak` to Props; do not consume yet)
- Modify: `web/src/routes/Home.tsx` (pass `peak` to both chart instances)

This is a no-op render change that just plumbs the prop through. Subsequent tasks consume it.

- [ ] **Step 2.1: Add the prop to `web/src/components/DirectionChart.tsx`**

In the existing `Props` type, add a new field. The whole type should read:

```tsx
type Props = {
  /** All samples; this component filters to its own direction. */
  samples: LiveSample[];
  /** Which direction to plot. */
  direction: Exclude<Direction, 'none'>;
  /** Whether this direction is currently being measured (drives the header dot). */
  active: boolean;
  /** Run-peak Mbps for this direction; 0 hides the peak line. */
  peak: number;
};
```

Update the destructure to receive it:

```tsx
export default function DirectionChart({ samples, direction, active, peak }: Props) {
```

The component doesn't use `peak` yet. Mark it with an `_ = peak;` line at the very top of the function body so the unused-parameter warning stays quiet, then remove the marker in Task 5 when the peak line consumes the value:

```tsx
export default function DirectionChart({ samples, direction, active, peak }: Props) {
  // Consumed in Task 5 (peak horizontal line); referenced here so the build
  // doesn't trip on `noUnusedParameters` between tasks.
  void peak;
  // ...rest unchanged
```

- [ ] **Step 2.2: Pass `peak` from `web/src/routes/Home.tsx`**

In the JSX block that renders the two `<DirectionChart>` instances, add a `peak` prop on each:

```tsx
<DirectionChart
  samples={samples}
  direction="down"
  active={activeDirection === 'down'}
  peak={peakDown}
/>
<DirectionChart
  samples={samples}
  direction="up"
  active={activeDirection === 'up'}
  peak={peakUp}
/>
```

`peakDown` and `peakUp` are already in scope (Task 6 of the previous gauge redesign added them).

- [ ] **Step 2.3: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. UI is unchanged — peak isn't rendered yet.

- [ ] **Step 2.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/DirectionChart.tsx web/src/routes/Home.tsx && git commit -m "feat(web): plumb peak prop into DirectionChart (no-op render)"
```

---

## Task 3: Monospaced y-axis with `formatScale`

**Files:**
- Modify: `web/src/components/DirectionChart.tsx`

The existing axes config uses uPlot's defaults for tick text. We override the y-axis with a mono font and the `formatScale` formatter so the labels read like the gauge's scale labels.

- [ ] **Step 3.1: Import `formatScale`**

At the top of `web/src/components/DirectionChart.tsx`, add:

```tsx
import { formatScale } from '../lib/format';
```

(Place it next to the other imports — order isn't load-bearing, but match what's there.)

- [ ] **Step 3.2: Update the y-axis config**

In the `opts` object inside the init `useEffect`, replace the existing `axes` block:

```tsx
axes: [
  { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
  { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
],
```

with:

```tsx
axes: [
  // x: kept default-ish; we don't show numeric x labels in this view.
  { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
  // y: monospaced labels via formatScale ("250", "500", "1k", "2.5k").
  {
    stroke: '#94a3b8',
    grid: { stroke: '#1e293b' },
    font: '8px ui-monospace, Menlo, monospace',
    values: (_u, vals) => vals.map((v) => formatScale(v)),
  },
],
```

The `values` callback receives the array of tick values uPlot picked and returns the array of strings to render. uPlot 1.6's typing is `(self, splits, axisIdx, foundSpace, foundIncr) => string[]`; we only need the splits.

- [ ] **Step 3.3: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed.

- [ ] **Step 3.4: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/DirectionChart.tsx && git commit -m "feat(web): mono y-axis labels via formatScale on DirectionChart"
```

---

## Task 4: Variant gradient stroke + richer multi-stop fill

**Files:**
- Modify: `web/src/components/DirectionChart.tsx`

Replace the single-color stroke and two-stop fill with the variant's gradient stroke (matching the gauge arc) and a three-stop fill that mirrors the gradient.

- [ ] **Step 4.1: Expand the `VARIANT` table**

Replace the existing `VARIANT` const at the top of `web/src/components/DirectionChart.tsx` with:

```tsx
const VARIANT = {
  down: {
    label: 'Download',
    accent: '#38bdf8',
    strokeStops: ['#38bdf8', '#a855f7'] as const,
    fillStops: [
      'rgba(168, 85, 247, 0.22)',
      'rgba(56, 189, 248, 0.14)',
      'rgba(56, 189, 248, 0)',
    ] as const,
  },
  up: {
    label: 'Upload',
    accent: '#a78bfa',
    strokeStops: ['#a78bfa', '#f472b6'] as const,
    fillStops: [
      'rgba(244, 114, 182, 0.22)',
      'rgba(167, 139, 250, 0.14)',
      'rgba(167, 139, 250, 0)',
    ] as const,
  },
} as const;
```

The `accent` field is what was previously called `stroke` plus a different field name; uses are limited to the header label color and the future cursor dot. The old `stroke`/`fillTop`/`fillBottom` fields are gone.

- [ ] **Step 4.2: Update the header label color**

The header `<span>` currently reads `style={{ color: v.stroke }}`. Replace both occurrences (the label `<span>` and the active dot `<span>`) with `style={{ color: v.accent }}`.

- [ ] **Step 4.3: Replace the series stroke and fill**

In the `series` array of `opts`, replace the single y-series block:

```tsx
{
  label: v.label,
  stroke: v.stroke,
  width: 2,
  fill: (u) => {
    const ctx = u.ctx;
    const top = u.bbox.top;
    const bot = u.bbox.top + u.bbox.height;
    const grad = ctx.createLinearGradient(0, top, 0, bot);
    grad.addColorStop(0, v.fillTop);
    grad.addColorStop(1, v.fillBottom);
    return grad;
  },
  spanGaps: false,
},
```

with:

```tsx
{
  label: v.label,
  // Horizontal gradient across the chart's plot area, matching the gauge
  // variant gradient. Returned per draw because the bbox shifts on resize.
  stroke: (u) => {
    const ctx = u.ctx;
    const left = u.bbox.left;
    const right = u.bbox.left + u.bbox.width;
    const grad = ctx.createLinearGradient(left, 0, right, 0);
    grad.addColorStop(0, v.strokeStops[0]);
    grad.addColorStop(1, v.strokeStops[1]);
    return grad;
  },
  width: 2,
  // Vertical three-stop fill underneath the line — picks up both gauge
  // gradient colors with a fade to transparent.
  fill: (u) => {
    const ctx = u.ctx;
    const top = u.bbox.top;
    const bot = u.bbox.top + u.bbox.height;
    const grad = ctx.createLinearGradient(0, top, 0, bot);
    grad.addColorStop(0, v.fillStops[0]);
    grad.addColorStop(0.5, v.fillStops[1]);
    grad.addColorStop(1, v.fillStops[2]);
    return grad;
  },
  spanGaps: false,
},
```

- [ ] **Step 4.4: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. The download chart's line now sweeps cyan→violet; upload sweeps violet→pink.

- [ ] **Step 4.5: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/DirectionChart.tsx && git commit -m "feat(web): variant gradient stroke + multi-stop fill on chart line"
```

---

## Task 5: Peak horizontal line + amber tag

**Files:**
- Modify: `web/src/components/DirectionChart.tsx`

Draw a dashed amber horizontal line at the y-position corresponding to `peak` Mbps, plus a `PEAK <value>` text tag at the right edge. Hidden when `peak <= 0`.

- [ ] **Step 5.1: Bring `formatMbps` into scope**

Add to the existing import from `../lib/format`:

```tsx
import { formatMbps, formatScale } from '../lib/format';
```

- [ ] **Step 5.2: Capture `peak` in a ref so the draw hook reads the latest value**

The init `useEffect` runs once and the closure inside `hooks.draw` would otherwise see only the initial `peak`. Add a ref near the top of the component (next to `containerRef` / `plotRef`):

```tsx
const peakRef = useRef(peak);
```

And add a tiny effect that keeps it current:

```tsx
useEffect(() => {
  peakRef.current = peak;
  plotRef.current?.redraw();
}, [peak]);
```

`plot.redraw()` is uPlot's "re-render with current data" call — it triggers the draw hook chain so the peak line updates without a setData. The cost is one extra canvas pass per peak change; peak changes at most once per sample, so this is fine.

Now remove the `void peak;` placeholder line that Task 2 left in the function body.

- [ ] **Step 5.3: Add the peak draw hook**

Replace the existing `hooks` block in `opts` with this version. The `drawAxes` (shadow on) and post-`draw` (shadow off) callbacks stay; a new `draw` callback in front of the shadow-clear draws the peak chrome:

```tsx
hooks: {
  // drawAxes fires after axes finish painting and before the series step in
  // drawOrder. Setting shadow state here means the series stroke inherits
  // the glow while axes/grid stay un-glowed.
  drawAxes: [
    (u) => {
      u.ctx.shadowColor = shadowColor;
      u.ctx.shadowBlur = 6;
    },
  ],
  draw: [
    // 1. Reset the canvas shadow so the peak line and any later painters
    //    aren't glowing.
    (u) => {
      u.ctx.shadowColor = 'transparent';
      u.ctx.shadowBlur = 0;
    },
    // 2. Peak line + amber "PEAK <value>" tag. Hidden when peak <= 0.
    (u) => {
      const p = peakRef.current;
      if (p <= 0) return;
      const y = u.valToPos(p, 'y', true);
      const left = u.bbox.left;
      const right = u.bbox.left + u.bbox.width;
      const ctx = u.ctx;
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.7)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
      ctx.font = '8px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`PEAK ${formatMbps(p)}`, right - 2, y - 2);
      ctx.restore();
    },
  ],
},
```

Note that `valToPos(p, 'y', true)` returns canvas-pixel coordinates — the right space for canvas drawing. The earlier `bbox.left` / `bbox.left + bbox.width` are also canvas pixels.

- [ ] **Step 5.4: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed. Run a real test in the dev server: a dashed amber line should appear at the peak value with `PEAK <n>` text at the right edge.

- [ ] **Step 5.5: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/DirectionChart.tsx && git commit -m "feat(web): peak horizontal line + amber tag on chart"
```

---

## Task 6: SVG overlay layer with cursor + value tag + "now" line

**Files:**
- Modify: `web/src/components/DirectionChart.tsx`

The cursor pulses, so it lives in an SVG overlay above the canvas (CSS keyframes are simpler than driving canvas redraws every frame). The CSS keyframe itself lands in Task 7 — this task adds the static markup and the React state that tracks the cursor's pixel position.

- [ ] **Step 6.1: Add cursor state and a ref for the latest sample's data values**

Add these near the existing refs / state:

```tsx
const [cursor, setCursor] = useState<{ x: number; y: number; mbps: number } | null>(null);
// Latest in-direction sample's data values (NOT pixel coords). Held in a
// ref so the resize listener can re-derive pixel positions without needing
// to re-register on every sample push.
const cursorDataRef = useRef<{ t: number; mbps: number } | null>(null);
```

`cursor` (state) drives the SVG render; `cursorDataRef` (ref) keeps the listener stable.

- [ ] **Step 6.2: Update the data-push effect to compute cursor position**

Replace the existing data-push `useEffect` (the one keyed on `[samples, direction]`) with this version. It still rebuilds xs/ys, but after `setData` it reads the latest sample's plot position and writes it to React state, plus updates `cursorDataRef` so the resize listener can re-derive pixel positions later:

```tsx
useEffect(() => {
  if (!plotRef.current) return;
  // Rebuilds both arrays each render. Fine at the expected ≤200 samples/run;
  // TODO: if sample throughput climbs, append to existing arrays instead of
  // rebuilding (track a length ref and splice the tail).
  const xs: number[] = [];
  const ys: (number | null)[] = [];
  let lastT: number | null = null;
  let lastMbps: number | null = null;
  for (const s of samples) {
    xs.push(s.t / 1000);
    if (s.direction === direction) {
      ys.push(s.mbps);
      lastT = s.t / 1000;
      lastMbps = s.mbps;
    } else {
      ys.push(null);
    }
  }
  // uPlot's AlignedData type is narrower than its runtime contract;
  // nulls are valid gap markers for off-direction samples.
  plotRef.current.setData([xs, ys] as AlignedData);

  if (lastT != null && lastMbps != null) {
    // valToPos with the canPxOut flag *omitted* (defaults to false) returns
    // CSS-pixel coordinates relative to the chart's outer rect — the same
    // coordinate space the absolute-positioned overlay SVG lives in.
    const x = plotRef.current.valToPos(lastT, 'x');
    const y = plotRef.current.valToPos(lastMbps, 'y');
    cursorDataRef.current = { t: lastT, mbps: lastMbps };
    setCursor({ x, y, mbps: lastMbps });
  } else {
    cursorDataRef.current = null;
    setCursor(null);
  }
}, [samples, direction]);
```

- [ ] **Step 6.3: Update the resize handler to refresh cursor position**

The existing `onResize` only updates the plot size. After the size change, the cursor's pixel position is stale until the next sample arrives. Update the resize listener inside the existing init effect to also recompute the cursor from `cursorDataRef`. The handler closes over the ref, not over `samples`/`direction`, so the listener stays registered for the lifetime of the plot — no re-registration on every sample push.

In the init `useEffect`, replace the existing `onResize` definition:

```tsx
const onResize = () => {
  if (plotRef.current && containerRef.current) {
    plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 160 });
  }
};
```

with:

```tsx
const onResize = () => {
  if (!plotRef.current || !containerRef.current) return;
  plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 160 });
  // Re-derive the cursor's pixel position against the new bbox. Reads
  // data values from cursorDataRef so this listener doesn't need to be
  // re-registered when samples change.
  const data = cursorDataRef.current;
  if (data == null) {
    setCursor(null);
    return;
  }
  setCursor({
    x: plotRef.current.valToPos(data.t, 'x'),
    y: plotRef.current.valToPos(data.mbps, 'y'),
    mbps: data.mbps,
  });
};
```

The init effect's `addEventListener('resize', onResize)` and cleanup (`removeEventListener` + `plotRef.current?.destroy()`) both stay. No new effect added.

- [ ] **Step 6.4: Replace the chart container JSX with the layered version**

Currently the JSX is:

```tsx
return (
  <div className="w-full">
    <div className="flex items-center gap-2 mb-1 px-1">
      <span className="text-[9px] uppercase tracking-[0.2em]" style={{ color: v.accent }}>
        {v.label}
      </span>
      {active && (
        <span className="text-[10px] animate-pulse" style={{ color: v.accent }} aria-hidden>
          ●
        </span>
      )}
    </div>
    <div ref={containerRef} className="w-full" />
  </div>
);
```

Replace it with the layered version (header unchanged, chart container becomes `relative` with an absolute SVG sibling):

```tsx
return (
  <div className="w-full">
    <div className="flex items-center gap-2 mb-1 px-1">
      <span className="text-[9px] uppercase tracking-[0.2em]" style={{ color: v.accent }}>
        {v.label}
      </span>
      {active && (
        <span className="text-[10px] animate-pulse" style={{ color: v.accent }} aria-hidden>
          ●
        </span>
      )}
    </div>
    <div className="relative w-full">
      <div ref={containerRef} className="w-full" />
      {cursor && (
        <svg
          className="absolute inset-0 pointer-events-none overflow-visible"
          aria-hidden
        >
          {/* Vertical "now" dashed line from cursor down to the chart bottom. */}
          <line
            x1={cursor.x}
            y1={cursor.y}
            x2={cursor.x}
            y2={150 /* chart canvas is 160 px tall; stop a hair short of the x-axis */}
            stroke="rgba(248, 250, 252, 0.18)"
            strokeWidth={1}
            strokeDasharray="2 3"
          />
          {/* Glowing pulsing cursor dot. CSS keyframe lands in Task 7. */}
          <circle
            cx={cursor.x}
            cy={cursor.y}
            r={3.5}
            className="chart-cursor"
            fill={v.accent}
            style={{ filter: `drop-shadow(0 0 4px ${v.accent})` }}
          />
          {/* Current-Mbps text floating above the dot, with a dark stroke
              so it stays readable when it crosses the line/fill. */}
          <text
            x={cursor.x}
            y={cursor.y - 8}
            textAnchor="middle"
            fontSize={9}
            fontFamily="ui-monospace, Menlo, monospace"
            fontWeight={600}
            fill="#e2e8f0"
            stroke="#050912"
            strokeWidth={3}
            paintOrder="stroke"
          >
            {formatMbps(cursor.mbps)}
          </text>
        </svg>
      )}
    </div>
  </div>
);
```

The `overflow-visible` on the SVG lets the value text and pulsing-dot halo extend a few pixels beyond the canvas rect when the latest sample is right at the edge.

- [ ] **Step 6.5: Typecheck and build**

```bash
cd /home/seitz/git/myspeed/web && pnpm tsc --noEmit && pnpm build
```

Both must succeed.

- [ ] **Step 6.6: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/components/DirectionChart.tsx && git commit -m "feat(web): SVG overlay with cursor dot, current-Mbps tag, now line"
```

---

## Task 7: Cursor pulse keyframe + reduced-motion handling

**Files:**
- Modify: `web/src/index.css`

The `<circle className="chart-cursor">` placed by Task 6 currently renders as a static fill. Add a CSS keyframe that pulses its radius and opacity, and disable it under `prefers-reduced-motion: reduce` alongside the existing gauge animations.

- [ ] **Step 7.1: Append the cursor keyframe and selector to `web/src/index.css`**

Find the existing gauge motion block (it starts with `/* Gauge motion. The arc and hub use data-active="true" to opt in. */`). After the closing `}` of the existing `prefers-reduced-motion` block at the end, append:

```css
/* Chart cursor: pulses the latest-sample dot in DirectionChart's overlay. */
@keyframes chart-cursor-pulse {
  0%, 100% { r: 2.6; opacity: 0.85; }
  50%      { r: 3.6; opacity: 1; }
}
.chart-cursor {
  animation: chart-cursor-pulse 1.4s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .chart-cursor {
    animation: none;
  }
}
```

- [ ] **Step 7.2: Build**

```bash
cd /home/seitz/git/myspeed/web && pnpm build
```

Build must succeed. Confirm `dist/assets/index-*.css` contains `chart-cursor-pulse`:

```bash
grep -l chart-cursor-pulse /home/seitz/git/myspeed/web/dist/assets/index-*.css
```

Expected: at least one file path printed.

- [ ] **Step 7.3: Commit**

```bash
cd /home/seitz/git/myspeed && git add web/src/index.css && git commit -m "feat(web): chart-cursor-pulse keyframe + reduced-motion guard"
```

---

## Task 8: Manual visual sanity pass

**Files:** none (verification only)

Run the dev server and walk the visual checklist before declaring done.

- [ ] **Step 8.1: Start the dev server and the Go backend**

In one terminal:

```bash
cd /home/seitz/git/myspeed/web && pnpm dev
```

In another terminal:

```bash
cd /home/seitz/git/myspeed && go run ./cmd/speedtest
```

Open `http://localhost:5173/`.

- [ ] **Step 8.2: Run a real test and confirm the visual checklist**

Click **Start test** and during/after the run, verify:

1. **Y-axis labels** read in monospaced font (`0`, `~mid`, `1k` style) on both charts.
2. **Faint gridlines** appear at every major y-tick (matching the previous behavior).
3. **Line stroke** sweeps cyan→violet on the download chart and violet→pink on the upload chart. The neon glow tracks the gradient.
4. **Fill below the line** picks up the multi-stop gradient — visible as a soft cyan/violet wash on the download chart, violet/pink on the upload.
5. **Peak horizontal line** in dashed amber appears as soon as the run records its first sample, with `PEAK <value>` text at the right edge of the chart. The line moves up when a sample tops the previous peak.
6. **Cursor dot** pulses at the latest sample of the active direction, in the variant accent color. Inactive direction has no cursor (no samples for that direction yet) or a static cursor at the last sample (after the phase ends).
7. **Current-value tag** floats just above the cursor in mono with a dark outline; readable even when it crosses the line.
8. **"Now" dashed line** drops vertically from the cursor toward the x-axis.
9. **Both charts** have independent peak markers and y-axes — peakDown and peakUp don't bleed across.

- [ ] **Step 8.3: Reduced-motion check**

In Chrome DevTools → Rendering → "Emulate CSS media feature prefers-reduced-motion" → "reduce". Reload, run a test:

- The header active dot stops pulsing.
- The cursor dot locks at radius 3.5 (no pulse).
- The gauge animations remain disabled (existing behavior — confirm regression-free).

- [ ] **Step 8.4: Resize check**

Resize the browser horizontally a couple of times during a run. The cursor and peak line should stay anchored to their data values — not drift relative to the line.

- [ ] **Step 8.5: No commit needed for this task.**

If any item fails, file the issue against the relevant earlier task and revisit.

---

## Notes for the implementing agent

- **No new dependencies.** Everything uses the existing React + uPlot + Tailwind stack.
- **`peakRef.current = peak` + `plot.redraw()`** is intentional. Putting `peak` in a ref keeps the closure inside `hooks.draw` reading the latest value without reinitializing the whole plot on every peak update.
- **`valToPos` flag matters.** Inside canvas hooks (Task 5) we want canvas pixels: `valToPos(v, scale, true)`. For the SVG overlay (Task 6) we want CSS pixels: `valToPos(v, scale)` with the flag omitted.
- **The plan deliberately keeps each task in its own commit** so the redesign reads as a sequence of focused changes in `git log`.
- If a typecheck fails, fix and re-run before moving to the next step. Don't bundle multiple steps into one commit.
