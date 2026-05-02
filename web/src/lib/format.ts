// Shared number-formatting helpers used by the gauge and the chart so both
// surfaces format Mbps the same way.

/** Mbps with sensible precision regardless of magnitude. */
export function formatMbps(n: number): string {
  if (!isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(0);
  if (n >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

/** Scale-axis labels: compresses 1000+ to k-suffixed strings ("1k", "2.5k"). */
export function formatScale(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return Math.round(n).toString();
}
