// Static SVG gauge: 270° arc, current value as a needle. No animation library.

type Props = {
  /** Current Mbps */
  value: number;
  /** Visual upper bound; the needle clamps here */
  max?: number;
  /** Label rendered above the dial (e.g. "Download" / "Upload") */
  label: string;
  /** Stroke color for the active arc + needle */
  color?: string;
  /** Whether this gauge is the active/animating one. Inactive gauges dim. */
  active?: boolean;
};

export default function Gauge({
  value,
  max = 1000,
  label,
  color = '#38bdf8',
  active = false,
}: Props) {
  const clamped = Math.max(0, Math.min(value, max));
  const pct = clamped / max;
  // 270 degree arc, starting at -135deg (bottom-left) ending at +135deg.
  const startAngle = -135;
  const endAngle = 135;
  const angle = startAngle + pct * (endAngle - startAngle);

  // SVG geometry.
  const cx = 100;
  const cy = 100;
  const r = 80;

  // Convert angle (deg) to (x,y) on the arc.
  function pt(deg: number) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }
  const start = pt(startAngle);
  const end = pt(endAngle);
  const needle = pt(angle);

  const opacity = active || value > 0 ? 1 : 0.45;

  return (
    <div className="flex flex-col items-center" style={{ opacity }}>
      <div className={`text-xs uppercase tracking-wide ${active ? 'text-slate-100' : 'text-slate-400'}`}>
        {label} {active && <span className="text-sky-400 animate-pulse">●</span>}
      </div>
      <svg viewBox="0 0 200 200" className="w-44 h-44 md:w-52 md:h-52">
        {/* Track */}
        <path
          d={`M ${start.x} ${start.y} A ${r} ${r} 0 1 1 ${end.x} ${end.y}`}
          fill="none"
          stroke="#1e293b"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Active arc */}
        <path
          d={`M ${start.x} ${start.y} A ${r} ${r} 0 ${pct > 0.5 ? 1 : 0} 1 ${needle.x} ${needle.y}`}
          fill="none"
          stroke={color}
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Needle */}
        <line x1={cx} y1={cy} x2={needle.x} y2={needle.y} stroke="#f8fafc" strokeWidth="2" />
        <circle cx={cx} cy={cy} r="4" fill="#f8fafc" />
      </svg>
      <div className="text-4xl font-semibold tabular-nums">{formatMbps(value)}</div>
      <div className="text-sm text-slate-400">Mbps · max {formatMbps(max)}</div>
    </div>
  );
}

// formatMbps prints with sensible precision regardless of magnitude.
function formatMbps(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(0);
  if (n >= 100) return n.toFixed(1);
  return n.toFixed(2);
}
