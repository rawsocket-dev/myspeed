# Gauge and Chart Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Home route's measurement panel: replace the sparse arc gauges with neon "full-instrument" gauges (ticks, scale numbers, peak marker, breathing glow, smooth needle) and split the single combined chart into two per-direction charts stacked below the gauges.

**Architecture:** Frontend-only. Rewrite `Gauge.tsx` with a layered SVG and CSS animations. Replace `LiveChart.tsx` with a single-series `DirectionChart.tsx` and instantiate it twice (download + upload). Wire per-direction peak and niceMax in `Home.tsx`. Engine, endpoints, and stored schema untouched.

**Tech Stack:** React 18, TypeScript, Tailwind CSS 3, uPlot 1.6, Vite 5. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-05-02-gauge-and-chart-redesign-design.md`

---

## File map

- **Modify** `web/src/components/Gauge.tsx` — full rewrite. New props (`peak`, `variant`), layered SVG (track + ticks + scale + peak marker + active arc + needle + hub + labels), CSS-animated breathing glow + pulse dot, `requestAnimationFrame` needle tween, `prefers-reduced-motion` handling.
- **Create** `web/src/components/DirectionChart.tsx` — single-series uPlot wrapper with neon glow on the line via canvas-shadow draw hook, plus a small header showing the direction label and a pulse dot when the chart is active.
- **Delete** `web/src/components/LiveChart.tsx` — replaced by `DirectionChart.tsx`.
- **Modify** `web/src/routes/Home.tsx` — track per-direction peaks (`peakDown`, `peakUp`), compute per-direction `gaugeMax`, render two `DirectionChart` instances stacked below the gauges, swap the panel to the radial-gradient background, pass new props to both gauges.
- **Modify** `web/src/index.css` — add `@keyframes` and helper classes for the breathing glow + pulse dot, plus a `prefers-reduced-motion` block that pauses them.
- **Untouched:** `Result.tsx` (uses `StatCards` only, no `Gauge`/`LiveChart`), `StatCards.tsx`, `History.tsx`, `ShareLink.tsx`, `speedtest.ts`, `api.ts`, `myTests.ts`, the e2e smoke test (still asserts headings/buttons that don't change).

## Geometry constants (used throughout)

- viewBox: `0 0 200 200`
- center: `(cx, cy) = (100, 100)`
- radius: `r = 80`
- arc sweep: `-135°` (start, lower-left) to `+135°` (end, lower-right) — 270° total
- track stroke-width: `12`
- The angle helper from the existing Gauge stays:

  ```ts
  function pt(deg: number): { x: number; y: number } {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: 100 + 80 * Math.cos(rad), y: 100 + 80 * Math.sin(rad) };
  }
  ```

  And a generic angle-on-circle helper for ticks/labels at non-`r=80` radii:

  ```ts
  function ptAt(deg: number, radius: number): { x: number; y: number } {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: 100 + radius * Math.cos(rad), y: 100 + radius * Math.sin(rad) };
  }
  ```

## Direction colors

- **Download**
  - Gradient stops: `#22d3ee` → `#a855f7`
  - Accent (label, center dot, peak marker companion text, chart line): `#38bdf8`
  - Chart shadow: `rgba(56, 189, 248, 0.7)`
- **Upload**
  - Gradient stops: `#a78bfa` → `#f472b6`
  - Accent: `#a78bfa`
  - Chart shadow: `rgba(167, 139, 250, 0.7)`

## Scale labels

Three labels, at `0%`, `50%`, `100%` of `max` — placed at the start of the arc (angle `-135°`), the top of the arc (angle `0°`), and the end of the arc (angle `+135°`). Uses a new `formatScale` helper that compresses `1000+` to `k`-suffixed strings:

```ts
function formatScale(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return Math.round(n).toString();
}
```

Examples: `0 → "0"`, `250 → "250"`, `500 → "500"`, `1000 → "1k"`, `2500 → "2.5k"`, `10000 → "10k"`, `100000 → "100k"`.

---

## Task 1: Restructure Gauge component (static, no motion yet)

**Files:**
- Modify: `web/src/components/Gauge.tsx` (full rewrite)

- [ ] **Step 1.1: Replace `web/src/components/Gauge.tsx` with the new static layered structure**

```tsx
// Layered neon instrument gauge: track, tick ring, scale labels, peak marker,
// gradient active arc, needle, center hub, and text labels. Pure SVG. Motion
// (breathing glow, pulse dot, smooth needle tween, prefers-reduced-motion)
// is added in later tasks.

// Aligns with `Direction` from speedtest.ts — same vocabulary, no extra
// translation in Home.tsx.
type Variant = 'down' | 'up';

type Props = {
  /** Current Mbps. */
  value: number;
  /** Peak Mbps observed this run for this direction; 0 hides the peak marker. */
  peak: number;
  /** Visual upper bound; the arc, needle, and peak marker clamp here. */
  max: number;
  /** Label rendered above the dial (e.g. "Download" / "Upload"). */
  label: string;
  /** Whether this gauge is the active one. Inactive gauges dim. */
  active: boolean;
  /** Selects gradient + accent colors. */
  variant: Variant;
};

// Geometry constants. Keep in sync with the spec.
const CX = 100;
const CY = 100;
const R = 80;
const START = -135;
const END = 135;

const TRACK_STROKE = 12;
const TICK_INNER_R = 65; // base of tick lines
const MAJOR_TIP_R = 72;
const MINOR_TIP_R = 70;
const SCALE_R = 92; // text radius for scale labels
const PEAK_INNER_R = 65;
const PEAK_OUTER_R = 75;

// Five major ticks: at -135, -67.5, 0, 67.5, 135 degrees.
const MAJOR_TICK_DEGS = [-135, -67.5, 0, 67.5, 135];
// Twelve minor ticks: every 13.5° between majors, skipping the major angles
// themselves. Generated rather than written out so it's obvious.
const MINOR_TICK_DEGS = (() => {
  const out: number[] = [];
  for (let d = -121.5; d <= 121.5; d += 13.5) {
    // d hits major angles at -67.5, 0, 67.5 — skip those.
    if (Math.abs(d - (-67.5)) < 0.001) continue;
    if (Math.abs(d - 0) < 0.001) continue;
    if (Math.abs(d - 67.5) < 0.001) continue;
    out.push(d);
  }
  return out;
})();

const VARIANT_STYLES: Record<Variant, {
  gradId: string;
  gradStart: string;
  gradEnd: string;
  accent: string;
  needle: string;
}> = {
  down: {
    gradId: 'gauge-grad-down',
    gradStart: '#22d3ee',
    gradEnd: '#a855f7',
    accent: '#38bdf8',
    needle: '#f0f9ff',
  },
  up: {
    gradId: 'gauge-grad-up',
    gradStart: '#a78bfa',
    gradEnd: '#f472b6',
    accent: '#a78bfa',
    needle: '#f0f9ff',
  },
};

function pt(deg: number): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: CX + R * Math.cos(rad), y: CY + R * Math.sin(rad) };
}

function ptAt(deg: number, radius: number): { x: number; y: number } {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
}

function angleFor(value: number, max: number): number {
  const pct = max > 0 ? Math.max(0, Math.min(value, max)) / max : 0;
  return START + pct * (END - START);
}

function formatMbps(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(0);
  if (n >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

function formatScale(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return Math.round(n).toString();
}

export default function Gauge({ value, peak, max, label, active, variant }: Props) {
  const v = VARIANT_STYLES[variant];
  const start = pt(START);
  const end = pt(END);
  const angle = angleFor(value, max);
  const needle = pt(angle);
  const peakAngle = peak > 0 ? angleFor(peak, max) : null;

  const trackPath = `M ${start.x} ${start.y} A ${R} ${R} 0 1 1 ${end.x} ${end.y}`;
  const arcPath = (() => {
    const tip = pt(angle);
    const largeArc = angle - START > 180 ? 1 : 0;
    return `M ${start.x} ${start.y} A ${R} ${R} 0 ${largeArc} 1 ${tip.x} ${tip.y}`;
  })();

  return (
    <div
      className="flex flex-col items-center"
      style={{ opacity: active || value > 0 ? 1 : 0.55 }}
    >
      <svg viewBox="0 0 200 200" className="w-44 h-44 md:w-52 md:h-52">
        <defs>
          <linearGradient id={v.gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={v.gradStart} />
            <stop offset="1" stopColor={v.gradEnd} />
          </linearGradient>
        </defs>

        {/* Track */}
        <path
          d={trackPath}
          fill="none"
          stroke="#1e2c44"
          strokeWidth={TRACK_STROKE}
          strokeLinecap="round"
        />

        {/* Tick ring */}
        {MAJOR_TICK_DEGS.map((deg) => {
          const a = ptAt(deg, TICK_INNER_R);
          const b = ptAt(deg, MAJOR_TIP_R);
          return (
            <line
              key={`maj-${deg}`}
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="#475569" strokeWidth={1.5}
            />
          );
        })}
        {MINOR_TICK_DEGS.map((deg) => {
          const a = ptAt(deg, TICK_INNER_R);
          const b = ptAt(deg, MINOR_TIP_R);
          return (
            <line
              key={`min-${deg}`}
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="#2c3e5c" strokeWidth={1}
            />
          );
        })}

        {/* Scale labels at 0%, 50%, 100% of max */}
        {(() => {
          const positions: { deg: number; v: number }[] = [
            { deg: START, v: 0 },
            { deg: 0, v: max / 2 },
            { deg: END, v: max },
          ];
          return positions.map(({ deg, v: scaleVal }) => {
            const p = ptAt(deg, SCALE_R);
            return (
              <text
                key={`scale-${deg}`}
                x={p.x} y={p.y}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={8}
                fontFamily="ui-monospace, Menlo, monospace"
                fill="#64748b"
              >
                {formatScale(scaleVal)}
              </text>
            );
          });
        })()}

        {/* Peak marker (dashed amber) */}
        {peakAngle != null && (() => {
          const a = ptAt(peakAngle, PEAK_INNER_R);
          const b = ptAt(peakAngle, PEAK_OUTER_R);
          return (
            <line
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke="rgba(245, 158, 11, 0.7)"
              strokeWidth={2.5}
              strokeDasharray="2 2"
              style={{ filter: 'drop-shadow(0 0 3px rgba(245, 158, 11, 0.6))' }}
            />
          );
        })()}

        {/* Active arc (gradient) — wrapped so animations can target the group */}
        <g
          data-gauge-arc
          data-active={active ? 'true' : 'false'}
          style={{ filter: 'drop-shadow(0 0 6px ' + v.gradStart + ') drop-shadow(0 0 12px rgba(56,189,248,0.4))' }}
        >
          <path
            d={arcPath}
            fill="none"
            stroke={`url(#${v.gradId})`}
            strokeWidth={TRACK_STROKE}
            strokeLinecap="round"
          />
        </g>

        {/* Needle */}
        <line
          x1={CX} y1={CY} x2={needle.x} y2={needle.y}
          stroke={v.needle}
          strokeWidth={2.5}
          style={{ filter: 'drop-shadow(0 0 3px #fff)' }}
        />

        {/* Center hub */}
        <circle
          cx={CX} cy={CY} r={3.5}
          fill={v.accent}
          data-gauge-hub
          data-active={active ? 'true' : 'false'}
          style={{ filter: `drop-shadow(0 0 4px ${v.accent})` }}
        />

        {/* Direction label */}
        <text
          x={CX} y={60}
          textAnchor="middle"
          fontSize={9}
          letterSpacing={3}
          fill={v.accent}
          style={{ textTransform: 'uppercase' }}
        >
          {label}
        </text>

        {/* Readout */}
        <text
          x={CX} y={140}
          textAnchor="middle"
          fontSize={26}
          fontFamily="ui-monospace, Menlo, monospace"
          fontWeight={600}
          fill="#e2e8f0"
        >
          {formatMbps(value)}
        </text>
        <text
          x={CX} y={158}
          textAnchor="middle"
          fontSize={9}
          letterSpacing={2}
          fill="#64748b"
        >
          MBPS
        </text>

        {/* Peak readout (only when peak > 0) */}
        {peak > 0 && (
          <text
            x={CX} y={178}
            textAnchor="middle"
            fontSize={8}
            letterSpacing={1.5}
            fill="rgba(245, 158, 11, 0.85)"
          >
            {`PEAK ${formatMbps(peak)}`}
          </text>
        )}
      </svg>
    </div>
  );
}
```

- [ ] **Step 1.2: Update every Gauge usage to pass the new required props**

The new component requires `peak`, `active`, and `variant`. The current `Home.tsx` already passes `value`, `max`, `label`, `active`, and a `color` prop that no longer exists. Apply the minimal change here so TypeScript compiles; full peak/state wiring lands in Task 7.

In `web/src/routes/Home.tsx`, find the existing pair of `<Gauge ... />` calls (around lines 147-160) and update them to:

```tsx
<Gauge
  value={currentDown}
  peak={0}
  max={gaugeMax}
  label="Download"
  active={activeDirection === 'down'}
  variant="down"
/>
<Gauge
  value={currentUp}
  peak={0}
  max={gaugeMax}
  label="Upload"
  active={activeDirection === 'up'}
  variant="up"
/>
```

- [ ] **Step 1.3: Typecheck**

Run: `pnpm -C web tsc --noEmit`
Expected: clean exit, no output.

- [ ] **Step 1.4: Visual verification**

Run: `pnpm -C web dev` (in another terminal: `go run ./cmd/speedtest` so the proxy targets are live).
Open `http://localhost:5173/`, click **Start test**, and verify:
- Both gauges render with track, tick ring, three scale labels (`0` / `~mid` / `1k`-style), needle, center dot, gradient arc.
- Inactive gauge dims to ~55% opacity.
- No peak markers yet (always `peak={0}` until Task 7).
- No console errors.

- [ ] **Step 1.5: Commit**

```bash
git add web/src/components/Gauge.tsx web/src/routes/Home.tsx
git commit -m "refactor(web): rewrite Gauge as layered neon instrument (static)"
```

---

## Task 2: Add breathing glow + pulse dot animations

**Files:**
- Modify: `web/src/index.css`
- Modify: `web/src/components/Gauge.tsx` (only the inline-`style` filters; no structural change)

- [ ] **Step 2.1: Append keyframes and helper classes to `web/src/index.css`**

Append at the end of the file:

```css
/* Gauge motion. The arc and hub use data-active="true" to opt in. */
@keyframes gauge-arc-breathe {
  0%, 100% {
    filter:
      drop-shadow(0 0 4px var(--gauge-glow, #38bdf8))
      drop-shadow(0 0 8px rgba(56, 189, 248, 0.3));
  }
  50% {
    filter:
      drop-shadow(0 0 8px var(--gauge-glow, #38bdf8))
      drop-shadow(0 0 18px rgba(56, 189, 248, 0.6));
  }
}
@keyframes gauge-hub-pulse {
  0%, 100% { opacity: 0.55; r: 2; }
  50%      { opacity: 1;    r: 3.5; }
}

[data-gauge-arc][data-active="true"] {
  animation: gauge-arc-breathe 2.4s ease-in-out infinite;
}
[data-gauge-hub][data-active="true"] {
  animation: gauge-hub-pulse 1.6s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  [data-gauge-arc][data-active="true"],
  [data-gauge-hub][data-active="true"] {
    animation: none;
  }
}
```

- [ ] **Step 2.2: Hand the arc CSS variable to its glow color in `web/src/components/Gauge.tsx`**

The CSS rule references `var(--gauge-glow, #38bdf8)`. Set that variable on the arc group so each variant can drive its own glow color. Find the existing arc `<g>` block (the one with `data-gauge-arc`) and replace the inline `style` with a CSS variable so the keyframe picks the right color:

```tsx
{/* Active arc (gradient) — animated via [data-gauge-arc][data-active] */}
<g
  data-gauge-arc
  data-active={active ? 'true' : 'false'}
  style={
    {
      // Static fallback shadow when the animation is disabled (prefers-reduced-motion).
      filter: `drop-shadow(0 0 6px ${v.gradStart}) drop-shadow(0 0 12px rgba(56,189,248,0.4))`,
      // Picked up by the keyframe.
      ['--gauge-glow' as any]: v.gradStart,
    } as React.CSSProperties
  }
>
  <path
    d={arcPath}
    fill="none"
    stroke={`url(#${v.gradId})`}
    strokeWidth={TRACK_STROKE}
    strokeLinecap="round"
  />
</g>
```

Add `import type React from 'react';` to the top of `Gauge.tsx` if it isn't already imported (the file uses `React.CSSProperties` only here).

- [ ] **Step 2.3: Typecheck and visually verify**

Run: `pnpm -C web tsc --noEmit` — expected: clean exit.

`pnpm -C web dev`, run a test, observe:
- Active gauge's arc breathes (glow waxes/wanes every 2.4 s).
- Center hub pulses (radius oscillates) every 1.6 s.
- Inactive gauge: no animation; arc shows its static fallback glow.

- [ ] **Step 2.4: Verify reduced-motion**

In Chrome DevTools → Rendering → "Emulate CSS media feature prefers-reduced-motion" → "reduce". Reload, run a test, confirm both animations stop.

- [ ] **Step 2.5: Commit**

```bash
git add web/src/index.css web/src/components/Gauge.tsx
git commit -m "feat(web): breathing glow + pulse dot animations on active gauge"
```

---

## Task 3: Smooth needle tween via requestAnimationFrame

**Files:**
- Modify: `web/src/components/Gauge.tsx`

The needle currently snaps to `value` on each prop update. Replace the static `angle` with a tweened `displayedAngle` driven by `requestAnimationFrame`. Honor `prefers-reduced-motion`.

- [ ] **Step 3.1: Add the rAF tween hook to `web/src/components/Gauge.tsx`**

Add these imports near the top of the file (the file currently has no React imports):

```tsx
import { useEffect, useRef, useState } from 'react';
```

Above the `Gauge` function definition, add a custom hook:

```tsx
// useTweenedAngle smooths abrupt prop changes into an exponential approach
// toward the target angle. Time constant ~200ms (alpha = 1 - exp(-dt/tau))
// per frame. When prefers-reduced-motion is set, the hook returns the
// target unchanged. Refs hold the live target/displayed values so the rAF
// loop sees the latest target without re-running the effect on every input
// change.
function useTweenedAngle(target: number): number {
  const [displayed, setDisplayed] = useState(target);
  const targetRef = useRef(target);
  const displayedRef = useRef(target);
  const rafRef = useRef<number | null>(null);
  const lastT = useRef<number>(performance.now());
  const reduceMotionRef = useRef(false);

  // Track the user's reduced-motion preference. Polled on every effect run
  // via the ref so the rAF loop can early-exit if the preference flips
  // during a session.
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduceMotionRef.current = m.matches;
    const onChange = () => { reduceMotionRef.current = m.matches; };
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, []);

  // On every target change, keep the ref current. Start the rAF loop if it
  // isn't already running. The loop self-terminates when within 0.05° of
  // the target.
  useEffect(() => {
    targetRef.current = target;

    if (reduceMotionRef.current) {
      displayedRef.current = target;
      setDisplayed(target);
      return;
    }
    if (rafRef.current != null) return;

    const tau = 200; // ms
    lastT.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.max(0, now - lastT.current);
      lastT.current = now;
      const alpha = 1 - Math.exp(-dt / tau);
      const next = displayedRef.current + (targetRef.current - displayedRef.current) * alpha;
      if (Math.abs(targetRef.current - next) < 0.05) {
        displayedRef.current = targetRef.current;
        setDisplayed(targetRef.current);
        rafRef.current = null;
        return;
      }
      displayedRef.current = next;
      setDisplayed(next);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [target]);

  // Cancel any in-flight rAF on unmount.
  useEffect(() => {
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, []);

  return displayed;
}
```

- [ ] **Step 3.2: Use the hook in the Gauge component**

In the `Gauge` function, replace:

```tsx
const angle = angleFor(value, max);
const needle = pt(angle);
```

with:

```tsx
const targetAngle = angleFor(value, max);
const displayedAngle = useTweenedAngle(targetAngle);
const needle = pt(displayedAngle);
```

And change the `arcPath` block to use the displayed angle so the active arc tracks the needle:

```tsx
const arcPath = (() => {
  const tip = pt(displayedAngle);
  const largeArc = displayedAngle - START > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${R} ${R} 0 ${largeArc} 1 ${tip.x} ${tip.y}`;
})();
```

- [ ] **Step 3.3: Typecheck and visually verify**

Run: `pnpm -C web tsc --noEmit` — expected: clean exit.

`pnpm -C web dev`, run a test:
- Needle and active arc tip glide smoothly to each new sample value (no snap).
- When the test finishes, the needle holds at the final value (does not snap to 0).
- After enabling `prefers-reduced-motion: reduce`, the needle snaps without tween.

- [ ] **Step 3.4: Commit**

```bash
git add web/src/components/Gauge.tsx
git commit -m "feat(web): smooth needle tween (rAF, ~200ms time constant)"
```

---

## Task 4: Create DirectionChart component (basic, no glow yet)

**Files:**
- Create: `web/src/components/DirectionChart.tsx`

- [ ] **Step 4.1: Write `web/src/components/DirectionChart.tsx`**

```tsx
import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';
import type { LiveSample, Direction } from '../lib/speedtest';

type Props = {
  /** All samples; this component filters to its own direction. */
  samples: LiveSample[];
  /** Which direction to plot. */
  direction: Exclude<Direction, 'none'>;
  /** Whether this direction is currently being measured (drives the header dot). */
  active: boolean;
};

const VARIANT = {
  down: {
    label: 'Download',
    stroke: '#38bdf8',
    fillTop: 'rgba(56, 189, 248, 0.18)',
    fillBottom: 'rgba(56, 189, 248, 0)',
  },
  up: {
    label: 'Upload',
    stroke: '#a78bfa',
    fillTop: 'rgba(167, 139, 250, 0.18)',
    fillBottom: 'rgba(167, 139, 250, 0)',
  },
} as const;

export default function DirectionChart({ samples, direction, active }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const v = VARIANT[direction];

  // Initialize once.
  useEffect(() => {
    if (!containerRef.current) return;
    const opts: Options = {
      width: containerRef.current.clientWidth,
      height: 160,
      padding: [8, 12, 8, 8],
      scales: {
        x: { time: false },
        y: { auto: true },
      },
      axes: [
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
      ],
      series: [
        {}, // x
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
      ],
      legend: { show: false },
    };
    plotRef.current = new uPlot(opts, [[], []], containerRef.current);

    const onResize = () => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 160 });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [direction]);

  // Push new data on samples change. Only this direction's samples are emitted;
  // off-direction samples become null so uPlot leaves the appropriate gap.
  useEffect(() => {
    if (!plotRef.current) return;
    const xs: number[] = [];
    const ys: (number | null)[] = [];
    for (const s of samples) {
      xs.push(s.t / 1000);
      ys.push(s.direction === direction ? s.mbps : null);
    }
    plotRef.current.setData([xs, ys] as AlignedData);
  }, [samples, direction]);

  return (
    <div className="w-full">
      <div className="flex items-center gap-2 mb-1 px-1">
        <span
          className="text-[9px] uppercase tracking-[0.2em]"
          style={{ color: v.stroke }}
        >
          {v.label}
        </span>
        {active && (
          <span
            className="text-[10px] animate-pulse"
            style={{ color: v.stroke }}
            aria-hidden
          >
            ●
          </span>
        )}
      </div>
      <div ref={containerRef} className="w-full" />
    </div>
  );
}
```

- [ ] **Step 4.2: Typecheck**

Run: `pnpm -C web tsc --noEmit`
Expected: clean exit.

The new file isn't imported anywhere yet, so visual verification waits until Task 7.

- [ ] **Step 4.3: Commit**

```bash
git add web/src/components/DirectionChart.tsx
git commit -m "feat(web): DirectionChart — single-series neon chart per direction"
```

---

## Task 5: Add canvas-shadow neon glow to the chart line

**Files:**
- Modify: `web/src/components/DirectionChart.tsx`

uPlot draws to a 2D canvas. To glow only the line (not axes/grid/labels), set `ctx.shadowColor` and `ctx.shadowBlur` inside a `drawSeries` hook so the shadow is in scope just for that series stroke.

- [ ] **Step 5.1: Add `hooks` to the chart's `opts` in `web/src/components/DirectionChart.tsx`**

uPlot's draw order in each frame is: `drawClear` → axes → `drawSeries` (per series) → series stroke → `draw`. Setting `ctx.shadowColor` / `ctx.shadowBlur` inside `drawSeries` for series index 1 makes uPlot's series stroke inherit the shadow, while axes (already drawn) stay un-glowed. The `draw` hook clears the shadow afterward so it doesn't leak into other operations or persist into the next frame's axis pass.

Above the `const opts: Options = ...` line, add the shadow color:

```tsx
const shadowColor = direction === 'down'
  ? 'rgba(56, 189, 248, 0.7)'
  : 'rgba(167, 139, 250, 0.7)';
```

Then inside the `opts` object (below `legend: { show: false },`), add:

```tsx
hooks: {
  drawSeries: [
    (u, sIdx) => {
      if (sIdx !== 1) return;
      u.ctx.shadowColor = shadowColor;
      u.ctx.shadowBlur = 6;
    },
  ],
  draw: [
    (u) => {
      u.ctx.shadowColor = 'transparent';
      u.ctx.shadowBlur = 0;
    },
  ],
},
```

- [ ] **Step 5.2: Typecheck**

Run: `pnpm -C web tsc --noEmit`
Expected: clean exit. If uPlot's `Hooks` typing complains about `drawSeries` signature, cast to `any`:

```tsx
hooks: {
  drawSeries: [(u: any, sIdx: any) => { ... }],
  draw: [(u: any) => { ... }],
} as Options['hooks'],
```

- [ ] **Step 5.3: Commit**

```bash
git add web/src/components/DirectionChart.tsx
git commit -m "feat(web): neon glow on chart line via canvas shadow draw hook"
```

---

## Task 6: Track per-direction peaks and per-direction `gaugeMax` in `Home.tsx`

**Files:**
- Modify: `web/src/routes/Home.tsx`

- [ ] **Step 6.1: Replace the live-state derivation block in `web/src/routes/Home.tsx`**

Find the block starting at `// Derive per-direction live values from the sample stream.` (around line 101) and ending right before `// Auto-scale the gauge max so even 10G+ links don't peg it.`. Replace it with:

```tsx
// Derive per-direction live values, peaks, and active direction from
// the sample stream.
let currentDown = 0;
let currentUp = 0;
let peakDown = 0;
let peakUp = 0;
let activeDirection: 'down' | 'up' | null = null;
for (const s of samples) {
  if (s.direction === 'down') {
    currentDown = s.mbps;
    if (s.mbps > peakDown) peakDown = s.mbps;
    activeDirection = 'down';
  } else if (s.direction === 'up') {
    currentUp = s.mbps;
    if (s.mbps > peakUp) peakUp = s.mbps;
    activeDirection = 'up';
  }
}
// Final values (after test) come from FinalResults.
if (state.kind === 'done') {
  currentDown = state.final.download_mbps;
  currentUp = state.final.upload_mbps;
  // The final value is, by construction, the run's headline number for
  // that direction — promote it into the peak so the marker doesn't sit
  // below the displayed value due to coarse sample timing.
  peakDown = Math.max(peakDown, state.final.download_mbps);
  peakUp = Math.max(peakUp, state.final.upload_mbps);
  activeDirection = null;
}
// Auto-scale each gauge max independently so a 50 Mbps upload isn't
// dwarfed by a 10 Gbps download.
const gaugeMaxDown = niceMax(Math.max(currentDown, peakDown, 100));
const gaugeMaxUp = niceMax(Math.max(currentUp, peakUp, 100));
```

- [ ] **Step 6.2: Update both `<Gauge>` calls in the same file**

Replace the two `<Gauge>` instances from Task 1 Step 1.2 with:

```tsx
<Gauge
  value={currentDown}
  peak={peakDown}
  max={gaugeMaxDown}
  label="Download"
  active={activeDirection === 'down'}
  variant="down"
/>
<Gauge
  value={currentUp}
  peak={peakUp}
  max={gaugeMaxUp}
  label="Upload"
  active={activeDirection === 'up'}
  variant="up"
/>
```

- [ ] **Step 6.3: Remove the now-unused single `gaugeMax` and `seenMax` lines**

The old block computed `seenMax` and `gaugeMax`. After Step 6.1 they no longer exist; verify by typechecking.

Run: `pnpm -C web tsc --noEmit`
Expected: clean exit. If TS reports `gaugeMax` or `seenMax` as undefined elsewhere (it shouldn't — they were only used in the deleted block), delete those references.

- [ ] **Step 6.4: Visual verification**

`pnpm -C web dev`, run a test, observe:
- Each gauge's max scales independently (visible especially on async links: the upload gauge sits at a smaller `max` than the download gauge).
- A dashed amber peak marker appears on each gauge once that direction has at least one sample.
- After the test, both peak markers stay anchored at the final value.

- [ ] **Step 6.5: Commit**

```bash
git add web/src/routes/Home.tsx
git commit -m "feat(web): per-direction peak tracking and independent gauge max"
```

---

## Task 7: Render two `DirectionChart` instances and swap to the neon panel background

**Files:**
- Modify: `web/src/routes/Home.tsx`

- [ ] **Step 7.1: Add the import for `DirectionChart` and remove the `LiveChart` import**

In `web/src/routes/Home.tsx`, replace:

```tsx
import LiveChart from '../components/LiveChart';
```

with:

```tsx
import DirectionChart from '../components/DirectionChart';
```

- [ ] **Step 7.2: Replace the panel JSX**

Find the panel block (around lines 145-165) and replace the whole `<div className="rounded-xl bg-slate-900/60 ...">` block with:

```tsx
<div
  className="rounded-xl border border-slate-800 p-6 flex flex-col items-center gap-6"
  style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
>
  <div className="grid grid-cols-2 gap-8 w-full">
    <Gauge
      value={currentDown}
      peak={peakDown}
      max={gaugeMaxDown}
      label="Download"
      active={activeDirection === 'down'}
      variant="download"
    />
    <Gauge
      value={currentUp}
      peak={peakUp}
      max={gaugeMaxUp}
      label="Upload"
      active={activeDirection === 'up'}
      variant="upload"
    />
  </div>
  <div className="w-full space-y-3">
    <DirectionChart
      samples={samples}
      direction="down"
      active={activeDirection === 'down'}
    />
    <DirectionChart
      samples={samples}
      direction="up"
      active={activeDirection === 'up'}
    />
  </div>
</div>
```

- [ ] **Step 7.3: Typecheck**

Run: `pnpm -C web tsc --noEmit`
Expected: clean exit.

- [ ] **Step 7.4: Visual verification**

`pnpm -C web dev`, run a test, observe:
- Panel uses the radial-gradient dark background.
- Two charts stacked, each full-width, each with its own y-axis range and accent color.
- Header above each chart shows direction label + pulsing dot when active.
- During download phase: download chart fills with cyan, upload chart sits empty.
- During upload phase: upload chart fills with violet, download chart holds its history.

- [ ] **Step 7.5: Commit**

```bash
git add web/src/routes/Home.tsx
git commit -m "feat(web): two stacked DirectionCharts and neon panel background"
```

---

## Task 8: Delete `LiveChart.tsx`

**Files:**
- Delete: `web/src/components/LiveChart.tsx`

- [ ] **Step 8.1: Confirm nothing imports `LiveChart`**

Run: `grep -RIn "LiveChart" web/src/ tests/`
Expected: no matches (the component only existed inside `web/src/components/` and was used solely by `Home.tsx`, which Task 7 already migrated). If the grep shows any remaining reference, replace it with `DirectionChart` or remove it.

- [ ] **Step 8.2: Delete the file**

```bash
git rm web/src/components/LiveChart.tsx
```

- [ ] **Step 8.3: Typecheck and build**

Run: `pnpm -C web tsc --noEmit && pnpm -C web build`
Expected: typecheck clean, vite build emits a fresh `web/dist/`.

- [ ] **Step 8.4: Commit**

```bash
git add -A web/src/components/
git commit -m "chore(web): drop LiveChart, replaced by DirectionChart"
```

---

## Task 9: End-to-end smoke test still passes

**Files:**
- (Tests only — no source changes expected.)

- [ ] **Step 9.1: Build the production bundle and start the Go server**

```bash
pnpm -C web build
go run ./cmd/speedtest &
SERVER_PID=$!
sleep 1
```

- [ ] **Step 9.2: Run the Playwright smoke test against the dev server**

```bash
pnpm -C tests/e2e exec playwright install --with-deps chromium  # one-time
SPEEDTEST_URL=http://localhost:8080 pnpm -C tests/e2e test
```

Expected: the existing `runs a speed test and records history` test passes. The selectors target the page heading, the **Start test** / **Run again** button, the share-link text, and the `[data-testid="history-table"]` rows — none of which this change touches.

- [ ] **Step 9.3: Stop the server**

```bash
kill $SERVER_PID
```

- [ ] **Step 9.4: Commit (only if any test files needed adjustment)**

If Step 9.2 passed without changes, skip. If a selector needed updating, stage and commit it now.

---

## Task 10: Final manual sanity pass

**Files:** (none — verification only)

- [ ] **Step 10.1: Run a full speed test and confirm the visual checklist**

`pnpm -C web dev`, click **Start test**, observe:

1. **Probe phase** — gauges and charts render but stay near zero; no obvious flicker.
2. **Download phase** —
   - Download gauge: needle glides smoothly, gradient arc breathes, center dot pulses.
   - Download chart: cyan line drawn with neon glow (visible halo around the stroke); axes/grid not glowing.
   - Upload gauge: dimmed to ~55% opacity; no animations.
   - Upload chart: empty plot with axes only.
3. **Upload phase** —
   - Download gauge holds at its final value, dimmed; peak marker visible at final value.
   - Upload gauge becomes active; matching breathing/pulse in violet.
   - Upload chart fills with violet line + glow.
4. **Done** —
   - Both gauges dimmed, peak markers at headline values, `PEAK <value>` text below the readout.
   - Share link visible.
   - History table updates with the new row.
5. **Reduced motion** — toggle `prefers-reduced-motion: reduce` in DevTools and re-run; no breathing, no pulse, no needle tween. The static fallback glow on the active arc is still visible.

- [ ] **Step 10.2: No commits needed for this task.**

If any of the checklist items fail, file the issue against the relevant earlier task and revisit.

---

## Notes for the implementing agent

- The plan never adds new dependencies; everything uses the existing React + uPlot + Tailwind stack.
- The Go server, the speedtest engine, the API, the database, the Result page, the StatCards, and the History panel are deliberately not touched — every change is in `web/src/components/Gauge.tsx`, `web/src/components/DirectionChart.tsx`, `web/src/routes/Home.tsx`, and `web/src/index.css`, plus the deletion of `web/src/components/LiveChart.tsx`.
- If a step's typecheck fails, fix and re-run before moving to the next step. Do not bundle multiple steps into one commit.
