import { useEffect, useState } from 'react';
import { listResults, type Result } from '../../api';
import KpiStrip from './KpiStrip';
import ActivityHeatmap from './ActivityHeatmap';
import SpeedTimeSeries from './SpeedTimeSeries';
import TopIpsBar from './TopIpsBar';
import HourOfDayBar from './HourOfDayBar';
import AdminTable from './AdminTable';

type Props = {
  onLogout: () => void;
};

export default function AdminDashboard({ onLogout }: Props) {
  const [rows, setRows] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    listResults(200)
      .then((rs) => !cancelled && setRows(rs))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-semibold">Admin</h1>
        <button
          onClick={onLogout}
          className="rounded bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm"
        >
          Log out
        </button>
      </header>

      {error && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Failed to load results: {error}
        </div>
      )}

      {rows === null && !error && <div className="text-sm text-slate-400">Loading…</div>}

      {rows && (
        <>
          <KpiStrip rows={rows} />
          <ActivityHeatmap rows={rows} onDayClick={(d) => setFilter(`date:${d}`)} />
          <SpeedTimeSeries rows={rows} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TopIpsBar rows={rows} onIpClick={setFilter} />
            <HourOfDayBar rows={rows} />
          </div>
          <AdminTable
            rows={rows}
            filter={filter}
            setFilter={setFilter}
            onDelete={(id) => setRows((rs) => (rs ? rs.filter((x) => x.public_id !== id) : rs))}
          />
        </>
      )}
    </div>
  );
}
