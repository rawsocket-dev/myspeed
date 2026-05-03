// Admin auth helpers. Stores the bearer token in localStorage and
// provides a fetch wrapper that attaches `Authorization: Bearer <token>`
// when a token is present. authedFetch is a no-op (delegates to plain
// fetch) when no token is set, so it's safe to substitute for fetch
// anywhere in the read path.

const KEY = 'speedtest:admin-token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setToken(t: string): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    // Storage unavailable (e.g., disabled cookies / quota). Best-effort.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Same rationale as setToken.
  }
}

export function authedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const token = getToken();
  if (!token) return fetch(input, init);
  const headers = new Headers(init?.headers);
  if (!headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
}
