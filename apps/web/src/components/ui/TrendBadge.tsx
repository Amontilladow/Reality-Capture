// A small "up 12%" / "down 4%" chip for a KPI. Its colour says whether the
// move is good or bad for that figure (risk falling is good, completion
// falling is bad), and the words say the direction, so colour is never the
// only signal.
export function TrendBadge({ pct, goodWhen, period }: {
  /** Change in percent; null or 0 shows "No change". */
  pct: number | null;
  goodWhen: 'up' | 'down';
  /** e.g. "over 7 days". */
  period?: string;
}) {
  const rounded = pct === null ? 0 : Math.round(pct);
  if (rounded === 0) {
    return <span className="badge bg-base-700 text-ink-300 text-xs">No change{period ? ` ${period}` : ''}</span>;
  }
  const up = rounded > 0;
  const good = up === (goodWhen === 'up');
  return (
    <span className={`badge text-xs inline-flex items-center gap-2 ${good ? 'bg-ok/15 text-ok' : 'bg-danger/15 text-danger'}`}>
      <svg aria-hidden="true" viewBox="0 0 12 12" className={`w-3 h-3 ${up ? '' : 'rotate-180'}`} fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M6 10V2M2.5 5.5L6 2l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {up ? 'Up' : 'Down'} {Math.abs(rounded)}%{period ? ` ${period}` : ''}
    </span>
  );
}
