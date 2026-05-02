import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';
import type { LiveSample, Direction } from '../lib/speedtest';
import { formatMbps, formatScale } from '../lib/format';

type Props = {
  /** All samples; this component filters to its own direction. */
  samples: LiveSample[];
  /** Which direction to plot. */
  direction: Exclude<Direction, 'none'>;
  /** Whether this direction is currently being measured (drives the header dot). */
  active: boolean;
  /** Run-peak Mbps for this direction; 0 hides the peak line. */
  peak: number;
};

const VARIANT = {
  down: {
    label: 'Download',
    accent: '#38bdf8',
    strokeStops: ['#38bdf8', '#a855f7'] as const,
    fillStops: [
      'rgba(168, 85, 247, 0.22)',
      'rgba(56, 189, 248, 0.14)',
      'rgba(56, 189, 248, 0)',
    ] as const,
  },
  up: {
    label: 'Upload',
    accent: '#a78bfa',
    strokeStops: ['#a78bfa', '#f472b6'] as const,
    fillStops: [
      'rgba(244, 114, 182, 0.22)',
      'rgba(167, 139, 250, 0.14)',
      'rgba(167, 139, 250, 0)',
    ] as const,
  },
} as const;

export default function DirectionChart({ samples, direction, active, peak }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const peakRef = useRef(peak);
  const v = VARIANT[direction];

  useEffect(() => {
    peakRef.current = peak;
    plotRef.current?.redraw();
  }, [peak]);

  // Initialize once.
  useEffect(() => {
    if (!containerRef.current) return;
    const shadowColor = direction === 'down'
      ? 'rgba(56, 189, 248, 0.7)'
      : 'rgba(167, 139, 250, 0.7)';
    const opts: Options = {
      width: containerRef.current.clientWidth,
      height: 160,
      padding: [8, 12, 8, 8],
      scales: {
        x: { time: false },
        y: { auto: true },
      },
      axes: [
        // x: kept default-ish; we don't show numeric x labels in this view.
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
        // y: monospaced labels via formatScale ("250", "500", "1k", "2.5k").
        {
          stroke: '#94a3b8',
          grid: { stroke: '#1e293b' },
          font: '8px ui-monospace, Menlo, monospace',
          values: (_u, vals) => vals.map((v) => formatScale(v)),
        },
      ],
      series: [
        {}, // x
        {
          label: v.label,
          // Horizontal gradient across the chart's plot area, matching the gauge
          // variant gradient. Returned per draw because the bbox shifts on resize.
          stroke: (u) => {
            const ctx = u.ctx;
            const left = u.bbox.left;
            const right = u.bbox.left + u.bbox.width;
            const grad = ctx.createLinearGradient(left, 0, right, 0);
            grad.addColorStop(0, v.strokeStops[0]);
            grad.addColorStop(1, v.strokeStops[1]);
            return grad;
          },
          width: 2,
          // Vertical three-stop fill underneath the line — picks up both gauge
          // gradient colors with a fade to transparent.
          fill: (u) => {
            const ctx = u.ctx;
            const top = u.bbox.top;
            const bot = u.bbox.top + u.bbox.height;
            const grad = ctx.createLinearGradient(0, top, 0, bot);
            grad.addColorStop(0, v.fillStops[0]);
            grad.addColorStop(0.5, v.fillStops[1]);
            grad.addColorStop(1, v.fillStops[2]);
            return grad;
          },
          spanGaps: false,
        },
      ],
      legend: { show: false },
      hooks: {
        // drawAxes fires after axes finish painting and before the series step in
        // drawOrder. Setting shadow state here means the series stroke inherits
        // the glow while axes/grid stay un-glowed.
        drawAxes: [
          (u) => {
            u.ctx.shadowColor = shadowColor;
            u.ctx.shadowBlur = 6;
          },
        ],
        draw: [
          // 1. Reset the canvas shadow so the peak line and any later painters
          //    aren't glowing.
          (u) => {
            u.ctx.shadowColor = 'transparent';
            u.ctx.shadowBlur = 0;
          },
          // 2. Peak line + amber "PEAK <value>" tag. Hidden when peak <= 0.
          (u) => {
            const p = peakRef.current;
            if (p <= 0) return;
            const y = u.valToPos(p, 'y', true);
            const left = u.bbox.left;
            const right = u.bbox.left + u.bbox.width;
            const ctx = u.ctx;
            ctx.save();
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.7)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = 'rgba(245, 158, 11, 0.85)';
            ctx.font = '8px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`PEAK ${formatMbps(p)}`, right - 2, y - 2);
            ctx.restore();
          },
        ],
      },
    };
    plotRef.current = new uPlot(opts, [[], []], containerRef.current);

    const onResize = () => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 160 });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [direction]);

  // Push new data on samples change. Only this direction's samples are emitted;
  // off-direction samples become null so uPlot leaves the appropriate gap.
  useEffect(() => {
    if (!plotRef.current) return;
    // Rebuilds both arrays each render. Fine at the expected ≤200 samples/run;
    // TODO: if sample throughput climbs, append to existing arrays instead of
    // rebuilding (track a length ref and splice the tail).
    const xs: number[] = [];
    const ys: (number | null)[] = [];
    for (const s of samples) {
      xs.push(s.t / 1000);
      ys.push(s.direction === direction ? s.mbps : null);
    }
    // uPlot's AlignedData type is narrower than its runtime contract;
    // nulls are valid gap markers for off-direction samples.
    plotRef.current.setData([xs, ys] as AlignedData);
  }, [samples, direction]);

  return (
    <div className="w-full">
      <div className="flex items-center gap-2 mb-1 px-1">
        <span
          className="text-[9px] uppercase tracking-[0.2em]"
          style={{ color: v.accent }}
        >
          {v.label}
        </span>
        {active && (
          <span
            className="text-[10px] animate-pulse"
            style={{ color: v.accent }}
            aria-hidden
          >
            ●
          </span>
        )}
      </div>
      <div ref={containerRef} className="w-full" />
    </div>
  );
}
