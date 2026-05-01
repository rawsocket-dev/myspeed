// Wrapper around @cloudflare/speedtest configured to point at our endpoints.
// Note: v1.8.x does not expose a serverInfoApiUrl option; server info (IP/colo)
// is not configurable in this version.

import SpeedTest, { type Results } from '@cloudflare/speedtest';

export type LiveSample = {
  // unix ms since the test started
  t: number;
  // current measured Mbps (download phase) or Mbps up (upload phase) or 0 otherwise
  mbps: number;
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
  duration_ms: number;
};

// Convert the library's bps to Mbps and guard against undefined.
function toMbps(bps: number | undefined): number {
  return bps == null ? 0 : bps / 1_000_000;
}

export function run(opts: RunOptions): Promise<FinalResults> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const engine = new SpeedTest({
      autoStart: false,
      downloadApiUrl: '/__down',
      uploadApiUrl: '/__up',
      measureDownloadLoadedLatency: true,
      measurements: [
        { type: 'latency', numPackets: 1 },
        { type: 'latency', numPackets: 20 },
        { type: 'download', bytes: 1e5, count: 9 },
        { type: 'download', bytes: 1e6, count: 8 },
        { type: 'upload', bytes: 1e5, count: 8 },
        { type: 'upload', bytes: 1e6, count: 6 },
        { type: 'download', bytes: 1e7, count: 6 },
        { type: 'upload', bytes: 1e7, count: 4 },
        { type: 'download', bytes: 2.5e7, count: 4 },
        { type: 'upload', bytes: 2.5e7, count: 4 },
        { type: 'download', bytes: 1e8, count: 3 },
      ],
    });

    engine.onResultsChange = ({ type }) => {
      opts.onPhase(type);
      // Sample whichever direction is currently producing data.
      const r = engine.results as Results;
      let mbps = 0;
      if (type === 'download') mbps = toMbps(r.getDownloadBandwidth());
      else if (type === 'upload') mbps = toMbps(r.getUploadBandwidth());
      opts.onSample({ t: Date.now() - start, mbps });
    };

    engine.onError = (_err: string) => reject(new Error(_err));

    engine.onFinish = (r) => {
      resolve({
        download_mbps: toMbps(r.getDownloadBandwidth()),
        upload_mbps: toMbps(r.getUploadBandwidth()),
        latency_ms: r.getUnloadedLatency() ?? 0,
        jitter_ms: r.getUnloadedJitter() ?? 0,
        loaded_latency_ms: r.getDownLoadedLatency() ?? null,
        duration_ms: Date.now() - start,
      });
    };

    engine.play();
  });
}
