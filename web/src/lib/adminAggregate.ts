// Pure aggregation helpers over Result[]. Used by the admin dashboard.
// All functions accept an optional `now` to make time-window logic
// deterministic in tests.

import type { Result } from '../api';

export function totalTests(rows: Result[]): number {
  return rows.length;
}

export function testsThisWeek(
  rows: Result[],
  now: Date = new Date(),
): { count: number; deltaVsPrev: number } {
  const day = 24 * 60 * 60 * 1000;
  const week1Start = now.getTime() - 7 * day;
  const week2Start = now.getTime() - 14 * day;
  let week1 = 0;
  let week2 = 0;
  for (const r of rows) {
    const t = new Date(r.started_at).getTime();
    if (t >= week1Start) week1++;
    else if (t >= week2Start) week2++;
  }
  return { count: week1, deltaVsPrev: week1 - week2 };
}

export function medianDownUp(rows: Result[]): { down: number; up: number } {
  if (rows.length === 0) return { down: 0, up: 0 };
  const downs = rows.map((r) => r.download_mbps).sort((a, b) => a - b);
  const ups = rows.map((r) => r.upload_mbps).sort((a, b) => a - b);
  return { down: median(downs), up: median(ups) };
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function uniqueIpsThisWeek(rows: Result[], now: Date = new Date()): number {
  const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const ips = new Set<string>();
  for (const r of rows) {
    if (!r.client_ip) continue;
    if (new Date(r.started_at).getTime() < cutoff) continue;
    ips.add(r.client_ip);
  }
  return ips.size;
}

// Returns exactly `days` entries, oldest first, keyed by local YYYY-MM-DD.
export function dailyCounts(
  rows: Result[],
  days: number,
  now: Date = new Date(),
): Array<{ date: string; count: number }> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const out: Array<{ date: string; count: number }> = [];
  const idx = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = ymd(d);
    idx.set(key, out.length);
    out.push({ date: key, count: 0 });
  }
  for (const r of rows) {
    const key = ymd(new Date(r.started_at));
    const i = idx.get(key);
    if (i !== undefined) out[i].count++;
  }
  return out;
}

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function hourlyCounts(rows: Result[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const r of rows) {
    const h = new Date(r.started_at).getHours();
    out[h]++;
  }
  return out;
}

export function topIps(
  rows: Result[],
  limit: number,
): Array<{ ip: string; count: number; lastSeen: string; isp?: string }> {
  type Agg = { ip: string; count: number; lastSeen: string; isp?: string };
  const map = new Map<string, Agg>();
  for (const r of rows) {
    if (!r.client_ip) continue;
    const cur = map.get(r.client_ip);
    if (!cur) {
      map.set(r.client_ip, { ip: r.client_ip, count: 1, lastSeen: r.started_at, isp: r.isp });
    } else {
      // ISP follows the most-recent row that *has* one. A newer row without
      // an ISP (e.g., transient ASN-DB miss) keeps the last known value.
      cur.count++;
      if (r.started_at > cur.lastSeen) {
        cur.lastSeen = r.started_at;
        if (r.isp) cur.isp = r.isp;
      }
    }
  }
  return [...map.values()]
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      // lastSeen is RFC3339 UTC (fixed width) — lexicographic order ≡ chronological.
      if (b.lastSeen > a.lastSeen) return 1;
      if (b.lastSeen < a.lastSeen) return -1;
      return 0;
    })
    .slice(0, limit);
}
