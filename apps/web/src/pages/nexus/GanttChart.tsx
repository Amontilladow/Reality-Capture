// A read-only Gantt: baseline, current bar with progress, milestones and dependency lines. The schedule is edited
// in P6; NEXUS shows each imported revision as it is.
import type { NexusActivity, NexusRelationship } from '@engineeringos/types';

const ROW = 24;
const HEAD = 24;
const LABEL = 280;
const day = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000;

export default function GanttChart({ activities, relationships, dayWidth, dataDate }: {
  activities: NexusActivity[]; relationships: NexusRelationship[]; dayWidth: number; dataDate: string | null;
}) {
  const spans = activities.map((a) => {
    const start = a.actualStart ?? a.earlyStart ?? a.plannedStart;
    const finish = a.actualFinish ?? a.earlyFinish ?? a.plannedFinish;
    return { a, start: start ? day(start) : null, finish: finish ? day(finish) + 1 : null };
  });
  const all = activities.flatMap((a) => [a.actualStart, a.earlyStart, a.earlyFinish, a.actualFinish, a.baselineStart, a.baselineFinish])
    .filter((d): d is string => !!d).map(day);
  if (!all.length) return null;
  const from = Math.min(...all) - 7;
  const width = (Math.max(...all) - from + 14) * dayWidth;
  const x = (d: number) => (d - from) * dayWidth;
  const height = HEAD + activities.length * ROW;
  const row = new Map(spans.map((s, i) => [s.a.extId, i]));

  const months: Array<{ x: number; label: string }> = [];
  const first = new Date(from * 86_400_000);
  for (let m = 0; m < 600; m++) {
    const at = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + m, 1) / 86_400_000;
    if (x(at) > width) break;
    if (x(at) >= 0) months.push({ x: x(at), label: new Date(at * 86_400_000).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) });
  }
  // Labels are skipped when months are too narrow to hold them.
  const every = Math.max(1, Math.ceil(56 / (30 * dayWidth)));

  return (
    <div className="flex min-w-0 text-xs">
      <div className="shrink-0 border-r border-base-600/60" style={{ width: LABEL }}>
        <div style={{ height: HEAD }} className="font-semibold text-ink-500">Activity</div>
        {activities.map((a) => (
          <div key={a.extId} style={{ height: ROW }} className="flex items-center gap-2 pr-2 whitespace-nowrap overflow-hidden" title={`${a.code} ${a.name}`}>
            <span className={`font-semibold ${a.isCritical ? 'text-danger' : ''}`}>{a.code}</span>
            <span className="text-ink-500 overflow-hidden">{a.name}</span>
          </div>
        ))}
      </div>
      <div tabIndex={0} className="min-w-0 flex-1 overflow-x-auto">
        <svg width={width} height={height} role="img" aria-label="Gantt chart">
          {months.map((m, i) => (
            <g key={m.x}>
              <line x1={m.x} x2={m.x} y1={0} y2={height} className="stroke-base-600" />
              {i % every === 0 && <text x={m.x + 4} y={16} className="fill-ink-500">{m.label}</text>}
            </g>
          ))}
          {relationships.map((r, i) => {
            const p = row.get(r.predExtId);
            const s = row.get(r.succExtId);
            if (p === undefined || s === undefined) return null;
            const from1 = r.type[0] === 'F' ? spans[p].finish : spans[p].start;
            const to = r.type[1] === 'S' ? spans[s].start : spans[s].finish;
            if (from1 === null || to === null) return null;
            const y1 = HEAD + p * ROW + ROW / 2;
            const y2 = HEAD + s * ROW + ROW / 2;
            return <path key={i} d={`M${x(from1)},${y1} H${x(from1) + 4} V${y2} H${x(to)}`} fill="none" className="stroke-ink-500" strokeOpacity={0.5} />;
          })}
          {spans.map(({ a, start, finish }, i) => {
            const y = HEAD + i * ROW;
            const tone = a.actualFinish ? 'fill-ok' : a.isCritical ? 'fill-danger' : a.isNearCritical ? 'fill-warn' : 'fill-blueprint';
            const milestone = a.type.endsWith('milestone');
            return (
              <g key={a.extId}>
                <title>{`${a.code} ${a.name}: ${(a.actualStart ?? a.earlyStart ?? '').slice(0, 10)} to ${(a.actualFinish ?? a.earlyFinish ?? '').slice(0, 10)}, ${a.pct}%`}</title>
                {a.baselineStart && a.baselineFinish && !milestone && (
                  <rect x={x(day(a.baselineStart))} y={y + 18} width={Math.max(2, x(day(a.baselineFinish) + 1) - x(day(a.baselineStart)))} height={4} className="fill-ink-500" opacity={0.6} />
                )}
                {milestone && finish !== null && <path d={`M${x(finish)},${y + 4} l6,8 l-6,8 l-6,-8 z`} className={tone} />}
                {!milestone && start !== null && finish !== null && (
                  <>
                    <rect x={x(start)} y={y + 6} width={Math.max(2, x(finish) - x(start))} height={10} rx={2} className={tone} opacity={0.45} />
                    <rect x={x(start)} y={y + 6} width={(Math.max(2, x(finish) - x(start)) * a.pct) / 100} height={10} rx={2} className={tone} />
                  </>
                )}
              </g>
            );
          })}
          {dataDate && <line x1={x(day(dataDate))} x2={x(day(dataDate))} y1={HEAD} y2={height} className="stroke-signal" strokeWidth={2} strokeDasharray="4 4" />}
        </svg>
      </div>
    </div>
  );
}
