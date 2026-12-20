// One shared KPI tile for the Projects dashboard, the Reports page's dense
// per-section stat rows, and the per-project dashboard's Issues/BIM tiles.
// 'lg' is the dashboard's spacious row; 'sm' (default) Reports' dense rows.
//
// danger/warn/ok carry real status meaning and color the number plus a
// small dot beside the label (status is never color alone: the label names
// it). teal/orange are accents for a neutral figure. A tile with no tone,
// or a zero value, stays ink; a grid of tiles should be quiet until a
// number needs attention. No top bar or wash: the figure is the hierarchy.
export function StatTile({
  label,
  value,
  tone,
  size = 'sm',
}: {
  label: string;
  value: number;
  tone?: 'danger' | 'warn' | 'ok' | 'teal' | 'orange';
  size?: 'sm' | 'lg';
}) {
  // Number(): counts can arrive from the API as strings.
  const n = Number(value) || 0;
  const active = tone !== undefined && n > 0;
  const toneClasses: Record<'danger' | 'warn' | 'ok' | 'teal' | 'orange', { text: string; dot: string }> = {
    danger: { text: 'text-danger', dot: 'bg-danger' },
    warn: { text: 'text-warn', dot: 'bg-warn' },
    ok: { text: 'text-ok', dot: 'bg-ok' },
    teal: { text: 'text-teal', dot: 'bg-teal' },
    orange: { text: 'text-orange', dot: 'bg-orange' },
  };
  const resolved = active ? toneClasses[tone] : { text: 'text-ink-100', dot: '' };
  return (
    <div className={`panel text-left min-w-0 ${size === 'lg' ? 'px-6 py-4' : 'px-4 py-4'}`}>
      {/* A long label wraps to a second line instead of being cut ("Revision
          activity (7d)"); every label keeps room for two lines, so the
          figures in a row of tiles still line up. */}
      <div className="flex items-start gap-2 min-h-8 text-xs font-medium text-ink-500">
        {resolved.dot && <span aria-hidden="true" className="flex h-4 shrink-0 items-center"><span className={`w-1.5 h-1.5 rounded-full ${resolved.dot}`} /></span>}
        <span className="leading-4 break-words">{label}</span>
      </div>
      <div className={`${size === 'lg' ? 'text-4xl mt-2' : 'text-2xl mt-2'} font-display font-bold tracking-tight ${resolved.text}`}>
        {n.toLocaleString()}
      </div>
    </div>
  );
}
