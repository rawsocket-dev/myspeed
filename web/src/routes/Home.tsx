import { useEffect, useRef, useState } from 'react';
import StatCards from '../components/StatCards';
import Gauge from '../components/Gauge';
import LiveChart from '../components/LiveChart';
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

export default function Home() {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [meta, setMeta] = useState<Meta | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  // Re-entry guard: state.kind transitions from idle to running synchronously
  // when onStart is called, but the disabled prop on the button only takes
  // effect after the next render commit. A useRef gives us a synchronous
  // mutex that blocks concurrent invocations regardless of render timing.
  const inFlightRef = useRef(false);

  useEffect(() => {
    fetchMeta().then(setMeta).catch(() => {});
  }, []);

  async function onStart() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const samples: LiveSample[] = [];
    const partial: Partial<FinalResults> = {};
    setState({ kind: 'running', phase: 'starting', samples, partial });

    try {
      const final = await run({
        onSample: (s) => {
          samples.push(s);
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
  const liveMbps = samples.length > 0 ? samples[samples.length - 1].mbps : 0;

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-semibold">speedtest</h1>
          {meta && (
            <p className="text-sm text-slate-400">
              Testing from <span className="font-mono">{meta.clientIp}</span> against{' '}
              <span className="font-mono">{meta.hostname}</span>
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

      <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-6 flex flex-col items-center gap-4">
        <Gauge value={liveMbps} label={state.kind === 'running' ? state.phase : 'Mbps'} />
        <div className="w-full">
          <LiveChart samples={samples} />
        </div>
      </div>

      <StatCards stats={liveStats} />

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
