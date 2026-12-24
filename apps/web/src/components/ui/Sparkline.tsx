import { useId } from 'react';

// A small trend line for a KPI tile or card: drawn left to right once, with
// a faint area under it and a dot on the latest value. Scaled to its own
// min and max, so it shows the shape of the movement, not its size; the
// figure beside it carries the size. Decorative unless `label` is given.
export function Sparkline({ values, label, tone = 'teal', className = '' }: {
  values: number[];
  /** Spoken description, e.g. "Risk index, last 30 days: 12 to 9". Omit when the figure beside it already says it. */
  label?: string;
  tone?: 'teal' | 'danger' | 'ok';
  className?: string;
}) {
  const id = useId();
  const points = values.filter((v) => Number.isFinite(v));
  if (points.length < 2) return null;
  const W = 120;
  const H = 32;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - 3 - ((v - min) / span) * (H - 6);
  const line = points.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const stroke = { teal: 'stroke-teal', danger: 'stroke-danger', ok: 'stroke-ok' }[tone];
  const fill = { teal: 'fill-teal', danger: 'fill-danger', ok: 'fill-ok' }[tone];
  // The area's tint is in its colour, not an opacity class: fade-in ends at
  // opacity 1 and would override one.
  const areaFill = { teal: 'fill-teal/10', danger: 'fill-danger/10', ok: 'fill-ok/10' }[tone];
  const last = points[points.length - 1];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`block w-full h-8 overflow-visible ${className}`}
      {...(label ? { role: 'img', 'aria-labelledby': `${id}-t` } : { 'aria-hidden': true })}
    >
      {label && <title id={`${id}-t`}>{label}</title>}
      <path d={area} className={`${areaFill} fade-in`} />
      <path d={line} pathLength={1} fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className={`${stroke} draw-in`} />
      <circle cx={W} cy={y(last)} r={2.5} className={`${fill} fade-in`} />
    </svg>
  );
}
