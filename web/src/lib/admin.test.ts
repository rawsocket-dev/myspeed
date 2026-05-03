import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { getToken, setToken, clearToken, authedFetch } from './admin';

describe('token storage', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips a token through localStorage', () => {
    setToken('abc');
    expect(getToken()).toBe('abc');
  });

  it('returns null when no token is set', () => {
    expect(getToken()).toBeNull();
  });

  it('clearToken removes the value', () => {
    setToken('abc');
    clearToken();
    expect(getToken()).toBeNull();
  });
});

describe('authedFetch', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
  });
  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('attaches Bearer when a token is set', async () => {
    setToken('xyz');
    await authedFetch('/foo');
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer xyz');
  });

  it('passes through to plain fetch when no token is set', async () => {
    await authedFetch('/foo');
    const args = fetchSpy.mock.calls[0]!;
    expect(args[1]).toBeUndefined();
  });

  it('does not clobber a caller-supplied Authorization header', async () => {
    setToken('xyz');
    await authedFetch('/foo', { headers: { Authorization: 'Bearer caller' } });
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer caller');
  });

  it('preserves caller-supplied non-Authorization headers', async () => {
    setToken('xyz');
    await authedFetch('/foo', { headers: { 'X-Foo': 'bar' } });
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer xyz');
    expect(headers.get('X-Foo')).toBe('bar');
  });
});
