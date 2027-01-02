import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { StatTile } from '../../components/ui/StatTile';
import { StatusBadge, Badge } from '../../components/ui/Badge';
import { TabPanel, Tabs } from '../../components/ui/Tabs';
import { Alert } from '../../components/ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { showToast } from '../../store/toast.store';
import type { StatusTone } from '../../lib/status-tone';
import {
  fetchStatus, type ComponentState, type Incident, type IncidentImpact, type IncidentStatus,
} from '../../lib/api/public-site.api';
import {
  addIncidentUpdate, createIncident, deleteIncident, listDemoRequests, listIncidents, updateDemoRequest,
  type DemoRequest, type DemoStatus, type NewIncident,
} from '../../lib/api/website-admin.api';
import { Listbox } from '../../components/ui/Listbox';

// Platform owner > Website: the requests sent from the public "Book a demo" form, and the incidents and
// maintenance notices shown on the public status page. Visible to the Platform Owner only (the API answers 404
// to anyone else). Demo requests arrive here and in the bell; nothing is emailed.

const DEMO_STATUS: Record<DemoStatus, { label: string; tone: StatusTone }> = {
  new: { label: 'New', tone: 'warning' },
  contacted: { label: 'Contacted', tone: 'info' },
  scheduled: { label: 'Demo booked', tone: 'progress' },
  completed: { label: 'Demo done', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};
const INTEREST_LABEL: Record<string, string> = {
  site_drawings: 'Site drawings', documents: 'Documents', issues_rfis: 'Issues and RFIs', qaqc: 'QA/QC', bim: 'BIM',
  reality_capture: 'Reality Capture', progress_reports: 'Progress reports', api: 'API',
};
const COMPONENTS = [
  { key: 'website', name: 'Website' }, { key: 'api', name: 'Application and API' }, { key: 'database', name: 'Project data' },
  { key: 'storage', name: 'File storage' }, { key: 'jobs', name: 'Background processing' }, { key: 'ai', name: 'AI assistant' },
];
const IMPACTS: { value: IncidentImpact; label: string }[] = [
  { value: 'minor', label: 'Minor: slower or some features affected' },
  { value: 'major', label: 'Major: partly unavailable' },
  { value: 'critical', label: 'Critical: unavailable' },
  { value: 'maintenance', label: 'Planned maintenance' },
];
const INCIDENT_FLOW: IncidentStatus[] = ['investigating', 'identified', 'monitoring', 'resolved'];
const MAINTENANCE_FLOW: IncidentStatus[] = ['scheduled', 'in_progress', 'completed'];
const STATUS_LABEL: Record<IncidentStatus, string> = {
  investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved',
  scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed',
};
const STATE: Record<ComponentState, { label: string; tone: StatusTone }> = {
  operational: { label: 'Operational', tone: 'success' }, degraded: { label: 'Degraded', tone: 'warning' },
  partial_outage: { label: 'Partial outage', tone: 'danger' }, major_outage: { label: 'Major outage', tone: 'critical' },
  maintenance: { label: 'Maintenance', tone: 'info' }, unknown: { label: 'No recent data', tone: 'neutral' },
};
const IMPACT_TONE: Record<IncidentImpact, StatusTone> = { minor: 'warning', major: 'danger', critical: 'critical', maintenance: 'info' };

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const waDigits = (raw: string) => {
  const d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return `971${d.slice(1)}`;
  return d;
};

function DemoCard({ d, highlighted }: { d: DemoRequest; highlighted: boolean }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState(d.ownerNotes ?? '');
  const save = useMutation({
    mutationFn: (body: { status?: DemoStatus; ownerNotes?: string }) => updateDemoRequest(d.id, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform-demo-requests'] }); showToast('Saved', 'success'); },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  const details = [d.jobTitle, d.companySize ? `${d.companySize} people` : null, d.country].filter(Boolean).join(' · ');
  return (
    <article id={`demo-${d.id}`} aria-label={`${d.name}, ${d.company}`} className={`panel px-4 sm:px-6 py-4 space-y-4 scroll-mt-24 ${highlighted ? 'ring-2 ring-blueprint' : ''}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex-1 min-w-[12rem]">
          <h3 className="text-base font-semibold text-ink-100 font-display">{d.name} <span className="text-ink-500 font-normal">· {d.company}</span></h3>
          {details && <p className="text-sm text-ink-300">{details}</p>}
        </div>
        <StatusBadge tone={DEMO_STATUS[d.status].tone} label={DEMO_STATUS[d.status].label} dot />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <a href={`mailto:${d.email}?subject=${encodeURIComponent('Your M4OS demo')}`} className="text-blueprint underline-offset-4 hover:underline break-all">{d.email}</a>
        {d.phone && <a href={`tel:${d.phone.replace(/[^\d+]/g, '')}`} className="text-blueprint underline-offset-4 hover:underline">{d.phone}</a>}
        {d.phone && <a href={`https://wa.me/${waDigits(d.phone)}`} target="_blank" rel="noreferrer" className="text-blueprint underline-offset-4 hover:underline">WhatsApp</a>}
      </div>
      {d.interests.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Wants to see">
          {d.interests.map((i) => <Badge key={i}>{INTEREST_LABEL[i] ?? i}</Badge>)}
        </div>
      )}
      {d.preferredTime && <p className="text-sm text-ink-300"><span className="font-semibold text-ink-100">Best time: </span>{d.preferredTime}</p>}
      {d.message && <p className="text-sm text-ink-300 whitespace-pre-wrap">{d.message}</p>}
      <p className="text-xs text-ink-500 tabular-nums">Sent {when(d.createdAt)}</p>
      <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end border-t border-ink-100/10 pt-4">
        <div>
          <label htmlFor={`status-${d.id}`} className="field-label">Status</label>
          <Listbox id={`status-${d.id}`} className="field-input" value={d.status} disabled={save.isPending}
            onChange={(e) => save.mutate({ status: e.target.value as DemoStatus })}>
            {Object.entries(DEMO_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Listbox>
        </div>
        <div>
          <label htmlFor={`notes-${d.id}`} className="field-label">Your notes</label>
          <input id={`notes-${d.id}`} className="field-input" value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Call booked for Sunday 10:00" />
        </div>
        <button type="button" className="btn-secondary !h-11" disabled={save.isPending || notes === (d.ownerNotes ?? '')} onClick={() => save.mutate({ ownerNotes: notes })}>Save notes</button>
      </div>
    </article>
  );
}

function DemoRequestsTab({ items, focusId }: { items: DemoRequest[]; focusId: string | null }) {
  const [filter, setFilter] = useState<'open' | 'all' | DemoStatus>('open');
  useEffect(() => {
    if (focusId) document.getElementById(`demo-${focusId}`)?.scrollIntoView({ block: 'start' });
  }, [focusId, items.length]);
  const open = items.filter((d) => d.status !== 'closed' && d.status !== 'completed');
  const shown = filter === 'open' ? open : filter === 'all' ? items : items.filter((d) => d.status === filter);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {([['open', `Open (${open.length})`], ['new', `New (${items.filter((d) => d.status === 'new').length})`], ['all', `All (${items.length})`]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
            className={`h-10 px-4 rounded-full border text-sm font-semibold transition-colors ${filter === k ? 'border-blueprint bg-blueprint/15 text-ink-100' : 'border-ink-100/15 text-ink-300 hover:text-ink-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {items.length === 0 && <p className="panel p-6 text-sm text-ink-300">No demo requests yet. They appear here, and in your notifications, as soon as someone sends the form at www.m4os.com/demo.</p>}
      {items.length > 0 && shown.length === 0 && <p className="text-sm text-ink-500">Nothing here.</p>}
      {shown.map((d) => <DemoCard key={d.id} d={d} highlighted={d.id === focusId} />)}
    </div>
  );
}

function NewIncidentForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [impact, setImpact] = useState<IncidentImpact>('minor');
  const [components, setComponents] = useState<string[]>([]);
  const flow = impact === 'maintenance' ? MAINTENANCE_FLOW : INCIDENT_FLOW;
  const create = useMutation({
    mutationFn: (body: NewIncident) => createIncident(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['platform-incidents'] });
      qc.invalidateQueries({ queryKey: ['public-status'] });
      showToast('Published on the status page', 'success');
      onDone();
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const startedAt = String(f.get('startedAt') ?? '');
    create.mutate({
      title: String(f.get('title') ?? '').trim(),
      impact,
      status: String(f.get('status')) as IncidentStatus,
      components,
      message: String(f.get('message') ?? '').trim(),
      ...(startedAt ? { startedAt: new Date(startedAt).toISOString() } : {}),
    });
  }
  return (
    <form onSubmit={submit} className="panel px-4 sm:px-6 py-6 grid gap-4 sm:grid-cols-2" aria-label="Report an incident">
      <div className="sm:col-span-2">
        <label htmlFor="inc-title" className="field-label">Title <span className="text-danger">*</span></label>
        <input id="inc-title" name="title" required minLength={3} maxLength={200} className="field-input" placeholder="e.g. Slow drawing uploads" />
      </div>
      <div>
        <label htmlFor="inc-impact" className="field-label">Impact</label>
        <Listbox id="inc-impact" className="field-input" value={impact} onChange={(e) => setImpact(e.target.value as IncidentImpact)}>
          {IMPACTS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
        </Listbox>
      </div>
      <div>
        <label htmlFor="inc-status" className="field-label">Status</label>
        <Listbox id="inc-status" name="status" className="field-input" key={impact} defaultValue={flow[0]}>
          {flow.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </Listbox>
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="field-label">Affected parts <span className="text-danger">*</span></legend>
        <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-3 gap-2 mt-2">
          {COMPONENTS.map((c) => {
            const on = components.includes(c.key);
            return (
              <label key={c.key} className={`flex items-center gap-4 min-h-11 px-4 rounded-lg border text-sm cursor-pointer ${on ? 'border-blueprint/60 bg-blueprint/10 text-ink-100' : 'border-ink-100/10 text-ink-300'}`}>
                <input type="checkbox" className="h-4 w-4 accent-signal" checked={on}
                  onChange={() => setComponents((cur) => (on ? cur.filter((x) => x !== c.key) : [...cur, c.key]))} />
                {c.name}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="sm:col-span-2">
        <label htmlFor="inc-message" className="field-label">First update for customers <span className="text-danger">*</span></label>
        <textarea id="inc-message" name="message" required minLength={3} maxLength={4000} rows={3} className="field-input py-2 min-h-24" placeholder="What people notice, and what you are doing about it." />
      </div>
      <div>
        <label htmlFor="inc-start" className="field-label">Started, or starts at <span className="text-ink-500 font-normal">(optional, default now)</span></label>
        <input id="inc-start" name="startedAt" type="datetime-local" className="field-input" />
      </div>
      {create.isError && <div className="sm:col-span-2"><Alert tone="danger">{apiErrorMessage(create.error)}</Alert></div>}
      <div className="sm:col-span-2 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-ghost !h-11" onClick={onDone}>Cancel</button>
        <button type="submit" className="btn-primary !h-11" disabled={create.isPending || components.length === 0}>
          {create.isPending ? 'Publishing…' : 'Publish on status page'}
        </button>
      </div>
    </form>
  );
}

function IncidentCard({ i }: { i: Incident }) {
  const qc = useQueryClient();
  const flow = i.impact === 'maintenance' ? MAINTENANCE_FLOW : INCIDENT_FLOW;
  const closed = i.status === 'resolved' || i.status === 'completed';
  const [status, setStatus] = useState<IncidentStatus>(flow[Math.min(flow.indexOf(i.status) + 1, flow.length - 1)] ?? flow[0]);
  const [message, setMessage] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['platform-incidents'] });
    qc.invalidateQueries({ queryKey: ['public-status'] });
  };
  const update = useMutation({
    mutationFn: () => addIncidentUpdate(i.id, { status, message: message.trim() }),
    onSuccess: () => { setMessage(''); refresh(); showToast('Update published', 'success'); },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  const remove = useMutation({
    mutationFn: () => deleteIncident(i.id),
    onSuccess: () => { refresh(); showToast('Incident deleted', 'success'); },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  async function onDelete() {
    if (await confirmDialog({ title: 'Delete this incident?', message: `“${i.title}” and its updates will be removed from the status page. Use this only for a notice posted by mistake; resolve real incidents instead.`, confirmLabel: 'Delete', tone: 'danger' })) remove.mutate();
  }
  return (
    <article className="panel px-4 sm:px-6 py-4 space-y-4" aria-label={i.title}>
      <div className="flex flex-wrap items-start gap-2">
        <h3 className="flex-1 min-w-[12rem] text-base font-semibold text-ink-100 font-display">{i.title}</h3>
        <StatusBadge tone={IMPACT_TONE[i.impact]} label={IMPACTS.find((x) => x.value === i.impact)!.label.split(':')[0]} />
        <StatusBadge tone={closed ? 'success' : 'warning'} label={STATUS_LABEL[i.status]} dot />
      </div>
      <p className="text-xs text-ink-500">
        {i.components.map((c) => COMPONENTS.find((x) => x.key === c)?.name ?? c).join(', ')} · started {when(i.startedAt)}{i.resolvedAt ? ` · closed ${when(i.resolvedAt)}` : ''}
      </p>
      <ol className="space-y-2 border-l border-ink-100/10 pl-4">
        {i.updates.map((u) => (
          <li key={u.id} className="text-sm text-ink-300"><span className="font-semibold text-ink-100">{STATUS_LABEL[u.status]}</span> · {u.message} <span className="text-xs text-ink-500 tabular-nums">({when(u.createdAt)})</span></li>
        ))}
      </ol>
      <form className="grid gap-2 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-end border-t border-ink-100/10 pt-4"
        onSubmit={(e) => { e.preventDefault(); if (message.trim().length >= 3) update.mutate(); }}>
        <div>
          <label htmlFor={`st-${i.id}`} className="field-label">New status</label>
          <Listbox id={`st-${i.id}`} className="field-input" value={status} onChange={(e) => setStatus(e.target.value as IncidentStatus)}>
            {flow.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Listbox>
        </div>
        <div>
          <label htmlFor={`msg-${i.id}`} className="field-label">Update for customers</label>
          <input id={`msg-${i.id}`} className="field-input" value={message} minLength={3} maxLength={4000} onChange={(e) => setMessage(e.target.value)} placeholder={closed ? 'Add a closing note' : 'What changed'} />
        </div>
        <button type="submit" className="btn-secondary !h-11" disabled={update.isPending || message.trim().length < 3}>Post update</button>
      </form>
      <div className="flex justify-end">
        <button type="button" className="btn-ghost !h-10 text-danger" onClick={onDelete} disabled={remove.isPending}>Delete</button>
      </div>
    </article>
  );
}

function StatusTab() {
  const [adding, setAdding] = useState(false);
  const status = useQuery({ queryKey: ['public-status'], queryFn: () => fetchStatus(), refetchInterval: 60_000 });
  const incidents = useQuery({ queryKey: ['platform-incidents'], queryFn: listIncidents, retry: false });
  const open = (incidents.data ?? []).filter((i) => i.status !== 'resolved' && i.status !== 'completed');
  const closed = (incidents.data ?? []).filter((i) => i.status === 'resolved' || i.status === 'completed');
  return (
    <div className="space-y-6">
      <section aria-labelledby="live-h" className="panel px-4 sm:px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 id="live-h" className="text-base font-semibold text-ink-100 font-display">Live checks</h2>
          <a href="/status" target="_blank" rel="noreferrer" className="text-sm text-blueprint underline-offset-4 hover:underline">Open the public status page</a>
        </div>
        {status.isError && <Alert tone="danger">The status checks could not be read.</Alert>}
        {status.data && (
          <ul className="divide-y divide-ink-100/10">
            {status.data.components.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex-1 min-w-[10rem] text-sm text-ink-100">{c.name}</span>
                <span className="text-xs text-ink-500 tabular-nums">{c.uptime90 === null ? 'No data yet' : `${(Math.floor(c.uptime90 * 10000) / 100).toFixed(2)}% in 90 days`}</span>
                <StatusBadge tone={STATE[c.state].tone} label={STATE[c.state].label} dot />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-ink-100 font-display">Incidents and maintenance</h2>
        {!adding && <button type="button" className="btn-primary !h-11" onClick={() => setAdding(true)}>Report an incident</button>}
      </div>
      {adding && <NewIncidentForm onDone={() => setAdding(false)} />}
      {incidents.isError && <Alert tone="danger">{apiErrorMessage(incidents.error)}</Alert>}
      {incidents.isSuccess && open.length === 0 && closed.length === 0 && (
        <p className="panel p-6 text-sm text-ink-300">No incidents yet. When something goes wrong, report it here so customers see it on the status page; resolve it with a closing update.</p>
      )}
      {open.map((i) => <IncidentCard key={i.id} i={i} />)}
      {closed.length > 0 && (
        <section className="space-y-4" aria-label="Closed">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-500">Closed</h3>
          {closed.map((i) => <IncidentCard key={i.id} i={i} />)}
        </section>
      )}
    </div>
  );
}

export default function WebsiteAdminPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'status' ? 'status' : 'demo';
  const focusId = params.get('id');
  const demos = useQuery({ queryKey: ['platform-demo-requests'], queryFn: listDemoRequests, retry: false });
  const incidents = useQuery({ queryKey: ['platform-incidents'], queryFn: listIncidents, retry: false });
  const items = useMemo(() => demos.data ?? [], [demos.data]);
  const newCount = items.filter((d) => d.status === 'new').length;
  const openIncidents = (incidents.data ?? []).filter((i) => i.status !== 'resolved' && i.status !== 'completed').length;
  const thisMonth = items.filter((d) => new Date(d.createdAt).getMonth() === new Date().getMonth() && new Date(d.createdAt).getFullYear() === new Date().getFullYear()).length;

  return (
    <div>
      <PageHeader title="Website" subtitle="Demo requests from www.m4os.com and the incidents on its status page. Only you can see this page." />
      <div className="px-4 sm:px-6 py-6 space-y-6 max-w-5xl">
        {demos.isError && <Alert tone="danger">{apiErrorMessage(demos.error)}</Alert>}
        <div className="stat-grid">
          <StatTile label="New demo requests" value={newCount} tone="warn" />
          <StatTile label="Demo requests this month" value={thisMonth} tone="blueprint" />
          <StatTile label="Open incidents" value={openIncidents} tone={openIncidents ? 'danger' : 'ok'} />
        </div>
        <Tabs
          items={[
            { key: 'demo', label: 'Demo requests', badge: newCount },
            { key: 'status', label: 'Status page', badge: openIncidents },
          ]}
          active={tab}
          onChange={(k) => setParams(k === 'status' ? { tab: 'status' } : {}, { replace: true })}
        />
        <TabPanel tabKey={tab} active={tab}>
          {tab === 'demo' ? (demos.isLoading ? <p className="text-sm text-ink-500">Loading…</p> : <DemoRequestsTab items={items} focusId={focusId} />) : <StatusTab />}
        </TabPanel>
      </div>
    </div>
  );
}
