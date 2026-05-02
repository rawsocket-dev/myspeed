import type React from 'react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listResults, deleteResult, type Result } from '../api';
import { getMyTests, removeMyTest } from '../lib/myTests';

type Filter = 'mine' | 'all';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Compact, locale-agnostic timestamp.
//   Today:           "14:32"
//   Within 7 days:   "Sat 14:32"
//   This year:       "May 2 14:32"
//   Older:           "May 2 2025 14:32"
function formatWhen(d: Date, now: Date): string {
  const hh = d.getHours().toString().padStart(2, '0');
  const mm = d.getMinutes().toString().padStart(2, '0');
  const time = `${hh}:${mm}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return time;
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays >= 0 && diffDays < 7) return `${WEEKDAYS[d.getDay()]} ${time}`;
  if (d.getFullYear() === now.getFullYear()) return `${MONTHS[d.getMonth()]} ${d.getDate()} ${time}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${d.getFullYear()} ${time}`;
}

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
  const now = new Date();

  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="flex items-center justify-between mb-3">
        <span
          className="text-[11px] font-semibold uppercase"
          style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
        >
          History
        </span>
        <span
          className="inline-flex p-[2px] text-[11px]"
          style={{
            background: 'rgba(15, 23, 42, 0.7)',
            border: '1px solid rgba(56, 189, 248, 0.18)',
            borderRadius: '6px',
            fontFamily: 'ui-monospace, Menlo, monospace',
          }}
        >
          <FilterButton label="Mine" active={filter === 'mine'} onClick={() => setFilter('mine')} />
          <FilterButton label="All" active={filter === 'all'} onClick={() => setFilter('all')} />
        </span>
      </div>

      {error && <div className="text-rose-400 text-sm mb-2">Failed to load history: {error}</div>}

      {visible.length === 0 ? (
        <div className="text-sm text-slate-400 py-4">
          {filter === 'mine' ? 'No tests run from this browser yet.' : 'No tests recorded yet.'}
        </div>
      ) : (
        <table
          data-testid="history-table"
          className="w-full"
          style={{
            fontFamily: 'ui-monospace, Menlo, monospace',
            fontSize: '11px',
            borderCollapse: 'collapse',
          }}
        >
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(56, 189, 248, 0.12)' }}>
              <th className="text-left" style={headTh}>When</th>
              <th className="text-right" style={headTh}>Down</th>
              <th className="text-right" style={headTh}>Up</th>
              <th className="text-right hidden sm:table-cell" style={headTh}>Lat</th>
              <th className="text-right hidden sm:table-cell" style={headTh}>Jit</th>
              <th style={headTh}></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const mine = myIds.has(r.public_id);
              return (
                <tr
                  key={r.public_id}
                  className="hover:bg-[rgba(56,189,248,0.05)]"
                  style={{ borderBottom: '1px solid #0f172a' }}
                >
                  <td className="py-[7px] px-2">
                    {mine ? (
                      <span
                        className="inline-block w-[5px] h-[5px] rounded-full mr-2 align-middle"
                        style={{ background: '#38bdf8', boxShadow: '0 0 4px #38bdf8' }}
                        aria-label="your test"
                      />
                    ) : (
                      <span className="inline-block w-[13px] mr-0 align-middle" />
                    )}
                    <Link
                      to={`/r/${r.public_id}`}
                      className="hover:underline"
                      style={{ color: '#38bdf8' }}
                    >
                      {formatWhen(new Date(r.started_at), now)}
                    </Link>
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#38bdf8', textShadow: '0 0 6px rgba(56,189,248,0.25)' }}
                  >
                    {r.download_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2"
                    style={{ color: '#a78bfa', textShadow: '0 0 6px rgba(167,139,250,0.25)' }}
                  >
                    {r.upload_mbps.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2 hidden sm:table-cell"
                    style={{ color: '#fbbf24' }}
                  >
                    {r.latency_ms.toFixed(1)}
                  </td>
                  <td
                    className="text-right tabular-nums py-[7px] px-2 hidden sm:table-cell"
                    style={{ color: '#34d399' }}
                  >
                    {r.jitter_ms.toFixed(1)}
                  </td>
                  <td className="text-right py-[7px]">
                    <button
                      onClick={() => onDelete(r.public_id)}
                      title="Delete"
                      className="px-2 hover:text-rose-500"
                      style={{ color: '#475569', minWidth: '28px' }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

const headTh: React.CSSProperties = {
  padding: '6px 8px',
  color: '#64748b',
  fontSize: '9px',
  fontWeight: 600,
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
};

function FilterButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '3px 10px',
        border: 'none',
        background: active ? 'rgba(56, 189, 248, 0.18)' : 'transparent',
        color: active ? '#38bdf8' : '#64748b',
        borderRadius: '4px',
        boxShadow: active ? '0 0 6px rgba(56, 189, 248, 0.35)' : 'none',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}
