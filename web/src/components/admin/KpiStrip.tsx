import type { Result } from '../../api';
import { totalTests, testsThisWeek, medianDownUp, uniqueIpsThisWeek } from '../../lib/adminAggregate';

type Props = {
  rows: Result[];
};

export default function KpiStrip({ rows }: Props) {
  const total = totalTests(rows);
  const week = testsThisWeek(rows);
  const med = medianDownUp(rows);
  const ips = uniqueIpsThisWeek(rows);

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Card label="Tests" value={String(total)} sub="loaded" />
      <Card
        label="This week"
        value={String(week.count)}
        sub={
          <span
            className={
              week.deltaVsPrev > 0
                ? 'text-emerald-400'
                : week.deltaVsPrev < 0
                  ? 'text-rose-400'
                  : 'text-slate-400'
            }
          >
            {week.deltaVsPrev > 0 ? '↑' : week.deltaVsPrev < 0 ? '↓' : '·'} {Math.abs(week.deltaVsPrev)} vs prev
          </span>
        }
      />
      <Card
        label="Median Down / Up"
        value={`${med.down.toFixed(0)} / ${med.up.toFixed(0)} Mbps`}
      />
      <Card label="Unique IPs (7d)" value={String(ips)} />
    </div>
  );
}

function Card({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[10px] font-semibold uppercase"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        {label}
      </div>
      <div
        className="mt-1 text-2xl tabular-nums"
        style={{ color: '#38bdf8', textShadow: '0 0 8px rgba(56,189,248,0.25)' }}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-slate-400">{sub}</div>}
    </div>
  );
}
