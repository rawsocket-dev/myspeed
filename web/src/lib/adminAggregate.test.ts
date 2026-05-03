import { describe, it, expect } from 'vitest';
import {
  totalTests,
  testsThisWeek,
  medianDownUp,
  uniqueIpsThisWeek,
  dailyCounts,
  hourlyCounts,
  topIps,
} from './adminAggregate';
import type { Result } from '../api';

function row(over: Partial<Result>): Result {
  return {
    public_id: 'p',
    started_at: '2026-05-02T12:00:00Z',
    duration_ms: 1000,
    download_mbps: 100,
    upload_mbps: 10,
    latency_ms: 5,
    jitter_ms: 1,
    loaded_latency_ms: null,
    user_agent: 'ua',
    created_at: '2026-05-02T12:00:00Z',
    ...over,
  };
}

describe('totalTests', () => {
  it('returns row count', () => {
    expect(totalTests([row({}), row({}), row({})])).toBe(3);
  });
});

describe('medianDownUp', () => {
  it('handles odd count', () => {
    const rs = [10, 20, 30].map((d) => row({ download_mbps: d, upload_mbps: d }));
    expect(medianDownUp(rs)).toEqual({ down: 20, up: 20 });
  });

  it('handles even count by averaging two middles', () => {
    const rs = [10, 20, 30, 40].map((d) => row({ download_mbps: d, upload_mbps: d }));
    expect(medianDownUp(rs)).toEqual({ down: 25, up: 25 });
  });

  it('returns zeros for empty input', () => {
    expect(medianDownUp([])).toEqual({ down: 0, up: 0 });
  });
});

describe('testsThisWeek', () => {
  const now = new Date('2026-05-08T12:00:00Z');
  it('counts only rows within the last 7 days', () => {
    const rs = [
      row({ started_at: '2026-05-02T13:00:00Z' }), // 6 days ago — IN
      row({ started_at: '2026-05-08T11:00:00Z' }), // today — IN
      row({ started_at: '2026-04-25T12:00:00Z' }), // 13 days ago — prev week
      row({ started_at: '2026-04-15T12:00:00Z' }), // way out — neither
    ];
    expect(testsThisWeek(rs, now)).toEqual({ count: 2, deltaVsPrev: 2 - 1 });
  });
});

describe('uniqueIpsThisWeek', () => {
  const now = new Date('2026-05-08T12:00:00Z');
  it('counts distinct IPs in the last 7 days only', () => {
    const rs = [
      row({ started_at: '2026-05-02T13:00:00Z', client_ip: '1.1.1.1' }),
      row({ started_at: '2026-05-03T13:00:00Z', client_ip: '1.1.1.1' }), // dup
      row({ started_at: '2026-05-04T13:00:00Z', client_ip: '2.2.2.2' }),
      row({ started_at: '2026-04-25T13:00:00Z', client_ip: '3.3.3.3' }), // out
      row({ started_at: '2026-05-05T13:00:00Z' }), // missing client_ip
    ];
    expect(uniqueIpsThisWeek(rs, now)).toBe(2);
  });
});

describe('dailyCounts', () => {
  // Use a local-time `now` (no Z) so the function's local-day anchoring is
  // deterministic regardless of host TZ. Row timestamps are also local
  // (no Z) so they bucket to the obvious day.
  const now = new Date('2026-05-08T12:00:00');
  it('returns exactly N entries oldest-first', () => {
    const out = dailyCounts([], 3, now);
    expect(out.map((d) => d.date)).toEqual(['2026-05-06', '2026-05-07', '2026-05-08']);
    expect(out.every((d) => d.count === 0)).toBe(true);
  });

  it('buckets by local Y-M-D', () => {
    const rs = [
      row({ started_at: '2026-05-08T01:00:00' }),
      row({ started_at: '2026-05-08T02:00:00' }),
      row({ started_at: '2026-05-07T05:00:00' }),
    ];
    const out = dailyCounts(rs, 3, now);
    expect(out.find((d) => d.date === '2026-05-08')!.count).toBe(2);
    expect(out.find((d) => d.date === '2026-05-07')!.count).toBe(1);
  });
});

describe('hourlyCounts', () => {
  it('returns length 24', () => {
    expect(hourlyCounts([])).toHaveLength(24);
  });

  it('buckets by local hour', () => {
    // Construct a fixed local-time string the impl reads via new Date(...).
    const at = (h: number) => `2026-05-02T${String(h).padStart(2, '0')}:30:00`;
    const rs = [row({ started_at: at(0) }), row({ started_at: at(0) }), row({ started_at: at(13) })];
    const out = hourlyCounts(rs);
    expect(out[0]).toBe(2);
    expect(out[13]).toBe(1);
    expect(out.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe('topIps', () => {
  it('groups by client_ip and sorts by count desc', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', started_at: '2026-05-02T12:00:00Z' }),
      row({ client_ip: '2.2.2.2', started_at: '2026-05-03T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', started_at: '2026-05-04T12:00:00Z' }),
    ];
    const out = topIps(rs, 10);
    expect(out[0]).toMatchObject({ ip: '1.1.1.1', count: 3 });
    expect(out[1]).toMatchObject({ ip: '2.2.2.2', count: 1 });
  });

  it('breaks ties by lastSeen desc', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '2.2.2.2', started_at: '2026-05-05T12:00:00Z' }),
    ];
    const out = topIps(rs, 10);
    expect(out[0].ip).toBe('2.2.2.2');
    expect(out[1].ip).toBe('1.1.1.1');
  });

  it('skips rows with no client_ip', () => {
    const rs = [row({ client_ip: undefined }), row({ client_ip: '1.1.1.1' })];
    expect(topIps(rs, 10)).toHaveLength(1);
  });

  it('respects the limit', () => {
    const rs = ['a', 'b', 'c', 'd'].map((ip) => row({ client_ip: ip }));
    expect(topIps(rs, 2)).toHaveLength(2);
  });

  it('updates ISP from a newer row when that newer row has one', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', isp: 'Old ISP', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', isp: 'New ISP', started_at: '2026-05-02T12:00:00Z' }),
    ];
    expect(topIps(rs, 1)[0].isp).toBe('New ISP');
  });

  it('keeps last known ISP when a newer row has undefined isp', () => {
    const rs = [
      row({ client_ip: '1.1.1.1', isp: 'Comcast', started_at: '2026-05-01T12:00:00Z' }),
      row({ client_ip: '1.1.1.1', isp: undefined, started_at: '2026-05-02T12:00:00Z' }),
    ];
    expect(topIps(rs, 1)[0].isp).toBe('Comcast');
  });
});
