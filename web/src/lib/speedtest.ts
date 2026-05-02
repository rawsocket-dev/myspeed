// Wrapper around @cloudflare/speedtest configured to point at our endpoints.
// Note: v1.8.x does not expose a serverInfoApiUrl option; server info (IP/colo)
// is not configurable in this version.

import SpeedTest, { type Results, type ConfigOptions } from '@cloudflare/speedtest';

export type Direction = 'down' | 'up' | 'none';

export type LiveSample = {
  // unix ms since the test started
  t: number;
  // current measured Mbps for the direction below
  mbps: number;
  // which gauge / chart series this sample belongs to
  direction: Direction;
};

export type RunOptions = {
  onSample: (s: LiveSample) => void;
  onPhase: (phase: string) => void;
};

export type FinalResults = {
  download_mbps: number;
  upload_mbps: number;
  latency_ms: number;
  jitter_ms: number;
  loaded_latency_ms: number | null;
  /** Per-packet idle-latency samples (ms). Empty if the run aborted before
   *  the latency phase produced points. Not persisted to the server. */
  latency_points: number[];
  duration_ms: number;
};

// Convert the library's bps to Mbps and guard against undefined.
function toMbps(bps: number | undefined): number {
  return bps == null ? 0 : bps / 1_000_000;
}

type Measurement = NonNullable<ConfigOptions['measurements']>[number];

// selectMeasurements picks an appropriate measurement plan based on a probe-
// phase Mbps estimate. Slower links get capped at smaller payloads so the
// test doesn't take forever; faster links get progressively larger transfers
// so the measurement window is long enough to produce a stable reading.
//
// Rough calibration (per single-stream HTTP, optimistic):
//   <500 Mbps  : up to 250 MB transfers — Cloudflare's default
//   <5 Gbps    : add 500 MB down + 100 MB up
//   <20 Gbps   : add 1 GB down (x3) and 1 GB up (x2)
//   ≥20 Gbps   : add 4 GB down and 2 GB up
function selectMeasurements(probeMbps: number): Measurement[] {
  // All latency first, then ALL downloads (smallest to largest), then
  // ALL uploads (smallest to largest). This makes the UI's progression
  // obvious — "download phase, then upload phase" — instead of the
  // Cloudflare-default interleave that flips between directions.
  const downloads: Measurement[] = [
    { type: 'download', bytes: 1e6, count: 8 },
    { type: 'download', bytes: 1e7, count: 6 },
    { type: 'download', bytes: 2.5e7, count: 4 },
    { type: 'download', bytes: 1e8, count: 3 },
    { type: 'download', bytes: 2.5e8, count: 2 },
  ];
  const uploads: Measurement[] = [
    { type: 'upload', bytes: 1e5, count: 8 },
    { type: 'upload', bytes: 1e6, count: 6 },
    { type: 'upload', bytes: 1e7, count: 4 },
    { type: 'upload', bytes: 2.5e7, count: 4 },
    { type: 'upload', bytes: 5e7, count: 3 },
  ];

  // The @cloudflare/speedtest library reads each download response via
  // response.text() and constructs each upload body via '0'.repeat(N).
  // Both materialise the payload as a JS string, so each measurement is
  // capped at V8's max string length (~512 MiB / 0x1fffffe8 bytes). We
  // pick 4e8 (400 MB) as a safe ceiling and reach for high link speeds
  // by bumping iteration count rather than payload size.
  if (probeMbps >= 500 && probeMbps < 5000) {
    downloads.push({ type: 'download', bytes: 4e8, count: 3 });
    uploads.push({ type: 'upload', bytes: 1e8, count: 3 });
  } else if (probeMbps >= 5000 && probeMbps < 20000) {
    // Sized so a 10Gbps link sees ~10s saturated download and ~5s upload —
    // long enough to ride out TCP slow-start on each parallel stream and
    // produce a stable reading. Smaller tiers above are kept for the ramp.
    downloads.push({ type: 'download', bytes: 4e8, count: 24 });
    uploads.push({ type: 'upload', bytes: 1e8, count: 4 });
    uploads.push({ type: 'upload', bytes: 2.5e8, count: 4 });
    uploads.push({ type: 'upload', bytes: 4e8, count: 6 });
  } else if (probeMbps >= 20000) {
    downloads.push({ type: 'download', bytes: 4e8, count: 24 });
    uploads.push({ type: 'upload', bytes: 2.5e8, count: 4 });
    uploads.push({ type: 'upload', bytes: 4e8, count: 6 });
  }

  return [{ type: 'latency', numPackets: 20 }, ...downloads, ...uploads];
}

// runEngine constructs an engine, plays it once, and resolves to the final
// Results. onResultsChange/onPhase/onSample fire as the engine progresses.
function runEngine(
  measurements: Measurement[],
  onResultsChange: (results: Results, type: string) => void,
): Promise<Results> {
  return new Promise((resolve, reject) => {
    let done = false;
    const engine = new SpeedTest({
      autoStart: false,
      downloadApiUrl: '/__down',
      uploadApiUrl: '/__up',
      measureDownloadLoadedLatency: true,
      // The library computes per-packet latency as
      //   max(0.01, ttfb - (serverTime || estimatedServerTime))
      // and reads serverTime from `Server-Timing: cfRequestDuration;dur=X`.
      // Our backend reports dur=0, which JS treats as falsy, so the
      // expression falls through to estimatedServerTime — and the library
      // default is 10 ms. On wifi/LAN that subtracts more than the real
      // TTFB and pins every sample to the 0.01 ms floor (and jitter to 0).
      // We hold our endpoints to ~0 server time, so 0 here is honest.
      estimatedServerTime: 0,
      measurements,
    });

    engine.onResultsChange = ({ type }) => {
      if (done) return;
      onResultsChange(engine.results as Results, type);
    };
    engine.onError = (err: string) => {
      if (done) return;
      done = true;
      reject(new Error(err));
    };
    engine.onFinish = (r) => {
      if (done) return;
      done = true;
      resolve(r);
    };

    engine.play();
  });
}

// Probe runs a small subset of measurements to estimate link speed.
// Returns the higher of download/upload Mbps so the main test sizes for
// the faster direction (uploads on async links are often the bottleneck).
const probeMeasurements: Measurement[] = [
  { type: 'latency', numPackets: 1 },
  { type: 'download', bytes: 1e5, count: 1, bypassMinDuration: true },
  { type: 'download', bytes: 1e7, count: 4 },
  { type: 'upload', bytes: 1e7, count: 3 },
];

export async function run(opts: RunOptions): Promise<FinalResults> {
  const start = Date.now();

  // Phase 1: probe. Don't emit samples — the probe is short and noisy, and
  // pushing it into the gauge/chart pipeline makes the UI flicker before the
  // real test begins. Phase events still fire so the button reads "Running…".
  opts.onPhase('probe');
  const probeResults = await runEngine(probeMeasurements, (_r, type) => {
    opts.onPhase(`probe:${type}`);
  });

  const probeDown = toMbps(probeResults.getDownloadBandwidth());
  const probeUp = toMbps(probeResults.getUploadBandwidth());
  const probeMbps = Math.max(probeDown, probeUp);

  // Phase 2: main test, sized to probe.
  opts.onPhase('main');
  const measurements = selectMeasurements(probeMbps);
  const main = await runEngine(measurements, (r, type) => {
    opts.onPhase(type);
    if (type === 'download') {
      opts.onSample({ t: Date.now() - start, mbps: toMbps(r.getDownloadBandwidth()), direction: 'down' });
    } else if (type === 'upload') {
      opts.onSample({ t: Date.now() - start, mbps: toMbps(r.getUploadBandwidth()), direction: 'up' });
    }
  });

  // Final numbers: take the better of probe and main for each direction
  // (in case the probe happened to catch a burst the main test missed).
  return {
    download_mbps: Math.max(probeDown, toMbps(main.getDownloadBandwidth())),
    upload_mbps: Math.max(probeUp, toMbps(main.getUploadBandwidth())),
    latency_ms: main.getUnloadedLatency() ?? probeResults.getUnloadedLatency() ?? 0,
    jitter_ms: main.getUnloadedJitter() ?? probeResults.getUnloadedJitter() ?? 0,
    loaded_latency_ms: main.getDownLoadedLatency() ?? null,
    latency_points: main.getUnloadedLatencyPoints?.() ?? probeResults.getUnloadedLatencyPoints?.() ?? [],
    duration_ms: Date.now() - start,
  };
}
