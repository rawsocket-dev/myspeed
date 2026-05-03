import { useState } from 'react';
import type { Result } from '../../api';
import { dailyCounts } from '../../lib/adminAggregate';

const WEEKS = 12;
const DAYS = WEEKS * 7;
const CELL = 14;
const GAP = 3;

type Props = {
  rows: Result[];
  onDayClick: (yyyymmdd: string) => void;
};

export default function ActivityHeatmap({ rows, onDayClick }: Props) {
  const cells = dailyCounts(rows, DAYS);
  const max = Math.max(1, ...cells.map((c) => c.count));
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  // Layout: WEEKS columns × 7 rows. The heatmap reads left-to-right, oldest
  // first. cells is also oldest-first, so a flat index i maps to:
  //   col = Math.floor(i / 7), row = i % 7
  const width = WEEKS * (CELL + GAP) + 30; // + left labels
  const height = 7 * (CELL + GAP) + 18; // + top month labels

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Activity (last {WEEKS} weeks)
      </div>
      <div className="relative">
        <svg width={width} height={height}>
          {/* Day labels (Mon, Wed, Fri) */}
          {[1, 3, 5].map((d) => (
            <text
              key={d}
              x={0}
              y={18 + d * (CELL + GAP) + CELL - 3}
              fontSize={9}
              fill="#475569"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]}
            </text>
          ))}
          {/* Month labels along the top */}
          {monthLabels(cells).map((m) => (
            <text
              key={m.col}
              x={30 + m.col * (CELL + GAP)}
              y={10}
              fontSize={9}
              fill="#475569"
              fontFamily="ui-monospace, Menlo, monospace"
            >
              {m.label}
            </text>
          ))}
          {cells.map((cell, i) => {
            const col = Math.floor(i / 7);
            const row = i % 7;
            const x = 30 + col * (CELL + GAP);
            const y = 18 + row * (CELL + GAP);
            const fill = colorFor(cell.count, max);
            return (
              <rect
                key={cell.date}
                x={x}
                y={y}
                width={CELL}
                height={CELL}
                rx={2}
                ry={2}
                fill={fill}
                stroke="rgba(56, 189, 248, 0.08)"
                style={{ cursor: 'pointer' }}
                onMouseEnter={(e) =>
                  setHover({
                    x: e.clientX,
                    y: e.clientY,
                    text: `${cell.date} · ${cell.count} test${cell.count === 1 ? '' : 's'}`,
                  })
                }
                onMouseLeave={() => setHover(null)}
                onClick={() => onDayClick(cell.date)}
              />
            );
          })}
        </svg>
        {hover && (
          <div
            className="fixed pointer-events-none rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
            style={{ left: hover.x + 10, top: hover.y + 10, fontFamily: 'ui-monospace, Menlo, monospace' }}
          >
            {hover.text}
          </div>
        )}
      </div>
    </div>
  );
}

function colorFor(count: number, _max: number): string {
  // Bucketed (not linear) — matches the GitHub feel and reads better at a
  // glance than a smooth gradient over noisy counts.
  if (count === 0) return '#1e293b'; // slate-800
  if (count === 1) return '#0e3a5b'; // dim cyan
  if (count <= 4) return '#0e7490'; // cyan-700
  if (count <= 9) return '#06b6d4'; // cyan-500
  return '#67e8f9'; // cyan-300
}

function monthLabels(cells: Array<{ date: string; count: number }>): Array<{ col: number; label: string }> {
  const labels: Array<{ col: number; label: string }> = [];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let lastMonth = -1;
  for (let i = 0; i < cells.length; i++) {
    if (i % 7 !== 0) continue; // top of column
    const m = parseInt(cells[i].date.slice(5, 7), 10) - 1;
    if (m !== lastMonth) {
      labels.push({ col: Math.floor(i / 7), label: months[m] });
      lastMonth = m;
    }
  }
  return labels;
}
