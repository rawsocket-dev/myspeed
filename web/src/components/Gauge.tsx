// Static SVG gauge: 270° arc, current value as a needle. No animation library.

type Props = {
  /** Current Mbps */
  value: number;
  /** Visual upper bound; the needle clamps here */
  max?: number;
  /** Phase label shown under the number */
  label?: string;
};

export default function Gauge({ value, max = 1000, label = 'Mbps' }: Props) {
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

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 200 200" className="w-56 h-56">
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
          stroke="#38bdf8"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {/* Needle */}
        <line x1={cx} y1={cy} x2={needle.x} y2={needle.y} stroke="#f8fafc" strokeWidth="2" />
        <circle cx={cx} cy={cy} r="4" fill="#f8fafc" />
      </svg>
      <div className="text-4xl font-semibold tabular-nums">{value.toFixed(1)}</div>
      <div className="text-sm text-slate-400">{label}</div>
    </div>
  );
}
