import { useInViewOnce } from '../../lib/hooks/use-count-up';
import { AnimatedNumber } from './AnimatedNumber';

// One shared KPI tile for the Projects dashboard, the Reports page's dense
// per-section stat rows, the per-project dashboard's Issues/BIM tiles, the
// Issues list's count row and the Workforce figures.
// 'lg' is the dashboard's spacious row; 'sm' (default) Reports' dense rows;
// 'compact' a single-line label for a row of six counts on a phone.
//
// danger/warn/ok carry real status meaning and color the number plus a
// small dot beside the label (status is never color alone: the label names
// it). teal/orange/blueprint are accents for a neutral figure. A tile with
// no tone, or a zero number, stays ink. A string value (a formatted time or
// ratio) is shown as given; a grid of tiles should be quiet until a
// number needs attention. No top bar or wash: the figure is the hierarchy.
// A whole-number figure rolls up when the tile first scrolls into view and
// again when it changes (AnimatedNumber; still under reduced motion).
type StatTileTone = 'danger' | 'warn' | 'ok' | 'teal' | 'orange' | 'blueprint';

const TONE_CLASSES: Record<StatTileTone, { text: string; dot: string }> = {
  danger: { text: 'text-danger', dot: 'bg-danger' },
  warn: { text: 'text-warn', dot: 'bg-warn' },
  ok: { text: 'text-ok', dot: 'bg-ok' },
  teal: { text: 'text-teal', dot: 'bg-teal' },
  orange: { text: 'text-orange', dot: 'bg-orange' },
  blueprint: { text: 'text-blueprint', dot: 'bg-blueprint' },
};

// Counts can arrive from the API as numeric strings; those count as numbers.
// Any other string (a formatted time or ratio) is shown as given.
function asCount(value: number | string): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  return value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}

export function StatTile({
  label,
  value,
  tone,
  size = 'sm',
  suffix,
}: {
  label: string;
  value: number | string;
  tone?: StatTileTone;
  size?: 'compact' | 'sm' | 'lg';
  suffix?: string;
}) {
  const n = asCount(value);
  const active = tone !== undefined && (n === null || n > 0);
  const resolved = active ? TONE_CLASSES[tone] : { text: 'text-ink-100', dot: '' };
  const [ref, seen] = useInViewOnce<HTMLDivElement>();
  const shown = n === null ? <>{value}{suffix}</> : <AnimatedNumber value={seen ? n : 0} suffix={suffix} />;
  if (size === 'compact') {
    return (
      <div ref={ref} className="panel px-4 py-2 min-w-0">
        <div className="text-xs text-ink-500 font-medium whitespace-nowrap truncate">{label}</div>
        <div className={`text-xl font-semibold tabular-nums ${resolved.text}`}>{shown}</div>
      </div>
    );
  }
  return (
    // 'lg' tiles (the Projects dashboard) carry the travelling gold beam.
    <div ref={ref} className={`panel text-left min-w-0 ${size === 'lg' ? 'beam-card px-6 py-4' : 'px-4 py-4'}`}>
      {/* A long label wraps to a second line instead of being cut ("Revision
          activity (7d)"); every label keeps room for two lines, so the
          figures in a row of tiles still line up. */}
      <div className="flex items-start gap-2 min-h-8 text-xs font-medium text-ink-500">
        {resolved.dot && <span aria-hidden="true" className="flex h-4 shrink-0 items-center"><span className={`w-1.5 h-1.5 rounded-full ${resolved.dot}`} /></span>}
        <span className="leading-4 break-words">{label}</span>
      </div>
      <div className={`${size === 'lg' ? 'text-4xl mt-2' : 'text-2xl mt-2'} font-display font-bold tabular-nums tracking-tight ${resolved.text}`}>
        {shown}
      </div>
    </div>
  );
}
