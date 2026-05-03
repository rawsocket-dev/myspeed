import type React from 'react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { deleteResult, type Result } from '../../api';

type Props = {
  rows: Result[];
  filter: string;
  setFilter: (s: string) => void;
  onDelete: (publicId: string) => void;
};

export default function AdminTable({ rows, filter, setFilter, onDelete }: Props) {
  const visible = useMemo(() => applyFilter(rows, filter), [rows, filter]);

  async function handleDelete(publicId: string) {
    if (!confirm('Delete this test result?')) return;
    try {
      await deleteResult(publicId);
      onDelete(publicId);
    } catch (e) {
      alert('Delete failed: ' + e);
    }
  }

  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="flex items-center gap-2 mb-3">
        <span
          className="text-[11px] font-semibold uppercase"
          style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
        >
          Tests
        </span>
        <input
          type="text"
          placeholder="filter by IP, or date:YYYY-MM-DD"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="ml-auto rounded bg-slate-900 border border-slate-700 px-2 py-1 font-mono text-xs focus:border-sky-500 focus:outline-none w-72"
        />
        {filter && (
          <button
            onClick={() => setFilter('')}
            className="px-2 text-slate-400 hover:text-slate-200"
            title="Clear filter"
          >
            ✕
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {rows.length === 0 ? 'No tests recorded yet.' : 'No tests match the filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table
            className="w-full"
            style={{
              fontFamily: 'ui-monospace, Menlo, monospace',
              fontSize: '11px',
              borderCollapse: 'collapse',
            }}
          >
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(56, 189, 248, 0.12)' }}>
                <th style={headTh} className="text-left">When</th>
                <th style={headTh} className="text-right">Down</th>
                <th style={headTh} className="text-right">Up</th>
                <th style={headTh} className="text-right">Lat</th>
                <th style={headTh} className="text-right">Jit</th>
                <th style={headTh} className="text-left">IP</th>
                <th style={headTh} className="text-left">ISP</th>
                <th style={headTh} className="text-left">UA</th>
                <th style={headTh}></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr
                  key={r.public_id}
                  className="hover:bg-[rgba(56,189,248,0.05)]"
                  style={{ borderBottom: '1px solid #0f172a' }}
                >
                  <td className="py-[7px] px-2">
                    <Link
                      to={`/r/${r.public_id}`}
                      className="hover:underline"
                      style={{ color: '#38bdf8' }}
                    >
                      {formatTimestamp(r.started_at)}
                    </Link>
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#38bdf8' }}
                  >
                    {r.download_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#a78bfa' }}
                  >
                    {r.upload_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#fbbf24' }}
                  >
                    {r.latency_ms.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#34d399' }}
                  >
                    {r.jitter_ms.toFixed(1)}
                  </td>
                  <td className="py-[7px] px-2" style={{ color: '#e2e8f0' }}>
                    {r.client_ip ?? '—'}
                  </td>
                  <td className="py-[7px] px-2" style={{ color: '#94a3b8' }}>
                    {r.isp ?? '—'}
                  </td>
                  <td
                    className="py-[7px] px-2"
                    style={{ color: '#64748b', maxWidth: 280 }}
                    title={r.user_agent}
                  >
                    {truncate(r.user_agent, 40)}
                  </td>
                  <td className="text-right py-[7px]">
                    <button
                      onClick={() => handleDelete(r.public_id)}
                      title="Delete"
                      className="px-2 hover:text-rose-500"
                      style={{ color: '#475569', minWidth: '28px' }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 text-[10px] text-slate-500">
        Visualizations and table computed from the most recent {rows.length} tests.
      </div>
    </div>
  );
}

function applyFilter(rows: Result[], filter: string): Result[] {
  const f = filter.trim();
  if (!f) return rows;
  if (f.startsWith('date:')) {
    const day = f.slice(5);
    return rows.filter((r) => ymd(new Date(r.started_at)) === day);
  }
  const needle = f.toLowerCase();
  return rows.filter((r) => (r.client_ip ?? '').toLowerCase().includes(needle));
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

const headTh: React.CSSProperties = {
  padding: '6px 8px',
  color: '#64748b',
  fontSize: '9px',
  fontWeight: 600,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
};
