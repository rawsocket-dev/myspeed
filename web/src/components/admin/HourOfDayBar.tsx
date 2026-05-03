import { useState } from 'react';
import type { Result } from '../../api';
import { hourlyCounts } from '../../lib/adminAggregate';

const BAR_W = 14;
const GAP = 4;
const HEIGHT = 110;

type Props = {
  rows: Result[];
};

export default function HourOfDayBar({ rows }: Props) {
  const counts = hourlyCounts(rows);
  const max = Math.max(1, ...counts);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const width = 24 * (BAR_W + GAP) + 20;

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Hour of day
      </div>
      <div className="relative">
        <svg width={width} height={HEIGHT + 18}>
          {counts.map((c, h) => {
            const barH = (c / max) * HEIGHT;
            const x = 10 + h * (BAR_W + GAP);
            const y = HEIGHT - barH;
            return (
              <rect
                key={h}
                x={x}
                y={y}
                width={BAR_W}
                height={barH}
                rx={2}
                fill="#fbbf24"
                fillOpacity={0.85}
                onMouseEnter={(e) =>
                  setHover({
                    x: e.clientX,
                    y: e.clientY,
                    text: `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00 · ${c} test${c === 1 ? '' : 's'}`,
                  })
                }
                onMouseLeave={() => setHover(null)}
              />
            );
          })}
          {[0, 6, 12, 18, 23].map((h) => (
            <text
              key={h}
              x={10 + h * (BAR_W + GAP) + BAR_W / 2}
              y={HEIGHT + 12}
              fontSize={9}
              fill="#475569"
              textAnchor="middle"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {String(h).padStart(2, '0')}
            </text>
          ))}
        </svg>
        {hover && (
          <div
            className="fixed pointer-events-none rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
            style={{
              left: hover.x + 10,
              top: hover.y + 10,
              fontFamily: 'ui-monospace, Menlo, monospace',
            }}
          >
            {hover.text}
          </div>
        )}
      </div>
    </div>
  );
}
