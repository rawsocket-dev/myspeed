import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import SpeedSummary from '../components/SpeedSummary';
import StatCards from '../components/StatCards';
import { getResult, type Result as ResultType } from '../api';

export default function Result() {
  const { publicId } = useParams<{ publicId: string }>();
  const [data, setData] = useState<ResultType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!publicId) return;
    getResult(publicId)
      .then(setData)
      .catch((e) => setError(String(e)));
  }, [publicId]);

  if (error) {
    return (
      <div className="max-w-4xl mx-auto p-6">
        <Link to="/" className="text-sky-400">← Back</Link>
        <div className="mt-4 rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          {error}
        </div>
      </div>
    );
  }
  if (!data) {
    return <div className="max-w-4xl mx-auto p-6 text-slate-400">Loading…</div>;
  }

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <Link to="/" className="text-sky-400">← Back</Link>
      <header>
        <h1 className="text-2xl font-semibold">Test result</h1>
        <p className="text-sm text-slate-400">
          {new Date(data.started_at).toLocaleString()} • duration {(data.duration_ms / 1000).toFixed(1)}s
        </p>
        {data.isp && (
          <p className="text-sm text-slate-400">ISP: {data.isp}</p>
        )}
      </header>
      <SpeedSummary download={data.download_mbps} upload={data.upload_mbps} />
      <StatCards
        stats={{
          downloadMbps: data.download_mbps,
          uploadMbps: data.upload_mbps,
          latencyMs: data.latency_ms,
          jitterMs: data.jitter_ms,
          loadedLatencyMs: data.loaded_latency_ms,
        }}
      />
      <div className="text-xs text-slate-500 font-mono">{data.public_id}</div>
    </div>
  );
}
