import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';
import type { Result } from '../../api';

type Props = {
  rows: Result[];
};

export default function SpeedTimeSeries({ rows }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    // Sort oldest → newest for the chart axis, regardless of API order.
    const sorted = [...rows].sort(
      (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime(),
    );
    const xs = sorted.map((r) => Math.floor(new Date(r.started_at).getTime() / 1000));
    const downs = sorted.map((r) => r.download_mbps);
    const ups = sorted.map((r) => r.upload_mbps);
    const lats = sorted.map((r) => r.latency_ms);

    const data: AlignedData = [xs, downs, ups, lats];

    const width = containerRef.current.clientWidth;
    const opts: Options = {
      width,
      height: 280,
      legend: { show: true },
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: { time: true },
        mbps: {},
        ms: {},
      },
      axes: [
        { stroke: '#475569', grid: { stroke: 'rgba(56, 189, 248, 0.06)' } },
        { scale: 'mbps', stroke: '#475569', grid: { stroke: 'rgba(56, 189, 248, 0.06)' } },
        { scale: 'ms', side: 1, stroke: '#475569', grid: { show: false } },
      ],
      series: [
        {},
        {
          label: 'Download (Mbps)',
          stroke: '#38bdf8',
          width: 2,
          scale: 'mbps',
          paths: uPlot.paths.spline?.(),
        },
        {
          label: 'Upload (Mbps)',
          stroke: '#a78bfa',
          width: 2,
          scale: 'mbps',
          paths: uPlot.paths.spline?.(),
        },
        {
          label: 'Latency (ms)',
          stroke: '#fbbf24',
          width: 1.5,
          scale: 'ms',
          paths: uPlot.paths.spline?.(),
        },
      ],
    };

    plotRef.current = new uPlot(opts, data, containerRef.current);

    const resize = () => {
      if (containerRef.current && plotRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 280 });
      }
    };
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [rows]);

  return (
    <div
      className="rounded-xl border border-slate-800 p-4"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div
        className="text-[11px] font-semibold uppercase mb-3"
        style={{ color: '#94a3b8', letterSpacing: '0.18em' }}
      >
        Speed &amp; latency over loaded tests
      </div>
      <div ref={containerRef} />
    </div>
  );
}
