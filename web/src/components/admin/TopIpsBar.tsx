import type { Result } from '../../api';
import { topIps } from '../../lib/adminAggregate';

type Props = {
  rows: Result[];
  onIpClick: (ip: string) => void;
};

const ROW_H = 22;
const ROWS = 10;

export default function TopIpsBar({ rows, onIpClick }: Props) {
  const top = topIps(rows, ROWS);
  const max = Math.max(1, ...top.map((t) => t.count));

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Top IPs
      </div>
      {top.length === 0 ? (
        <div className="text-sm text-slate-400">No IPs to display.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {top.map((t) => {
            const opacity = 0.3 + 0.7 * (t.count / max);
            const widthPct = (t.count / max) * 100;
            return (
              <button
                key={t.ip}
                onClick={() => onIpClick(t.ip)}
                title={`${t.ip} — ${t.count} tests`}
                style={{
                  position: 'relative',
                  height: ROW_H,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  textAlign: 'left',
                  padding: 0,
                }}
                className="hover:bg-[rgba(56,189,248,0.06)] rounded"
              >
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: `${widthPct}%`,
                    background: `rgba(56, 189, 248, ${opacity})`,
                    borderRadius: '3px',
                  }}
                />
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    height: '100%',
                    padding: '0 8px',
                    fontFamily: 'ui-monospace, Menlo, monospace',
                    fontSize: '11px',
                    color: '#e2e8f0',
                  }}
                >
                  <span style={{ display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0 }}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t.ip}
                    </span>
                    {t.isp && (
                      <span
                        className="hidden sm:inline-block"
                        style={{
                          fontSize: '9px',
                          color: '#94a3b8',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          background: 'rgba(15, 23, 42, 0.7)',
                          border: '1px solid rgba(56, 189, 248, 0.18)',
                          whiteSpace: 'nowrap',
                          maxWidth: '180px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {t.isp}
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums" style={{ color: '#38bdf8' }}>
                    {t.count}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
