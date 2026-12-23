import { useId, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useElementWidth } from '../../lib/hooks/use-element-width';

// A line-and-area chart for one figure over time (23 Dec 2026 dashboard
// review, after the "hover insight" chart pattern): the line draws in once,
// a soft area sits under it, and a guide line with a tooltip follows the
// pointer, a finger, or the arrow keys once the chart has focus. The value
// axis starts at zero so a small wobble doesn't read as a cliff. Colours
// come from tokens only, so it works in light and dark.

export interface TrendPoint {
  date: string;
  value: number;
}

const HEIGHT = 160;
const PAD_TOP = 12;
const PAD_BOTTOM = 22;
const PAD_LEFT = 28;
const PAD_RIGHT = 8;

function niceCeil(max: number): number {
  if (max <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((c) => c >= max) ?? max;
}

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export function TrendAreaChart({ title, unit, points, format = (v) => String(Math.round(v * 10) / 10) }: {
  title: string;
  /** What the value is, for the description ("risk score"). */
  unit: string;
  points: TrendPoint[];
  format?: (v: number) => string;
}) {
  const id = useId();
  const [ref, width] = useElementWidth<HTMLDivElement>(480);
  const [active, setActive] = useState<number | null>(null);
  const data = points.map((p) => ({ ...p, value: Number(p.value) || 0 }));

  if (data.length < 2) {
    return (
      <div ref={ref} className="h-40 flex items-center justify-center text-sm text-ink-500 text-center px-4">
        Not enough history yet. The trend appears once there are two days of readings.
      </div>
    );
  }

  const ceil = niceCeil(Math.max(...data.map((d) => d.value)));
  const plotW = Math.max(40, width - PAD_LEFT - PAD_RIGHT);
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const x = (i: number) => PAD_LEFT + (i / (data.length - 1)) * plotW;
  const y = (v: number) => PAD_TOP + plotH - (v / ceil) * plotH;
  const line = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(data.length - 1).toFixed(1)},${PAD_TOP + plotH} L${PAD_LEFT},${PAD_TOP + plotH} Z`;
  const ticks = [0, ceil / 2, ceil];
  // First, middle and last dates on the axis; more would crowd a phone.
  const dateTicks = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];

  const pick = (clientX: number, el: Element) => {
    const left = el.getBoundingClientRect().left;
    const i = Math.round(((clientX - left - PAD_LEFT) / plotW) * (data.length - 1));
    setActive(Math.max(0, Math.min(data.length - 1, i)));
  };
  const onPointer = (e: PointerEvent<HTMLDivElement>) => pick(e.clientX, e.currentTarget);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      setActive((cur) => Math.max(0, Math.min(data.length - 1, (cur ?? data.length - 1) + (cur === null ? 0 : step))));
    } else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(data.length - 1); }
    else if (e.key === 'Escape') setActive(null);
  };

  const a = active === null ? null : data[active];
  const tipLeft = active === null ? 0 : Math.min(Math.max(x(active), 60), width - 60);
  const desc = `${title}, ${data.length} readings from ${dayLabel(data[0].date)} to ${dayLabel(data[data.length - 1].date)}: `
    + `${format(data[0].value)} to ${format(data[data.length - 1].value)} ${unit}.`;

  return (
    <div
      ref={ref}
      className="relative w-full select-none touch-pan-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blueprint/60 rounded-lg"
      tabIndex={0}
      role="group"
      aria-label={`${title}. Use the left and right arrow keys to read each day.`}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null); }}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} role="img" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} className="block overflow-visible">
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{desc}</desc>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD_LEFT} x2={PAD_LEFT + plotW} y1={y(t)} y2={y(t)} strokeWidth={t === 0 ? 1 : 0.8} className={t === 0 ? 'stroke-ink-100/25' : 'stroke-ink-100/[0.08]'} />
            <text x={PAD_LEFT - 6} y={y(t)} textAnchor="end" dominantBaseline="central" className="fill-ink-500 text-axis tabular-nums">{format(t)}</text>
          </g>
        ))}
        {dateTicks.map((i) => (
          <text key={i} x={x(i)} y={HEIGHT - 4} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} className="fill-ink-500 text-axis">
            {dayLabel(data[i].date)}
          </text>
        ))}
        <path d={area} className="fill-teal opacity-10 fade-in" />
        <path d={line} pathLength={1} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="stroke-teal draw-in" />
        {a && active !== null && (
          <g aria-hidden="true">
            <line x1={x(active)} x2={x(active)} y1={PAD_TOP} y2={PAD_TOP + plotH} strokeDasharray="3 3" className="stroke-ink-300" />
            <circle cx={x(active)} cy={y(a.value)} r={4.5} strokeWidth={2} className="fill-base-800 stroke-teal" />
          </g>
        )}
        {!a && <circle cx={x(data.length - 1)} cy={y(data[data.length - 1].value)} r={3.5} className="fill-teal fade-in" />}
      </svg>
      {a && (
        <div
          role="status"
          className="pointer-events-none absolute top-0 -translate-x-1/2 -translate-y-full panel !bg-base-800 px-2 py-2 text-xs whitespace-nowrap shadow-lg"
          style={{ left: tipLeft }}
        >
          <span className="text-ink-500">{dayLabel(a.date)}</span>{' '}
          <span className="font-semibold tabular-nums text-ink-100">{format(a.value)}</span>
        </div>
      )}
    </div>
  );
}
