import { formatMbps } from '../lib/format';

type Variant = {
  label: string;
  accent: string;
  glow: string;
};

const DOWN: Variant = {
  label: 'Download',
  accent: '#38bdf8',
  glow: 'rgba(56, 189, 248, 0.35)',
};
const UP: Variant = {
  label: 'Upload',
  accent: '#a78bfa',
  glow: 'rgba(167, 139, 250, 0.35)',
};

function Card({ variant, value }: { variant: Variant; value: number }) {
  return (
    <div
      className="rounded-lg p-4 flex flex-col gap-2 min-w-0"
      style={{
        background: 'rgba(15, 23, 42, 0.5)',
        border: '1px solid rgba(56, 189, 248, 0.18)',
        borderLeft: `3px solid ${variant.accent}`,
      }}
    >
      <span
        className="text-[10px] font-semibold uppercase"
        style={{ color: variant.accent, letterSpacing: '0.18em' }}
      >
        {variant.label}
      </span>
      <span className="flex items-baseline gap-1.5">
        <span
          className="text-4xl md:text-5xl font-semibold leading-none tabular-nums"
          style={{
            fontFamily: 'ui-monospace, Menlo, monospace',
            color: '#e2e8f0',
            textShadow: `0 0 12px ${variant.glow}`,
          }}
        >
          {formatMbps(value)}
        </span>
        <span className="text-xs text-slate-500">Mbps</span>
      </span>
    </div>
  );
}

export default function SpeedSummary({
  download,
  upload,
}: {
  download: number;
  upload: number;
}) {
  return (
    <div
      className="rounded-xl p-4 border border-slate-800"
      style={{ background: 'radial-gradient(ellipse at top, #0c1629 0%, #050912 80%)' }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Card variant={DOWN} value={download} />
        <Card variant={UP} value={upload} />
      </div>
    </div>
  );
}
