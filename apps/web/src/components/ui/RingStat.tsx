import { useInViewOnce } from '../../lib/hooks/use-count-up';
import { AnimatedNumber } from './AnimatedNumber';

// A percentage as a ring that fills to its share once, with the figure in
// the middle counting up with it. For a share of a whole (compliance,
// completion), not for a count. null shows an empty ring and a dash.
export function RingStat({ value, label, size = 64 }: {
  value: number | null;
  /** Spoken name, e.g. "Document compliance". */
  label: string;
  size?: number;
}) {
  const pct = value === null ? null : Math.max(0, Math.min(100, Math.round(value)));
  const [ref, seen] = useInViewOnce<HTMLSpanElement>();
  const r = 15.9155; // circumference 100 in a 36 box
  return (
    <span
      ref={ref}
      role="img"
      aria-label={pct === null ? `${label}: not enough data` : `${label}: ${pct}%`}
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true" className="absolute inset-0 w-full h-full -rotate-90">
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.2" className="stroke-base-600" />
        {pct !== null && pct > 0 && (
          <circle
            cx="18" cy="18" r={r} fill="none" strokeWidth="3.2" strokeLinecap="round"
            pathLength={100} strokeDasharray="100" strokeDashoffset={100 - pct}
            className={`${pct >= 80 ? 'stroke-ok' : pct >= 50 ? 'stroke-teal' : 'stroke-warn'} ring-fill`}
          />
        )}
      </svg>
      <span aria-hidden="true" className="text-sm font-semibold tabular-nums text-ink-100">
        {pct === null ? '–' : <AnimatedNumber value={seen ? pct : 0} suffix="%" />}
      </span>
    </span>
  );
}
