// Layered neon instrument gauge: track, tick ring, scale labels, peak marker,
// gradient active arc, needle, center hub, and text labels. Pure SVG. Motion
// (breathing glow, pulse dot, smooth needle tween, prefers-reduced-motion)
// is added in later tasks.
import type React from 'react';
import { useEffect, useRef, useState } from 'react';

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
    gradStart: '#38bdf8',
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
      if (reduceMotionRef.current) {
        displayedRef.current = targetRef.current;
        setDisplayed(targetRef.current);
        rafRef.current = null;
        return;
      }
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

export default function Gauge({ value, peak, max, label, active, variant }: Props) {
  const v = VARIANT_STYLES[variant];
  const start = pt(START);
  const end = pt(END);
  const targetAngle = angleFor(value, max);
  const displayedAngle = useTweenedAngle(targetAngle);
  const needle = pt(displayedAngle);
  const peakAngle = peak > 0 ? angleFor(peak, max) : null;

  const trackPath = `M ${start.x} ${start.y} A ${R} ${R} 0 1 1 ${end.x} ${end.y}`;
  const arcPath = (() => {
    const tip = pt(displayedAngle);
    const largeArc = displayedAngle - START > 180 ? 1 : 0;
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

        {/* Active arc (gradient) — animated via [data-gauge-arc][data-active].
            The custom properties --gauge-glow / --gauge-glow-soft drive the
            keyframe so its halo color tracks the variant; the inline filter
            is the static fallback for prefers-reduced-motion or inactive. */}
        <g
          data-gauge-arc
          data-active={active ? 'true' : 'false'}
          style={{
            // Static fallback shadow when the animation is disabled
            // (prefers-reduced-motion or inactive gauge).
            filter: `drop-shadow(0 0 6px ${v.gradStart}) drop-shadow(0 0 12px ${v.gradStart}66)`,
            // Picked up by the keyframe to color the breathing glow per variant.
            '--gauge-glow': v.gradStart,
            '--gauge-glow-soft': `${v.gradStart}66`,
          } as React.CSSProperties}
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
