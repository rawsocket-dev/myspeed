import { useState } from 'react';

export default function ShareLink({ publicId }: { publicId: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/r/${publicId}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Older browsers / non-https: fall back to a prompt.
      window.prompt('Copy this URL:', url);
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-slate-400">Share:</span>
      <button
        onClick={copy}
        className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 font-mono text-xs"
        title="Copy share URL"
      >
        {copied ? 'Copied!' : url}
      </button>
    </div>
  );
}
