// API client for /api/results* and /__meta. Throws on non-2xx.
//
// Read paths (listResults, getResult) use authedFetch so an admin token in
// localStorage is automatically attached. The public Home and Result pages
// don't display client_ip even when it's present in the response, so this
// is invisible to anonymous visitors.

import { authedFetch } from './lib/admin';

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
  const res = await authedFetch(`/api/results?limit=${limit}`);
  await expectOk(res);
  const body = await res.json();
  return body.results ?? [];
}

export async function getResult(publicId: string): Promise<Result> {
  const res = await authedFetch(`/api/results/${encodeURIComponent(publicId)}`);
  await expectOk(res);
  return res.json();
}

export async function deleteResult(publicId: string): Promise<void> {
  const res = await fetch(`/api/results/${encodeURIComponent(publicId)}`, { method: 'DELETE' });
  await expectOk(res);
}

// verifyAdmin probes /api/admin/verify with an explicit Bearer (the token
// being verified isn't yet in localStorage during the login flow).
export async function verifyAdmin(token: string): Promise<'ok' | 'invalid' | 'disabled'> {
  const res = await fetch('/api/admin/verify', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 200) return 'ok';
  if (res.status === 401) return 'invalid';
  if (res.status === 503) return 'disabled';
  const text = await res.text().catch(() => '');
  throw new Error(`verifyAdmin: ${res.status} ${res.statusText}: ${text}`);
}
