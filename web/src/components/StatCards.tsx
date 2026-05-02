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
