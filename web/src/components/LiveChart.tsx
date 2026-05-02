import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';
import type { LiveSample } from '../lib/speedtest';

type Props = {
  /** Direction-tagged samples; series are split into download/upload. */
  samples: LiveSample[];
  /** Visual max for the y-axis (auto if not set). */
  yMax?: number;
};

export default function LiveChart({ samples, yMax }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);

  // Initialize once.
  useEffect(() => {
    if (!containerRef.current) return;
    const opts: Options = {
      width: containerRef.current.clientWidth,
      height: 200,
      padding: [8, 8, 8, 8],
      scales: {
        x: { time: false },
        y: { auto: yMax == null, range: yMax == null ? undefined : [0, yMax] },
      },
      axes: [
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' } },
        { stroke: '#94a3b8', grid: { stroke: '#1e293b' }, label: 'Mbps' },
      ],
      series: [
        {}, // x
        {
          label: 'Download',
          stroke: '#38bdf8',
          width: 2,
          fill: 'rgba(56,189,248,0.12)',
          spanGaps: false,
        },
        {
          label: 'Upload',
          stroke: '#a78bfa',
          width: 2,
          fill: 'rgba(167,139,250,0.12)',
          spanGaps: false,
        },
      ],
    };
    const data: AlignedData = [[], [], []];
    plotRef.current = new uPlot(opts, data, containerRef.current);

    const onResize = () => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 200 });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [yMax]);

  // Push new data on samples change. Each sample contributes to one series
  // (down or up) and contributes null to the other so uPlot leaves a gap.
  useEffect(() => {
    if (!plotRef.current) return;
    const xs: number[] = [];
    const downs: (number | null)[] = [];
    const ups: (number | null)[] = [];
    for (const s of samples) {
      xs.push(s.t / 1000);
      if (s.direction === 'down') {
        downs.push(s.mbps);
        ups.push(null);
      } else if (s.direction === 'up') {
        downs.push(null);
        ups.push(s.mbps);
      } else {
        downs.push(null);
        ups.push(null);
      }
    }
    plotRef.current.setData([xs, downs, ups] as AlignedData);
  }, [samples]);

  return <div ref={containerRef} className="w-full" />;
}
