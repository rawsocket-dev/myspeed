// API client for /api/results* and /__meta. Throws on non-2xx.

export type Result = {
  public_id: string;
  started_at: string;
  duration_ms: number;
  download_mbps: number;
  upload_mbps: number;
  latency_ms: number;
  jitter_ms: number;
  loaded_latency_ms: number | null;
  user_agent: string;
  created_at: string;
  client_ip?: string; // present only with admin token
  isp?: string;       // omitted when the ASN DB has no record / is unavailable
};

export type Meta = {
  clientIp: string;
  hostname: string;
  version: string;
  isp?: string; // omitted when the ASN DB has no record / is unavailable
};

async function expectOk(res: Response): Promise<void> {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
}

export async function fetchMeta(): Promise<Meta> {
  const res = await fetch('/__meta');
  await expectOk(res);
  return res.json();
}

export type ResultInput = Omit<Result, 'public_id' | 'user_agent' | 'created_at' | 'client_ip'>;

export async function postResult(input: ResultInput): Promise<Result> {
  const res = await fetch('/api/results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  await expectOk(res);
  return res.json();
}

export async function listResults(limit = 50): Promise<Result[]> {
  const res = await fetch(`/api/results?limit=${limit}`);
  await expectOk(res);
  const body = await res.json();
  return body.results ?? [];
}

export async function getResult(publicId: string): Promise<Result> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`);
  await expectOk(res);
  return res.json();
}

export async function deleteResult(publicId: string): Promise<void> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`, { method: 'DELETE' });
  await expectOk(res);
}
