import { useState } from 'react';
import { verifyAdmin } from '../../api';

type Props = {
  onLogin: (token: string) => void;
};

export default function AdminLogin({ onLogin }: Props) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await verifyAdmin(token);
      if (res === 'ok') {
        onLogin(token);
        return;
      }
      if (res === 'disabled') {
        setError('Admin is not configured on this server.');
      } else {
        setError('Invalid token.');
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-sm mx-auto p-6 mt-24">
      <h1 className="text-2xl font-semibold mb-4">Admin</h1>
      <form
        onSubmit={onSubmit}
        className="rounded-xl border border-slate-800 p-5 space-y-4"
        style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
      >
        <label className="block text-sm">
          <span className="text-slate-400">Admin token</span>
          <input
            type="password"
            autoComplete="current-password"
            autoFocus
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="mt-1 w-full rounded bg-slate-900 border border-slate-700 px-3 py-2 font-mono text-sm focus:border-sky-500 focus:outline-none"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !token.trim()}
          className="w-full rounded bg-sky-600 hover:bg-sky-500 disabled:bg-slate-700 px-4 py-2 font-semibold"
        >
          {busy ? 'Verifying…' : 'Log in'}
        </button>
        {error && (
          <div className="rounded bg-rose-900/40 border border-rose-700 p-2 text-sm">{error}</div>
        )}
      </form>
    </div>
  );
}
