import { lazy, Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { StatTile } from '../../components/ui/StatTile';
import { StatusBadge, Badge } from '../../components/ui/Badge';
import { Tabs } from '../../components/ui/Tabs';
import { Collapsible } from '../../components/ui/Collapsible';
import { Alert } from '../../components/ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { listFutureUpdates, type FutureUpdate, type FutureUpdateNeed, type FutureUpdateStatus } from '../../lib/api/future-updates.api';
import type { StatusTone } from '../../lib/status-tone';
import { isOnNow, sinceLine } from '../../lib/future-updates';

// About the Developer (owner's spec, 27 Dec 2026) is reviewed here before it has a public address.
const OwnerProfileEditor = lazy(() => import('./OwnerProfileEditor'));
// The personal website at moe.m4os.com (owner's spec, 27 Dec 2026) is previewed here before it has a public address.
const PersonalSitePreview = lazy(() => import('./PersonalSitePreview'));
type View = 'list' | 'about' | 'personal';

// Future updates (owner's name for it, 26 Dec 2026): every feature that is built or scoped but switched off, with
// why it is off and exactly what turning it on takes, so nothing is forgotten. Read-only on purpose: every item
// needs a server setting, a migration, an outside service or a cost, so the page shows the steps, not a switch.
// The list itself lives in apps/api/src/modules/future-updates/future-updates.registry.ts.

const STATUS: Record<FutureUpdateStatus, { label: string; tone: StatusTone }> = {
  held: { label: 'Held', tone: 'warning' },
  off: { label: 'Switched off', tone: 'neutral' },
  not_built: { label: 'Not built yet', tone: 'info' },
};
const NEED_LABEL: Record<FutureUpdateNeed, string> = {
  server_setting: 'Server setting',
  migration: 'Migration',
  outside_setup: 'Outside setup',
  code_change: 'Code change',
  cost: 'Has a cost',
  decision: 'Your decision',
};
type Filter = 'all' | FutureUpdateStatus;

function UpdateCard({ f }: { f: FutureUpdate }) {
  const status = STATUS[f.status];
  const on = isOnNow(f);
  return (
    <article className="panel px-4 sm:px-6 py-4 space-y-4" aria-label={f.name}>
      <div className="flex flex-wrap items-start gap-2">
        <h3 className="flex-1 min-w-[12rem] text-base font-semibold text-ink-100 font-display">{f.name}</h3>
        {on ? <StatusBadge tone="success" label="On now" dot /> : <StatusBadge tone={status.tone} label={status.label} dot />}
      </div>
      <p className="text-sm text-ink-300">{f.summary}</p>
      <p className="text-xs text-ink-500 tabular-nums">{sinceLine(f)}</p>
      <p className="text-sm text-ink-300"><span className="font-semibold text-ink-100">Why it is off: </span>{f.why}</p>
      <div className="flex flex-wrap gap-2" aria-label="What turning it on needs">
        {f.needs.map((n) => (
          <Badge key={n}>{n === 'migration' && f.migrations?.length ? `Migration ${f.migrations.join(', ')}` : NEED_LABEL[n]}</Badge>
        ))}
      </div>
      {f.cost && <p className="text-sm text-ink-300"><span className="font-semibold text-ink-100">Cost: </span>{f.cost}</p>}
      <details className="group rounded-lg bg-base-800/60">
        <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden px-4 py-2 min-h-11 flex items-center gap-2 text-sm font-semibold text-blueprint">
          <span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span>
          How to turn it on ({f.steps.length} {f.steps.length === 1 ? 'step' : 'steps'})
        </summary>
        <ol className="list-decimal pl-10 pr-4 pb-4 space-y-2 text-sm text-ink-300">
          {f.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      </details>
    </article>
  );
}

export default function FutureUpdatesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab');
  const view: View = tab === 'about' ? 'about' : tab === 'personal' ? 'personal' : 'list';
  const list = useQuery({ queryKey: ['platform-future-updates'], queryFn: listFutureUpdates, retry: false });
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const items = useMemo(() => list.data ?? [], [list.data]);
  const waiting = items.filter((f) => !isOnNow(f));
  const turnedOn = items.filter((f) => isOnNow(f));
  const count = (s: FutureUpdateStatus) => waiting.filter((f) => f.status === s).length;
  const q = query.trim().toLowerCase();
  const shown = waiting
    .filter((f) => filter === 'all' || f.status === filter)
    .filter((f) => !q || `${f.name} ${f.summary} ${f.area} ${f.why}`.toLowerCase().includes(q));
  const areas = [...new Set(shown.map((f) => f.area))];

  return (
    <div>
      <PageHeader title="Future updates" subtitle="Features that are built or planned but switched off, why each one is off and what turning it on takes. Only you can see this page." />
      <div className="px-4 sm:px-6 py-6 space-y-6 max-w-5xl">
        {(list.isSuccess || view !== 'list') && (
          <Tabs
            items={[
              { key: 'list', label: 'Switched-off features' },
              { key: 'about', label: 'About the Developer' },
              { key: 'personal', label: 'Personal website' },
            ]}
            active={view}
            onChange={(k) => setParams(k === 'list' ? {} : { tab: k }, { replace: true })}
          />
        )}
        {view === 'personal' && (
          <Suspense fallback={<p className="text-sm text-ink-500">Loading…</p>}>
            <PersonalSitePreview />
          </Suspense>
        )}
        {view === 'about' && (
          <Suspense fallback={<p className="text-sm text-ink-500">Loading…</p>}>
            <OwnerProfileEditor />
          </Suspense>
        )}
        {view === 'list' && list.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
        {view === 'list' && list.isError && <Alert tone="danger">{apiErrorMessage(list.error)}</Alert>}
        {view === 'list' && list.isSuccess && (
          <>
            <div className="stat-grid">
              <StatTile label="Waiting to switch on" value={waiting.length} tone="blueprint" />
              <StatTile label="Held" value={count('held')} tone="warn" />
              <StatTile label="Switched off" value={count('off')} />
              <StatTile label="Not built yet" value={count('not_built')} />
              <StatTile label="Have a cost" value={waiting.filter((f) => f.needs.includes('cost')).length} tone="orange" />
              <StatTile label="On now" value={turnedOn.length} tone="ok" />
            </div>

            <div className="space-y-4">
              <Tabs
                items={[
                  { key: 'all', label: 'All', badge: waiting.length },
                  { key: 'held', label: 'Held', badge: count('held') },
                  { key: 'off', label: 'Switched off', badge: count('off') },
                  { key: 'not_built', label: 'Not built yet', badge: count('not_built') },
                ]}
                active={filter}
                onChange={(k) => setFilter(k as Filter)}
              />
              <input
                type="search"
                className="field-input w-full"
                placeholder="Search features"
                aria-label="Search features"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {shown.length === 0 && <p className="text-sm text-ink-500">Nothing matches.</p>}
            {areas.map((area) => (
              <section key={area} className="space-y-4" aria-label={area}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-500">{area}</h2>
                {shown.filter((f) => f.area === area).map((f) => <UpdateCard key={f.id} f={f} />)}
              </section>
            ))}

            {turnedOn.length > 0 && (
              <Collapsible title="Already switched on" count={turnedOn.length} summary="These are on in this deployment now and can come off this list.">
                <div className="px-4 sm:px-6 pb-4 space-y-4">{turnedOn.map((f) => <UpdateCard key={f.id} f={f} />)}</div>
              </Collapsible>
            )}

            <p className="text-xs text-ink-500">
              Nothing on this page switches a feature on. Each one needs a server setting, a migration, an outside service or a cost, so the steps are shown instead of a switch. The on or off state is read from the server each time the page opens.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
