import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listResults, deleteResult, type Result } from '../api';
import { getMyTests, removeMyTest } from '../lib/myTests';

type Filter = 'mine' | 'all';

export default function History({ refreshKey }: { refreshKey: number }) {
  const [filter, setFilter] = useState<Filter>('mine');
  const [rows, setRows] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    listResults(50)
      .then((rs) => {
        if (cancelled) return;
        setRows(rs);
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  async function onDelete(publicId: string) {
    if (!confirm('Delete this test result?')) return;
    try {
      await deleteResult(publicId);
      removeMyTest(publicId);
      setRows((r) => r.filter((x) => x.public_id !== publicId));
    } catch (e) {
      alert('Delete failed: ' + e);
    }
  }

  const myIds = new Set(getMyTests());
  const visible = filter === 'mine' ? rows.filter((r) => myIds.has(r.public_id)) : rows;

  return (
    <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold">History</h2>
        <div className="flex gap-1 text-sm">
          <button
            onClick={() => setFilter('mine')}
            className={`px-3 py-1 rounded ${filter === 'mine' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            Mine
          </button>
          <button
            onClick={() => setFilter('all')}
            className={`px-3 py-1 rounded ${filter === 'all' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
          >
            All on this server
          </button>
        </div>
      </div>

      {error && <div className="text-rose-400 text-sm">Failed to load history: {error}</div>}

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {filter === 'mine' ? 'No tests run from this browser yet.' : 'No tests recorded yet.'}
        </div>
      ) : (
        <table data-testid="history-table" className="w-full text-sm">
          <thead className="text-slate-400 text-xs uppercase">
            <tr>
              <th className="text-left py-1">When</th>
              <th className="text-right py-1">Down</th>
              <th className="text-right py-1">Up</th>
              <th className="text-right py-1">Latency</th>
              <th className="text-right py-1">Jitter</th>
              <th className="text-right py-1"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.public_id} className="border-t border-slate-800">
                <td className="py-2">
                  <Link to={`/r/${r.public_id}`} className="text-sky-400 hover:underline">
                    {new Date(r.started_at).toLocaleString()}
                  </Link>
                </td>
                <td className="text-right tabular-nums">{r.download_mbps.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.upload_mbps.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.latency_ms.toFixed(1)}</td>
                <td className="text-right tabular-nums">{r.jitter_ms.toFixed(1)}</td>
                <td className="text-right">
                  <button
                    onClick={() => onDelete(r.public_id)}
                    className="text-slate-500 hover:text-rose-400"
                    title="Delete"
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
