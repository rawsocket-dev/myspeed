# Gauge and Chart Redesign

**Date:** 2026-05-02
**Scope:** Frontend-only visual redesign of the Home route's measurement panel. Backend, measurement engine, and stored result schema are unchanged.

## Goals

1. Make the Download/Upload gauges look "fancier" — more instrument, more motion, distinct from the current sparse arc.
2. Split the single combined `LiveChart` into two separate charts, one per direction, so each direction's time-series reads cleanly on its own.

## Non-goals

- No changes to the speedtest engine, the Cloudflare library config, or the `/__down`/`/__up` endpoints.
- No changes to the Result model, history, or share view.
- No restyling of the StatCards (latency/jitter/loaded) — out of scope.
- No new metrics displayed.

## Visual direction

**Cyberpunk neon glow.** Dark panel background (radial gradient from `#0c1629` to `#050912`), cyan→violet gradient on the active gauge arc, drop-shadow glow on glowing strokes, monospaced readouts. Gauges and charts share this language.

Direction colors stay consistent with today's code:
- Download: `#38bdf8` (cyan-400) → `#22d3ee` accents → gradient stop `#a855f7` (purple-500) at the top of the dial
- Upload: `#a78bfa` (violet-400) → gradient analog with a complementary accent

## Layout

```
┌─────────────────────────────────────────────────────────┐
│  ┌──────────────┐    ┌──────────────┐                   │
│  │  DOWNLOAD    │    │  UPLOAD      │   gauges row      │
│  │   [gauge]    │    │   [gauge]    │   (2-up, side-by-side)
│  │   680 Mbps   │    │   425 Mbps   │                   │
│  └──────────────┘    └──────────────┘                   │
│                                                         │
│  ┌─────────────────────────────────────────────────┐    │
│  │  Download (full-width chart)                    │    │
│  └─────────────────────────────────────────────────┘    │
│  ┌─────────────────────────────────────────────────┐    │
│  │  Upload (full-width chart)                      │    │
│  └─────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

Gauges side-by-side at the top, two charts stacked below at full width. Chart heights stay around the current 200 px each. The whole panel keeps its existing rounded card frame but adopts the radial gradient background.

## Gauge — full-instrument neon

Single `Gauge` component handles both directions; per-direction colors are passed in. Geometry: 270° arc centered at viewBox `(100, 100)`, radius 80, start `-135°`, end `+135°`.

### Layers, bottom to top

1. **Track** — `#1e2c44`, stroke 12, rounded caps. Full sweep.
2. **Tick ring** — 5 major ticks (every 67.5°), 12 minor ticks between them (every 13.5°). Drawn at radius ~70 → ~75 (tip 9 px for major, 5 px for minor). Major: `#475569`. Minor: `#2c3e5c`.
3. **Scale numbers** — placed just outside the major ticks (radius ~88). Five labels at 0%, 25%, 50%, 75%, 100% of `max`. Format with the existing `formatMbps` helper, but compress 1000+ as `1k`, 10000+ as `10k`, etc., to keep them short. Color `#64748b`, `8 px ui-monospace`.
4. **Peak marker** — single dashed amber tick (`rgba(245,158,11,0.7)`, dasharray `2 2`, stroke 2.5) drawn at the angle of the highest reading observed for that direction during this run. Hidden when `peak <= 0`. Reset to 0 at the start of every run.
5. **Active arc** — gradient stroke (`#22d3ee` → `#a855f7` for download; analogous gradient for upload), stroke 12, rounded caps. Subtle breathing glow via animated `filter: drop-shadow` (2.4 s ease-in-out infinite). Breathing pauses when the gauge is inactive.
6. **Needle** — `#f0f9ff` line from center to needle tip, stroke 2.5, with a small drop-shadow halo. Smooth interpolation: a `requestAnimationFrame` loop tweens the rendered angle toward the target value with a 200 ms ease-out time constant, so jumpy raw samples don't snap the needle.
7. **Center hub** — pulsing dot at the gauge center (radius 2 → 3.5 over 1.6 s), color matches the direction's accent. Pulse pauses when the gauge is inactive.
8. **Labels** — direction label above the dial (`9 px`, letter-spacing `3 px`, uppercase, accent color), main readout below (`26 px ui-monospace`, slate-200), unit `MBPS` (`9 px`, slate-500). Below the unit, an optional peak readout: `PEAK 820` in muted amber if a peak exists, hidden otherwise.

### Data inputs (component props)

```ts
type Props = {
  value: number;          // current Mbps
  peak: number;           // peak Mbps observed this run; 0 hides marker
  max: number;            // gauge ceiling (niceMax-rounded, per direction)
  label: string;          // "Download" | "Upload"
  active: boolean;        // drives breathing glow + pulse + opacity
  variant: 'download' | 'upload';  // selects gradient + accent colors
};
```

### Active vs inactive

- **Active** (`active === true`): full opacity, breathing glow on the arc, pulsing center dot, smooth needle tween.
- **Inactive** (`active === false`): opacity `0.55`, breathing/pulse paused, needle holds at last value (does not snap to 0).

This mirrors today's behavior — the just-finished direction stays at its final value while the next phase runs.

## Chart — neon-styled, per direction

`LiveChart` is split into `DirectionChart` (a single-series uPlot wrapper). Two instances on the page: one for download samples, one for upload samples.

### Each instance owns

- Its own samples array, derived from the unified sample stream by filtering `direction === 'down' | 'up'`.
- Its own y-axis range. Default: auto. When the parent passes a `yMax`, fix the range to `[0, yMax]`. Initial implementation uses auto-scale per chart (so a 50 Mbps upload chart isn't dwarfed by a 10 Gbps download chart). This is a behavior change from today's shared-axis chart and is intentional.

### Visual treatment

- Background: transparent so the panel's radial gradient shows through.
- Line: stroke matches the direction's accent (`#38bdf8` or `#a78bfa`), width 2, with a neon glow. The glow is applied via a uPlot `hooks.drawSeries` (or `hooks.draw`) callback that sets `ctx.shadowColor` and `ctx.shadowBlur = 6` before the series is stroked, so axes and grid stay un-glowed. If profiling shows the canvas shadow is expensive, fall back to stroking the line twice — once wide and translucent for the glow, once normal for the line.
- Fill below the line: linear gradient from `rgba(<accent>, 0.18)` at the top to `rgba(<accent>, 0)` at the bottom.
- Grid: `#1e293b` (matches today).
- Axes: `#94a3b8` ticks, no axis label text (the chart's surrounding label header takes that role).
- Y-axis values formatted with `formatMbps`.
- A small header above each chart: direction label in the same style as the gauge label (`9 px uppercase, letter-spacing 3 px`, accent color), with a `●` pulsing dot when the chart's direction is currently active. Outside the chart canvas; styled as a flex row with the chart below.

### Empty state

Before any sample arrives for that direction, the chart renders an empty plot (no line) with the same neon-styled track/grid. Placeholder text `awaiting samples` is *not* shown — the empty plot is enough.

## Per-direction state in `Home.tsx`

The Home route currently derives `currentDown`, `currentUp`, `activeDirection` from the unified sample stream. New derived values needed:

- `peakDown` / `peakUp` — running maximum of all samples observed for that direction during the current run. Reset to 0 in `onStart()`.
- `gaugeMaxDown` / `gaugeMaxUp` — `niceMax(max(currentDir, peakDir, 100))`, computed per direction. Replaces today's single shared `gaugeMax`.

The `final` results from the engine populate `currentDown` / `currentUp` and overwrite peaks (final value is by construction ≥ peak).

The unified `samples: LiveSample[]` array stays as-is; the two chart instances each filter it. No restructuring of the sample stream.

## Files touched

- `web/src/components/Gauge.tsx` — rewrite with the layered structure above. Add tick/scale/peak rendering, breathing animation, smooth needle tween. Accept the new props.
- `web/src/components/LiveChart.tsx` — replaced by `DirectionChart.tsx` (single-series, neon-styled). Old `LiveChart` deleted.
- `web/src/routes/Home.tsx` — track per-direction peaks, compute per-direction `gaugeMax`, render two `DirectionChart` instances stacked below the gauges, apply the neon panel background.
- `web/src/routes/Result.tsx` — uses the same `Gauge` API; pass `peak: 0`, `active: false`, and the final value. Keep the share-view panel styling consistent (single static gauge or omit charts entirely; current Result.tsx shows only stats, not gauges, so verify and leave alone if so).
- `web/src/index.css` — add the `@keyframes` for the breathing glow and pulse dot if Tailwind's `animate-pulse` isn't a good fit. Inline styles work too; choose whichever keeps the component file shorter.

`speedtest.ts`, `api.ts`, `myTests.ts`, `History.tsx`, `StatCards.tsx`, `ShareLink.tsx` — untouched.

## Animations and motion

Three running animations during an active phase:

1. **Breathing glow** on the active arc — 2.4 s ease-in-out, `drop-shadow` blur radius oscillates 4 px → 18 px.
2. **Pulse dot** at center — 1.6 s ease-in-out, radius 2 → 3.5, opacity 0.55 → 1.
3. **Needle tween** — 200 ms ease-out interpolation from displayed angle toward target angle, driven by `requestAnimationFrame`. No CSS transition (the angle-based transform is computed in JS and the tween needs to track a continuously-changing target).

When `active === false`, all three pause:

- Breathing/pulse: pause via `animationPlayState: paused` or by toggling a class.
- Needle: stop the rAF loop; the displayed angle stops where it is.

`prefers-reduced-motion: reduce` disables all three: arc renders with a static (mid-strength) glow, pulse dot stays at fixed radius, needle snaps to value without tween.

## Testing

- **Manual** — `pnpm -C web dev`, run a real test on a fast and a slow connection, verify both gauges sweep correctly, peak markers stay anchored, breathing pauses on inactive direction, charts each fill their full width, and the upload chart auto-scales independently of the download chart.
- **Snapshot of static state** — extend the existing playwright e2e (`tests/e2e`) with one screenshot of the Home panel mid-test (download phase) and one of the post-test state, gated behind a flag so they aren't compared on every run (snapshot drift is more noise than signal for this kind of change).
- **No new unit tests** — the component changes are visual; the existing engine tests cover behavior.
- **Reduced-motion check** — toggle `prefers-reduced-motion: reduce` in DevTools and confirm animations stop.

## Risks and tradeoffs

- **Drop-shadow on canvas** — applying `filter: drop-shadow` to the uPlot canvas can be expensive on large series. The expected sample count per run is ≤ ~200 points, well below where filter cost matters. If profiling shows a hit, fall back to drawing the line twice with different stroke colors/widths to fake the glow.
- **Per-direction y-axis** — auto-scaling each chart independently makes a 50 Mbps upload appear visually similar in height to a 10 Gbps download. This is the intended behavior (each chart "fills" its own space), but it's worth noting for users who expect a shared scale. If feedback says the disparity is misleading, switch to a shared `niceMax(max(seenDown, seenUp))` y-axis.
- **Smooth needle interpolation lag** — the 200 ms tween means the needle visually trails the readout number by up to 200 ms at peak velocity changes. The lag is small enough that it reads as "smooth" rather than "out of sync"; if it doesn't, drop the tween.

## Open questions

None — all visual decisions made during brainstorming.
