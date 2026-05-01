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
      <Card label="Latency" value={fmt(stats.latencyMs, 1)} unit="ms" />
      <Card
        label="Jitter / Loaded"
        value={`${fmt(stats.jitterMs, 1)} / ${stats.loadedLatencyMs == null ? '—' : fmt(stats.loadedLatencyMs, 1)}`}
        unit="ms"
      />
    </div>
  );
}
