import { useEffect, useRef, useState } from 'react';
import StatCards from '../components/StatCards';
import Gauge from '../components/Gauge';
import DirectionChart from '../components/DirectionChart';
import History from '../components/History';
import ShareLink from '../components/ShareLink';
import { run, type LiveSample, type FinalResults } from '../lib/speedtest';
import { fetchMeta, postResult, type Meta } from '../api';
import { addMyTest } from '../lib/myTests';

type State =
  | { kind: 'idle' }
  | { kind: 'running'; phase: string; samples: LiveSample[]; partial: Partial<FinalResults> }
  | { kind: 'done'; final: FinalResults; samples: LiveSample[]; publicId: string }
  | { kind: 'error'; message: string };

// niceMax rounds the gauge ceiling up to a tidy number so the dial scale
// reads naturally regardless of whether the link is 50 Mbps or 25 Gbps.
function niceMax(seen: number): number {
  const ladder = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
  for (const v of ladder) if (seen <= v) return v;
  return ladder[ladder.length - 1];
}

export default function Home() {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [meta, setMeta] = useState<Meta | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  // Re-entry guard: state.kind transitions from idle to running synchronously
  // when onStart is called, but the disabled prop on the button only takes
  // effect after the next render commit. A useRef gives us a synchronous
  // mutex that blocks concurrent invocations regardless of render timing.
  const inFlightRef = useRef(false);
  // Halve the sample-driven re-render rate. Cloudflare's engine pushes
  // ~30 Hz during a phase; that cadence drove the gauge readout, peak
  // computation, and chart flush every tick, which on slower devices
  // (and even mid-range desktops with the speedtest workers loaded)
  // shows up as visible animation jank. The underlying `samples` array
  // still receives every point — only the React state push is rate-cut,
  // so the chart's eventual `setData` walks the full series and the
  // final `kind: 'done'` setState below carries every sample for the
  // results view.
  const sampleCounter = useRef(0);

  useEffect(() => {
    fetchMeta().then(setMeta).catch(() => {});
  }, []);

  async function onStart() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const samples: LiveSample[] = [];
    const partial: Partial<FinalResults> = {};
    sampleCounter.current = 0;
    setState({ kind: 'running', phase: 'starting', samples, partial });

    try {
      const final = await run({
        onSample: (s) => {
          samples.push(s);
          sampleCounter.current += 1;
          // Push state on odd ticks (1, 3, 5, ...) so the very first
          // sample lands immediately and we still flush at half rate.
          if (sampleCounter.current % 2 === 0) return;
          setState((prev) =>
            prev.kind === 'running' ? { ...prev, samples: [...samples] } : prev,
          );
        },
        onPhase: (phase) => {
          setState((prev) => (prev.kind === 'running' ? { ...prev, phase } : prev));
        },
      });

      const startedAt = new Date(Date.now() - final.duration_ms).toISOString();
      const saved = await postResult({
        started_at: startedAt,
        duration_ms: final.duration_ms,
        download_mbps: final.download_mbps,
        upload_mbps: final.upload_mbps,
        latency_ms: final.latency_ms,
        jitter_ms: final.jitter_ms,
        loaded_latency_ms: final.loaded_latency_ms,
      });
      addMyTest(saved.public_id);
      setState({ kind: 'done', final, samples, publicId: saved.public_id });
      setHistoryKey((k) => k + 1);
    } catch (e: any) {
      setState({ kind: 'error', message: String(e?.message ?? e) });
    } finally {
      inFlightRef.current = false;
    }
  }

  // Derive current values for display.
  const liveStats =
    state.kind === 'running'
      ? {
          downloadMbps: state.partial.download_mbps ?? 0,
          uploadMbps: state.partial.upload_mbps ?? 0,
          latencyMs: state.partial.latency_ms ?? 0,
          jitterMs: state.partial.jitter_ms ?? 0,
          loadedLatencyMs: state.partial.loaded_latency_ms ?? null,
        }
      : state.kind === 'done'
        ? {
            downloadMbps: state.final.download_mbps,
            uploadMbps: state.final.upload_mbps,
            latencyMs: state.final.latency_ms,
            jitterMs: state.final.jitter_ms,
            loadedLatencyMs: state.final.loaded_latency_ms,
          }
        : { downloadMbps: 0, uploadMbps: 0, latencyMs: 0, jitterMs: 0, loadedLatencyMs: null };

  const samples = state.kind === 'running' || state.kind === 'done' ? state.samples : [];

  // Derive per-direction live values, peaks, and active direction from
  // the sample stream.
  let currentDown = 0;
  let currentUp = 0;
  let peakDown = 0;
  let peakUp = 0;
  let activeDirection: 'down' | 'up' | null = null;
  for (const s of samples) {
    if (s.direction === 'down') {
      currentDown = s.mbps;
      if (s.mbps > peakDown) peakDown = s.mbps;
      activeDirection = 'down';
    } else if (s.direction === 'up') {
      currentUp = s.mbps;
      if (s.mbps > peakUp) peakUp = s.mbps;
      activeDirection = 'up';
    }
  }
  // Final values (after test) come from FinalResults.
  if (state.kind === 'done') {
    currentDown = state.final.download_mbps;
    currentUp = state.final.upload_mbps;
    // The final value is, by construction, the run's headline number for
    // that direction — promote it into the peak so the marker doesn't sit
    // below the displayed value due to coarse sample timing.
    peakDown = Math.max(peakDown, state.final.download_mbps);
    peakUp = Math.max(peakUp, state.final.upload_mbps);
    activeDirection = null;
  }
  // Auto-scale each gauge max independently so a 50 Mbps upload isn't
  // dwarfed by a 10 Gbps download.
  const gaugeMaxDown = niceMax(Math.max(currentDown, peakDown, 100));
  const gaugeMaxUp = niceMax(Math.max(currentUp, peakUp, 100));

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-semibold">speedtest</h1>
          {meta && (
            <p className="text-sm text-slate-400">
              Testing from <span className="font-mono">{meta.clientIp}</span>
              {meta.isp && <> · {meta.isp}</>}
            </p>
          )}
        </div>
        <button
          onClick={onStart}
          disabled={state.kind === 'running'}
          className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 px-6 py-3 font-semibold"
        >
          {state.kind === 'running' ? 'Running…' : state.kind === 'done' ? 'Run again' : 'Start test'}
        </button>
      </header>

      <div
        className="rounded-xl border border-slate-800 p-6 flex flex-col items-center gap-6"
        style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
      >
        <div className="grid grid-cols-2 gap-8 w-full">
          <Gauge
            value={currentDown}
            peak={peakDown}
            max={gaugeMaxDown}
            label="Download"
            active={activeDirection === 'down'}
            variant="down"
          />
          <Gauge
            value={currentUp}
            peak={peakUp}
            max={gaugeMaxUp}
            label="Upload"
            active={activeDirection === 'up'}
            variant="up"
          />
        </div>
        <div className="w-full space-y-3">
          <DirectionChart
            samples={samples}
            direction="down"
            active={activeDirection === 'down'}
            peak={peakDown}
          />
          <DirectionChart
            samples={samples}
            direction="up"
            active={activeDirection === 'up'}
            peak={peakUp}
          />
        </div>
      </div>

      <StatCards
        stats={liveStats}
        latencyPoints={state.kind === 'done' ? state.final.latency_points : undefined}
      />

      {state.kind === 'done' && <ShareLink publicId={state.publicId} />}
      {state.kind === 'error' && (
        <div className="rounded bg-rose-900/40 border border-rose-700 p-3 text-sm">
          Error: {state.message}
        </div>
      )}

      <History refreshKey={historyKey} />
    </div>
  );
}
