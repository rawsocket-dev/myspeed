import { useEffect, useRef } from 'react';
import uPlot, { type AlignedData, type Options } from 'uplot';

type Props = {
  /** Aligned series: [time-seconds-from-start, mbps] */
  samples: { t: number; mbps: number }[];
  /** Visual max for the y-axis */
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
      height: 180,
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
        {},
        {
          label: 'Mbps',
          stroke: '#38bdf8',
          width: 2,
          fill: 'rgba(56,189,248,0.12)',
        },
      ],
    };
    const data: AlignedData = [[], []];
    plotRef.current = new uPlot(opts, data, containerRef.current);

    const onResize = () => {
      if (plotRef.current && containerRef.current) {
        plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 180 });
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [yMax]);

  // Push new data on samples change.
  useEffect(() => {
    if (!plotRef.current) return;
    const xs = samples.map((s) => s.t / 1000);
    const ys = samples.map((s) => s.mbps);
    plotRef.current.setData([xs, ys] as AlignedData);
  }, [samples]);

  return <div ref={containerRef} className="w-full" />;
}
