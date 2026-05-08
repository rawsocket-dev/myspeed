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

// Compute SVG-overlay-relative cursor coordinates from a sample's data
// values. uPlot's `valToPos(val, scale, true)` returns canvas pixels (which
// already include the plotting-area offset within .u-wrap); dividing by
// devicePixelRatio converts to CSS pixels. The canvas spans .u-wrap 100%
// and .u-wrap sits at (0,0) of the outer container, so the result is the
// SVG overlay's coordinate space.
function readCursorPixels(
  plot: uPlot,
  t: number,
  mbps: number,
): { x: number; y: number; mbps: number; left: number; right: number; bottom: number } {
  const dpr = window.devicePixelRatio || 1;
  return {
    x: plot.valToPos(t, 'x', true) / dpr,
    y: plot.valToPos(mbps, 'y', true) / dpr,
    mbps,
    left: plot.bbox.left / dpr,
    right: (plot.bbox.left + plot.bbox.width) / dpr,
    bottom: (plot.bbox.top + plot.bbox.height) / dpr,
  };
}

export default function DirectionChart({ samples, direction, active, peak }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const peakRef = useRef(peak);
  // Cursor overlay refs. The SVG and its three children render once and
  // their dynamic attributes (positions, text) are mutated imperatively on
  // every flush. Going through React state for these triggered a full
  // overlay re-render at sample rate (10–30 Hz), which dominated the live
  // chart's cost on phones once the cleaner halo/throttle work was in.
  const cursorOverlayRef = useRef<SVGSVGElement>(null);
  const cursorLineRef = useRef<SVGLineElement>(null);
  const cursorCircleRef = useRef<SVGCircleElement>(null);
  const cursorTextRef = useRef<SVGTextElement>(null);
  // Latest in-direction sample's data values (NOT pixel coords). Held in a
  // ref so the resize listener can re-derive pixel positions without needing
  // to re-register on every sample push.
  const cursorDataRef = useRef<{ t: number; mbps: number } | null>(null);
  // Latest samples ref. The throttled flush reads from this so the timer
  // callback always sees the freshest data, not the closure capture from
  // when it was scheduled.
  const samplesRef = useRef(samples);
  samplesRef.current = samples;
  // Mobile detection for the setData throttle. Tracked via a media query
  // listener so DevTools toggle / orientation change updates the flag.
  const isMobileRef = useRef(false);
  // Pending throttled flush bookkeeping.
  const flushTimerRef = useRef<number | null>(null);
  const lastFlushRef = useRef(0);
  const v = VARIANT[direction];

  useEffect(() => {
    peakRef.current = peak;
    plotRef.current?.redraw();
  }, [peak]);

  // Track viewport size so we can throttle setData on mobile only.
  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px)');
    isMobileRef.current = m.matches;
    const onChange = () => {
      isMobileRef.current = m.matches;
    };
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, []);

  // Cancel any scheduled flush on unmount so stale timers don't fire after
  // the plot is destroyed.
  useEffect(() => {
    return () => {
      if (flushTimerRef.current != null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  // Initialize once.
  useEffect(() => {
    if (!containerRef.current) return;
    // Cache the stroke + fill gradients so we don't allocate a fresh
    // CanvasGradient on every redraw. Both depend on the plot bbox; we
    // invalidate when bbox dimensions change (resize).
    let strokeCache: { g: CanvasGradient; left: number; width: number } | null = null;
    let fillCache: { g: CanvasGradient; top: number; height: number } | null = null;
    const buildStroke = (u: uPlot) => {
      if (
        !strokeCache ||
        strokeCache.left !== u.bbox.left ||
        strokeCache.width !== u.bbox.width
      ) {
        const g = u.ctx.createLinearGradient(u.bbox.left, 0, u.bbox.left + u.bbox.width, 0);
        g.addColorStop(0, v.strokeStops[0]);
        g.addColorStop(1, v.strokeStops[1]);
        strokeCache = { g, left: u.bbox.left, width: u.bbox.width };
      }
      return strokeCache.g;
    };
    const buildFill = (u: uPlot) => {
      if (
        !fillCache ||
        fillCache.top !== u.bbox.top ||
        fillCache.height !== u.bbox.height
      ) {
        const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
        g.addColorStop(0, v.fillStops[0]);
        g.addColorStop(0.5, v.fillStops[1]);
        g.addColorStop(1, v.fillStops[2]);
        fillCache = { g, top: u.bbox.top, height: u.bbox.height };
      }
      return fillCache.g;
    };
    const splinePath = uPlot.paths.spline!();
    const axisLabelFont = '9px ui-monospace, Menlo, monospace';
    const opts: Options = {
      width: containerRef.current.clientWidth,
      height: 184,
      padding: [8, 12, 4, 4],
      scales: {
        x: { time: false },
        y: { auto: true },
      },
      axes: [
        // x: integer-second ticks plus a "Seconds" label so the time axis
        // reads cleanly without each tick carrying a redundant suffix.
        {
          stroke: '#94a3b8',
          grid: { stroke: '#1e293b' },
          font: '8px ui-monospace, Menlo, monospace',
          values: (_u, vals) => vals.map((v) => Math.round(v).toString()),
          label: 'Seconds',
          labelSize: 16,
          labelFont: axisLabelFont,
          labelGap: 1,
        },
        // y: monospaced labels via formatScale ("250", "500", "1k", "2.5k")
        // with a rotated "Mbps" unit label.
        {
          stroke: '#94a3b8',
          grid: { stroke: '#1e293b' },
          font: '8px ui-monospace, Menlo, monospace',
          values: (_u, vals) => vals.map((v) => formatScale(v)),
          label: 'Mbps',
          labelSize: 16,
          labelFont: axisLabelFont,
          labelGap: 1,
        },
      ],
      series: [
        {}, // x
        // Glow halo: same gradient, wider stroke, ~30% alpha, no fill. uPlot
        // draws series in order, so this sits under the real line as a soft
        // halo. Replaces the previous canvas-shadow approach which was CPU-
        // expensive on mobile.
        {
          stroke: buildStroke,
          width: 5,
          alpha: 0.3,
          spanGaps: false,
          points: { show: false },
          paths: splinePath,
        },
        // Real line + multi-stop fill. Same gradient at full opacity.
        {
          label: v.label,
          stroke: buildStroke,
          width: 2,
          fill: buildFill,
          spanGaps: false,
          paths: splinePath,
        },
      ],
      legend: { show: false },
      hooks: {
        draw: [
          // Peak line + amber "PEAK <value>" tag. Hidden when peak <= 0.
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
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(formatMbps(p), left + 2, y - 2);
            ctx.restore();
          },
        ],
      },
    };
    plotRef.current = new uPlot(opts, [[], [], []], containerRef.current);

    const onResize = () => {
      if (!plotRef.current || !containerRef.current) return;
      plotRef.current.setSize({ width: containerRef.current.clientWidth, height: 184 });
      // Re-derive the cursor's pixel position against the new bbox. Reads
      // data values from cursorDataRef so this listener doesn't need to be
      // re-registered when samples change.
      const data = cursorDataRef.current;
      if (data == null) {
        hideCursorOverlay();
        return;
      }
      writeCursorOverlay(plotRef.current, data.t, data.mbps);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      plotRef.current?.destroy();
      plotRef.current = null;
    };
  }, [direction]);

  // Mutates the cursor overlay's SVG attributes for the latest sample.
  // Keeping this imperative avoids a React re-render of the overlay on
  // every sample push (10–30 Hz during a live test).
  const writeCursorOverlay = (plot: uPlot, t: number, mbps: number) => {
    const px = readCursorPixels(plot, t, mbps);
    // Clamp the dot's cx so its 3.6 px peak pulse radius plus the 4 px
    // drop-shadow halo never spill past the plot edges.
    const dotX = Math.max(px.left + 8, Math.min(px.x, px.right - 8));
    const overlay = cursorOverlayRef.current;
    const line = cursorLineRef.current;
    const circle = cursorCircleRef.current;
    const text = cursorTextRef.current;
    if (line) {
      line.setAttribute('x1', String(dotX));
      line.setAttribute('y1', String(px.y));
      line.setAttribute('x2', String(dotX));
      line.setAttribute('y2', String(px.bottom - 2));
    }
    if (circle) {
      circle.setAttribute('cx', String(dotX));
      circle.setAttribute('cy', String(px.y));
    }
    if (text) {
      // Text anchor flips near the plot edges so the label stays inside
      // the chart area instead of spilling past the right padding.
      const textX =
        px.x > px.right - 16
          ? px.right - 2
          : px.x < px.left + 16
            ? px.left + 2
            : px.x;
      const anchor =
        px.x > px.right - 16
          ? 'end'
          : px.x < px.left + 16
            ? 'start'
            : 'middle';
      text.setAttribute('x', String(textX));
      text.setAttribute('y', String(px.y - 8));
      text.setAttribute('text-anchor', anchor);
      text.textContent = formatMbps(mbps);
    }
    if (overlay && overlay.style.display === 'none') {
      overlay.style.display = '';
    }
  };

  const hideCursorOverlay = () => {
    const overlay = cursorOverlayRef.current;
    if (overlay && overlay.style.display !== 'none') {
      overlay.style.display = 'none';
    }
  };

  useEffect(() => {
    if (!plotRef.current) return;

    // doFlush walks the latest samples (read from samplesRef so a delayed
    // timer always sees the freshest data), pushes to uPlot, and updates
    // the cursor overlay imperatively.
    const doFlush = () => {
      flushTimerRef.current = null;
      lastFlushRef.current = performance.now();
      const plot = plotRef.current;
      if (!plot) return;
      // Only push this direction's samples. Off-direction samples used to
      // be emitted as null gaps to keep both charts on a shared x-axis,
      // but that meant the download chart's x-axis kept extending while
      // upload was running, scrolling the line off to the left. Filtering
      // to in-direction freezes each chart's x-axis the moment its phase
      // ends.
      const xs: number[] = [];
      const ys: number[] = [];
      let lastT: number | null = null;
      let lastMbps: number | null = null;
      for (const s of samplesRef.current) {
        if (s.direction !== direction) continue;
        xs.push(s.t / 1000);
        ys.push(s.mbps);
        lastT = s.t / 1000;
        lastMbps = s.mbps;
      }
      // Push the same y series twice — index 1 is the wider translucent
      // halo, index 2 is the real line. uPlot draws them in order so the
      // halo sits under the line.
      plot.setData([xs, ys, ys] as AlignedData);

      if (lastT != null && lastMbps != null) {
        cursorDataRef.current = { t: lastT, mbps: lastMbps };
        writeCursorOverlay(plot, lastT, lastMbps);
      } else {
        cursorDataRef.current = null;
        hideCursorOverlay();
      }
    };

    // Desktop: flush immediately, no throttle. The CPU has the headroom
    // for a redraw on every sample (~30 Hz) and the live-cursor look is
    // worth the cost.
    if (!isMobileRef.current) {
      doFlush();
      return;
    }

    // Mobile: throttle to ~10 Hz. Each sample push schedules the flush at
    // most once; if a timer is already pending, this push is absorbed and
    // the timer will read the latest samplesRef when it fires. Mobile
    // canvas pipelines can't keep up with 30+ Hz redraws, so we trade a
    // touch of cursor lag for steady frame pacing.
    if (flushTimerRef.current != null) return;
    const FLUSH_INTERVAL_MS = 100;
    const sinceLast = performance.now() - lastFlushRef.current;
    if (sinceLast >= FLUSH_INTERVAL_MS) {
      doFlush();
    } else {
      flushTimerRef.current = window.setTimeout(doFlush, FLUSH_INTERVAL_MS - sinceLast);
    }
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
            className="text-[10px] motion-safe:animate-pulse"
            style={{ color: v.accent }}
            aria-hidden
          >
            ●
          </span>
        )}
      </div>
      <div className="relative w-full">
        <div ref={containerRef} className="w-full" />
        {/* Cursor overlay renders once. Its line/circle/text positions and
            the readout text are mutated imperatively in writeCursorOverlay
            on every flush — going through React state here re-rendered the
            overlay at sample rate, which the rest of the perf work made the
            dominant remaining cost. Hidden via display:none until there's
            data to show. */}
        <svg
          ref={cursorOverlayRef}
          className="absolute inset-0 pointer-events-none overflow-visible"
          style={{ display: 'none' }}
          aria-hidden
        >
          <line
            ref={cursorLineRef}
            stroke="rgba(248, 250, 252, 0.18)"
            strokeWidth={1}
            strokeDasharray="2 3"
          />
          <circle
            ref={cursorCircleRef}
            r={3.5}
            className="chart-cursor"
            fill={v.accent}
            style={{ filter: `drop-shadow(0 0 4px ${v.accent})` }}
          />
          <text
            ref={cursorTextRef}
            fontSize={9}
            fontFamily="ui-monospace, Menlo, monospace"
            fontWeight={600}
            fill="#e2e8f0"
            stroke="#050912"
            strokeWidth={3}
            paintOrder="stroke"
          />
        </svg>
      </div>
    </div>
  );
}
