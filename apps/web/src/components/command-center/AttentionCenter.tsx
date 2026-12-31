import { Loading } from '../ui/AnimatedIcon';
import { forwardRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getPriorities, type AttentionClass, type AttentionItem, type CommandCenterSummary, type RankedItem } from '../../lib/api/workspace.api';
import { recordHref, RECORD_LABEL, dueLabel } from '../../lib/record-links';
import { meKeys } from '../../lib/query-keys';
import { StatusBadge } from '../ui/Badge';
import { Listbox } from '../ui/Listbox';

const CLASS_BAR: Record<AttentionClass, string> = { critical: 'bg-signal', overdue: 'bg-danger', due_soon: 'bg-warn', pending: 'bg-ink-100/20', info: 'bg-ink-100/10' };
const COLLAPSED = 5;
const MINE_LIMIT = 50; // the most the API returns

export type AttentionFilter = 'all' | 'overdue' | 'mine';

interface Row {
  key: string;
  type: string;
  typeLabel: string;
  href: string | null;
  reference: string | null;
  title: string;
  detail: string | null;
  bar: AttentionClass;
  due: string;
  overdue: boolean;
}

// The one list on the Overview: everything on the project that needs
// someone, most urgent first (critical, overdue, due soon, pending, for
// information). "Mine" is the caller's own ranked work on this project,
// including their private tasks, so nothing is listed in two places.
export const AttentionCenter = forwardRef<HTMLElement, {
  projectId: string;
  data?: CommandCenterSummary;
  isLoading: boolean;
  isError: boolean;
  filter: AttentionFilter;
  onFilter: (f: AttentionFilter) => void;
  hour12?: boolean;
}>(function AttentionCenter({ projectId, data, isLoading, isError, filter, onFilter, hour12 }, ref) {
  const [type, setType] = useState('all');
  const [expanded, setExpanded] = useState(false);
  const mineQuery = useQuery({ queryKey: meKeys.priorities(projectId), queryFn: () => getPriorities(projectId, MINE_LIMIT) });
  const mine = mineQuery.data;

  const loading = filter === 'mine' ? mineQuery.isLoading : isLoading;
  const failed = filter === 'mine' ? mineQuery.isError : isError;
  const all: Row[] = filter === 'mine'
    ? (mine?.items ?? []).map((i) => mineRow(i, mine!.today, hour12))
    : (data?.attention.items ?? [])
        .filter((a) => filter === 'all' || (a.dueDate !== null && a.dueDate < data!.today))
        .map((a) => projectRow(a, projectId, data!.today));
  const types = [...new Map(all.map((r) => [r.type, r.typeLabel]))];
  const rows = expanded && type !== 'all' ? all.filter((r) => r.type === type) : all;
  const visible = expanded ? rows : rows.slice(0, COLLAPSED);
  const total = filter === 'mine' ? mine?.total : filter === 'overdue' ? data?.kpis.overdueItems : data?.attention.total;

  const pick = (f: AttentionFilter) => { onFilter(f); setExpanded(false); setType('all'); };
  const segments: { key: AttentionFilter; label: string; n?: number }[] = [
    { key: 'all', label: 'All', n: data?.attention.total },
    { key: 'overdue', label: 'Overdue', n: data?.kpis.overdueItems },
    { key: 'mine', label: 'Mine', n: mine?.total },
  ];

  return (
    <section ref={ref} id="attention" className="panel overflow-hidden scroll-mt-24" aria-labelledby="attention-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-4 sm:pt-6">
        <h2 id="attention-title" className="text-lg font-display font-bold tracking-tight text-ink-100">Needs attention</h2>
        <div role="group" aria-label="Show" className="inline-flex rounded-full border border-ink-100/15">
          {segments.map((s) => (
            <button key={s.key} type="button" aria-pressed={filter === s.key} onClick={() => pick(s.key)}
              className={`h-10 px-4 rounded-full text-sm font-medium tabular-nums transition-colors ${filter === s.key ? 'bg-ink-100 text-base-950' : 'text-ink-300 hover:text-ink-100'}`}>
              {s.label}{s.n !== undefined && ` ${s.n}`}
            </button>
          ))}
        </div>
      </div>
      {expanded && types.length > 1 && (
        <div className="px-6 pb-4">
          <Listbox value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by record type" className="field-input !h-10 !w-auto">
            <option value="all">All record types</option>
            {types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Listbox>
        </div>
      )}
      {loading && <div className="px-6 pb-6"><Loading /></div>}
      {failed && <p className="px-6 pb-6 text-sm text-danger">Couldn't load this list. Reload the page to try again.</p>}
      {!loading && !failed && rows.length === 0 && <p className="px-6 pb-6 text-sm text-ink-500">{EMPTY[filter]}</p>}
      <ul>{visible.map((r) => <AttentionRow key={r.key} r={r} />)}</ul>
      {all.length > COLLAPSED && (
        <button type="button" onClick={() => { setExpanded((e) => !e); setType('all'); }} className="w-full h-12 border-t border-ink-100/10 text-sm font-medium text-blueprint hover:bg-ink-100/5">
          {expanded ? 'Show fewer' : `Show all ${all.length}`}
        </button>
      )}
      {expanded && total !== undefined && total > all.length && (
        <p className="px-6 pb-4 text-xs text-ink-500">Showing the {all.length} most urgent of {total}. Open the record's own page for the rest.</p>
      )}
    </section>
  );
});

const EMPTY: Record<AttentionFilter, string> = {
  all: 'Nothing on this project needs attention right now.',
  overdue: 'Nothing is overdue.',
  mine: 'Nothing is assigned to you or waiting on you.',
};

function AttentionRow({ r }: { r: Row }) {
  return (
    <li className="relative flex items-start justify-between gap-4 px-6 py-4 border-t border-ink-100/10 hover:bg-ink-100/5">
      <span aria-hidden="true" className={`absolute left-0 inset-y-0 w-1 ${CLASS_BAR[r.bar]}`} />
      <div className="min-w-0">
        {r.href ? (
          // The link covers the row, so the whole row opens the record.
          <Link to={r.href} className="block text-base font-semibold text-ink-100 line-clamp-2 break-words after:absolute after:inset-0">{r.title}</Link>
        ) : (
          <span className="block text-base font-semibold text-ink-100 line-clamp-2 break-words">{r.title}</span>
        )}
        <p className="flex flex-wrap gap-x-4 text-sm text-ink-300">
          <span className="tabular-nums">{r.reference ?? r.typeLabel}</span>
          {r.detail && <span>{r.detail}</span>}
        </p>
      </div>
      <div className="shrink-0 flex flex-col items-end gap-2 text-sm tabular-nums">
        <span className={r.overdue ? 'font-semibold text-danger' : 'text-ink-300'}>{r.due}</span>
        {r.bar === 'critical' && <StatusBadge tone="critical" label="Critical" />}
      </div>
    </li>
  );
}

function projectRow(a: AttentionItem, projectId: string, today: string): Row {
  const typeKey = a.type === 'drawing' && a.recordType && a.recordType !== 'SITE_DRAWING' ? 'document' : a.type;
  return {
    key: a.key,
    type: typeKey,
    typeLabel: RECORD_LABEL[typeKey],
    href: recordHref(a.type, projectId, a.id, a.recordType),
    reference: a.reference,
    title: a.title,
    // Nobody is assigned to a drawing, so say what it is waiting for instead.
    detail: a.type === 'drawing' ? a.label : a.responsible ?? 'Unassigned',
    bar: a.class,
    due: a.dueDate ? shortDue(a.dueDate, today) : a.since ? `${elapsed(a.since)} ${a.class === 'info' ? 'ago' : 'waiting'}` : 'No due date',
    overdue: a.dueDate !== null && a.dueDate < today,
  };
}

const RELATION: Partial<Record<RankedItem['relation'], string>> = { awaiting_review: 'Waiting for your review', awaiting_response: 'Waiting for your answer' };

function mineRow(i: RankedItem, today: string, hour12?: boolean): Row {
  const overdue = i.dueState === 'overdue';
  return {
    key: `${i.source}:${i.id}`,
    type: i.source,
    typeLabel: RECORD_LABEL[i.source],
    href: recordHref(i.source, i.projectId, i.id, i.recordType),
    reference: i.reference,
    title: i.title,
    detail: RELATION[i.relation] ?? null,
    bar: i.priority === 'critical' ? 'critical' : overdue ? 'overdue' : i.dueState === 'today' || i.dueState === 'tomorrow' ? 'due_soon' : 'pending',
    due: i.dueDate && i.dueTime && !overdue ? dueLabel(i.dueDate, i.dueTime, today, hour12) : i.dueDate ? shortDue(i.dueDate, today) : 'No due date',
    overdue,
  };
}

function shortDue(date: string, today: string) {
  const diff = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return diff < 0 ? `${-diff}d overdue` : dueLabel(date, null, today);
}

function elapsed(iso: string) {
  const mins = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
