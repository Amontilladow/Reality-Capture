import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MarketingLayout } from '../MarketingLayout';
import { usePageMeta } from '../usePageMeta';
import { MARKETING_PAGES } from '../page-registry';
import {
  STATUS_API_URL, fetchStatus,
  type ComponentState, type DayLevel, type Incident, type IncidentStatus, type StatusComponent, type StatusSummary,
} from '../../lib/api/public-site.api';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/status')!;
const REFRESH_MS = 60_000;

// Public status page, laid out like the status pages of Procore, Autodesk Construction Cloud and Fieldwire: one
// overall banner, open incidents first, then every component with its live state and 90 days of daily uptime, then
// past incidents. Data comes from GET /api/v1/status (probes every 5 minutes plus incidents the M4OS team posts).
// The prerendered copy shows the page frame only; the live data loads in the browser and refreshes every minute.

const STATE: Record<ComponentState, { label: string; dot: string; text: string; banner: string }> = {
  operational: { label: 'Operational', dot: 'bg-ok', text: 'text-ok', banner: 'All systems operational' },
  degraded: { label: 'Degraded performance', dot: 'bg-warn', text: 'text-warn', banner: 'Some systems are slower than usual' },
  partial_outage: { label: 'Partial outage', dot: 'bg-high', text: 'text-high', banner: 'Some systems are partly unavailable' },
  major_outage: { label: 'Major outage', dot: 'bg-danger', text: 'text-danger', banner: 'Some systems are unavailable' },
  maintenance: { label: 'Under maintenance', dot: 'bg-blueprint', text: 'text-blueprint', banner: 'Scheduled maintenance in progress' },
  unknown: { label: 'No recent data', dot: 'bg-ink-500', text: 'text-ink-500', banner: 'Status checks are starting' },
};

const BAR: Record<DayLevel, string> = {
  none: 'bg-ink-500/25',
  ok: 'bg-ok',
  maintenance: 'bg-blueprint',
  minor: 'bg-warn',
  major: 'bg-high',
  critical: 'bg-danger',
};

const STATUS_LABEL: Record<IncidentStatus, string> = {
  investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved',
  scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed',
};
const IMPACT_LABEL = { minor: 'Minor', major: 'Major', critical: 'Critical', maintenance: 'Maintenance' } as const;
const IMPACT_TONE = { minor: 'text-warn border-warn/40', major: 'text-high border-high/40', critical: 'text-danger border-danger/40', maintenance: 'text-blueprint border-blueprint/40' } as const;

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const pct = (v: number | null) => (v === null ? 'No data yet' : `${(Math.floor(v * 10000) / 100).toFixed(2)}% uptime`);

function minutesAgo(iso: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 1) return 'just now';
  if (m === 1) return '1 minute ago';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h === 1 ? '1 hour ago' : `${h} hours ago`;
}

function StateIcon({ state }: { state: ComponentState }) {
  const ok = state === 'operational';
  return (
    <span aria-hidden="true" className={`grid place-items-center w-11 h-11 rounded-full shrink-0 ${STATE[state].dot} text-base-950`}>
      <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        {ok ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : state === 'unknown' ? <path d="M12 7v6M12 17v.01" /> : <path d="M12 7v6M12 17v.01" />}
      </svg>
    </span>
  );
}

function Banner({ data, error, loading, now }: { data: StatusSummary | null; error: boolean; loading: boolean; now: number }) {
  if (loading && !data) {
    return (
      <div className="panel p-6 flex items-center gap-4" role="status">
        <span aria-hidden="true" className="w-11 h-11 rounded-full bg-ink-500/25 motion-safe:animate-pulse" />
        <p className="text-lg font-bold">Checking live status…</p>
      </div>
    );
  }
  if (error && !data) {
    return (
      <div className="panel p-6 flex items-start gap-4 border-danger/40" role="alert">
        <StateIcon state="major_outage" />
        <div>
          <p className="text-lg font-bold text-ink-100">We can’t reach the M4OS service right now</p>
          <p className="text-sm text-ink-300 mt-2">This page could not load the live status. The platform may be unavailable, or your connection may be down. We try again every minute.</p>
        </div>
      </div>
    );
  }
  if (!data) return null;
  const s = STATE[data.overall];
  return (
    <div className="panel p-6 flex items-center gap-4" role="status" aria-live="polite">
      <StateIcon state={data.overall} />
      <div className="min-w-0">
        <p className={`text-xl sm:text-2xl font-extrabold tracking-tight ${data.overall === 'operational' ? 'text-ink-100' : s.text}`}>{s.banner}</p>
        <p className="text-sm text-ink-500 mt-2">Updated {minutesAgo(data.generatedAt, now)} · refreshes every minute</p>
      </div>
    </div>
  );
}

function IncidentCard({ incident, open }: { incident: Incident; open: boolean }) {
  return (
    <article className={`panel p-6 sm:p-6 space-y-4 ${open ? 'border-warn/40' : ''}`} aria-label={incident.title}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center h-7 px-4 rounded-full border text-xs font-bold uppercase tracking-wider ${IMPACT_TONE[incident.impact]}`}>
          {IMPACT_LABEL[incident.impact]}
        </span>
        <span className="text-xs font-semibold text-ink-300">{STATUS_LABEL[incident.status]}</span>
      </div>
      <h3 className="text-lg font-bold text-ink-100">{incident.title}</h3>
      <ol className="space-y-4 border-l border-ink-100/10 pl-4">
        {incident.updates.map((u) => (
          <li key={u.id} className="relative">
            <span aria-hidden="true" className="absolute -left-[1.3rem] top-1.5 w-2 h-2 rounded-full bg-ink-500" />
            <p className="text-sm text-ink-100"><span className="font-bold">{STATUS_LABEL[u.status]}</span> · {u.message}</p>
            <p className="text-xs text-ink-500 mt-2 tabular-nums">{fmtDateTime(u.createdAt)}</p>
          </li>
        ))}
      </ol>
    </article>
  );
}

function UptimeBars({ component }: { component: StatusComponent }) {
  const days = component.days;
  return (
    <div>
      {/* 90 days from a small tablet up, the last 30 on a phone so each day stays visible. */}
      <div className="flex gap-px h-9 items-stretch" aria-hidden="true">
        {days.map((d, i) => (
          <span
            key={d.date}
            title={`${fmtDay(d.date)}: ${pct(d.uptime)}${d.incidents.length ? `. ${d.incidents.join('; ')}` : ''}`}
            className={`flex-1 min-w-0 rounded-[2px] ${BAR[d.level]} ${i < days.length - 30 ? 'hidden sm:block' : ''}`}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-ink-500">
        <span><span className="sm:hidden">30 days ago</span><span className="hidden sm:inline">90 days ago</span></span>
        <span className="text-ink-300 font-semibold tabular-nums">{component.uptime90 === null ? 'No data yet' : pct(component.uptime90)}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function ComponentRow({ c }: { c: StatusComponent }) {
  const s = STATE[c.state];
  const badDays = c.days.filter((d) => d.level !== 'ok' && d.level !== 'none').length;
  return (
    <li className="py-6 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-4">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-ink-100">{c.name}</h3>
          <p className="text-sm text-ink-500">{c.description}</p>
        </div>
        <span className={`inline-flex items-center gap-2 text-sm font-semibold ${s.text}`}>
          <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${s.dot}`} />
          {s.label}
        </span>
      </div>
      <UptimeBars component={c} />
      <p className="sr-only">
        {c.name}: {s.label}. {c.uptime90 === null ? 'No uptime data yet.' : `${pct(c.uptime90)} over the last 90 days, ${badDays} ${badDays === 1 ? 'day' : 'days'} with problems.`}
      </p>
    </li>
  );
}

function Legend() {
  const items: [DayLevel, string][] = [['ok', 'No problems'], ['minor', 'Minor'], ['major', 'Partial outage'], ['critical', 'Major outage'], ['maintenance', 'Maintenance'], ['none', 'No data']];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink-500" aria-label="Bar colours">
      {items.map(([l, label]) => (
        <li key={l} className="inline-flex items-center gap-2"><span aria-hidden="true" className={`w-3 h-3 rounded-[2px] ${BAR[l]}`} />{label}</li>
      ))}
    </ul>
  );
}

function PastIncidents({ incidents }: { incidents: Incident[] }) {
  if (incidents.length === 0) {
    return <p className="panel p-6 text-sm text-ink-300">No incidents reported in the last 90 days.</p>;
  }
  return <div className="space-y-4">{incidents.map((i) => <IncidentCard key={i.id} incident={i} open={false} />)}</div>;
}

export default function StatusPage() {
  usePageMeta(PAGE);
  const [data, setData] = useState<StatusSummary | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const d = await fetchStatus(signal);
      setData(d);
      setError(false);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(true);
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { ctrl.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  const scheduled = data?.activeIncidents.filter((i) => i.status === 'scheduled') ?? [];
  const active = data?.activeIncidents.filter((i) => i.status !== 'scheduled') ?? [];

  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Status</li>
        </ol>
      </nav>

      <header className="pt-2">
        <p className="eyebrow">Platform status</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight">M4OS system status</h1>
        <p className="mt-4 text-base sm:text-lg text-ink-300 leading-relaxed max-w-measure">
          Live health of every part of the platform, checked every 5 minutes, with 90 days of daily uptime and every incident the M4OS team has reported.
        </p>
      </header>

      <Banner data={data} error={error} loading={loading} now={now} />

      {active.length > 0 && (
        <section aria-labelledby="active-h" className="space-y-4">
          <h2 id="active-h" className="text-2xl font-bold tracking-tight">Open incidents</h2>
          {active.map((i) => <IncidentCard key={i.id} incident={i} open />)}
        </section>
      )}
      {scheduled.length > 0 && (
        <section aria-labelledby="scheduled-h" className="space-y-4">
          <h2 id="scheduled-h" className="text-2xl font-bold tracking-tight">Scheduled maintenance</h2>
          {scheduled.map((i) => <IncidentCard key={i.id} incident={i} open={false} />)}
        </section>
      )}

      <section aria-labelledby="components-h" className="panel p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <h2 id="components-h" className="text-2xl font-bold tracking-tight">Components</h2>
          <Legend />
        </div>
        {data ? (
          <ul className="divide-y divide-ink-100/10">{data.components.map((c) => <ComponentRow key={c.key} c={c} />)}</ul>
        ) : (
          <ul className="space-y-6" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="space-y-4">
                <div className="h-4 w-48 rounded bg-ink-500/20" />
                <div className="h-9 rounded bg-ink-500/15 motion-safe:animate-pulse" />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="past-h" className="space-y-4">
        <h2 id="past-h" className="text-2xl font-bold tracking-tight">Past incidents</h2>
        {data ? <PastIncidents incidents={data.pastIncidents} /> : <p className="panel p-6 text-sm text-ink-500">Loading…</p>}
      </section>

      <section aria-labelledby="about-h" className="panel p-6 sm:p-8 grid gap-6 lg:grid-cols-3 text-sm text-ink-300 leading-relaxed">
        <div>
          <h2 id="about-h" className="text-lg font-bold text-ink-100 mb-2">How this page works</h2>
          <p>
            The platform checks each component every {data?.intervalMinutes ?? 5} minutes. A single failed check shows as degraded, two in a row as an
            outage. Days are in UTC{data?.monitoringSince ? `, and checks began on ${fmtDateTime(data.monitoringSince)}` : ''}.
          </p>
        </div>
        <div>
          <h2 className="text-lg font-bold text-ink-100 mb-2">For developers</h2>
          <p>
            The same data is available as JSON at <code className="text-ink-100 [overflow-wrap:anywhere]">{STATUS_API_URL.startsWith('http') ? STATUS_API_URL : 'https://api.m4os.com/api/v1/status'}</code>.
            See the <Link to="/developers" className="underline hover:text-ink-100">developer docs</Link> for the Public API and webhooks.
          </p>
        </div>
        <div>
          <h2 className="text-lg font-bold text-ink-100 mb-2">Need help?</h2>
          <p>
            If something is not working for you and it is not listed here, email <a href="mailto:mail@m4os.com" className="underline hover:text-ink-100">mail@m4os.com</a> or use{' '}
            <a href="/#contact" className="underline hover:text-ink-100">the contact form</a>.
          </p>
        </div>
      </section>
    </MarketingLayout>
  );
}
