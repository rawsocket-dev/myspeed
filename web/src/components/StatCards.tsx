type Stats = {
  downloadMbps: number;
  uploadMbps: number;
  latencyMs: number;
  jitterMs: number;
  loadedLatencyMs: number | null;
};

function fmt(n: number, digits = 2): string {
  if (!isFinite(n)) return '—';
  return n.toFixed(digits);
}

// Latency on a fast LAN can be sub-millisecond. Show enough digits that
// 0.42 ms doesn't render as "0.0".
function fmtLat(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

function Card({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <div className="text-3xl font-semibold tabular-nums">{value}</div>
        <div className="text-sm text-slate-400">{unit}</div>
      </div>
    </div>
  );
}

export default function StatCards({ stats }: { stats: Stats }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Card label="Download" value={fmt(stats.downloadMbps)} unit="Mbps" />
      <Card label="Upload" value={fmt(stats.uploadMbps)} unit="Mbps" />
      <Card label="Latency" value={fmtLat(stats.latencyMs)} unit="ms" />
      <Card
        label="Jitter / Loaded"
        value={`${fmtLat(stats.jitterMs)} / ${stats.loadedLatencyMs == null ? '—' : fmtLat(stats.loadedLatencyMs)}`}
        unit="ms"
      />
    </div>
  );
}
