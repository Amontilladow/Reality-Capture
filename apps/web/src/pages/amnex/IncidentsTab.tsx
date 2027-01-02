import { useState } from 'react';
import {
  INCIDENT_STATUSES, INCIDENT_TYPES, INCIDENT_TYPE_LABELS,
  type IncidentInvestigation, type IncidentPerson, type IncidentType,
} from '@engineeringos/types';
import { amnexApi, type AmnexAction, type AmnexIncident } from '../../lib/api/amnex.api';
import { Modal } from '../../components/ui/Modal';
import { Input, SelectField, Textarea } from '../../components/ui/Field';
import { FilterTabs } from '../../components/layout/PageTabs';
import { ActionForm } from './ActionsTab';
import {
  day, Evidence, History, ListState, moment, Note, placeBody, PlaceFields, Row, Rows, Section, Status, Steps,
  useAmnexAction, useDraft, useOpenRecord, useRecords, words, type TabProps,
} from './common';

const localNow = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const EMPTY = {
  type: 'near_miss' as IncidentType, severity: '', potentialSeverity: '', title: '', description: '', occurredAt: '', locationId: '', area: '', contractorId: '',
  immediateActions: '', lostDays: '', restrictedDays: '', firstAidGiven: false, authorityNotifiedAt: '', authorityReference: '', persons: [] as IncidentPerson[], witnesses: [] as IncidentPerson[], clientRequestId: '',
};
type Form = typeof EMPTY;
const ready = (f: Form) => !!f.title.trim() && !!f.description.trim() && !!f.severity && !!f.occurredAt;
const named = (people: IncidentPerson[]) => people.filter((p) => p.name.trim());
const body = (f: Form) => ({
  type: f.type, severity: Number(f.severity), potentialSeverity: f.potentialSeverity ? Number(f.potentialSeverity) : null, title: f.title.trim(), description: f.description.trim(), occurredAt: new Date(f.occurredAt).toISOString(),
  ...placeBody(f), immediateActions: f.immediateActions.trim() || null, lostDays: Number(f.lostDays || 0), restrictedDays: Number(f.restrictedDays || 0), firstAidGiven: f.firstAidGiven,
  authorityNotifiedAt: f.authorityNotifiedAt ? new Date(f.authorityNotifiedAt).toISOString() : null, authorityReference: f.authorityReference.trim() || null, persons: named(f.persons), witnesses: named(f.witnesses),
  ...(f.clientRequestId ? { clientRequestId: f.clientRequestId } : {}),
});
const toForm = (i: AmnexIncident): Form => ({
  type: i.type, severity: String(i.severity), potentialSeverity: i.potentialSeverity ? String(i.potentialSeverity) : '', title: i.title, description: i.description, occurredAt: localNow(new Date(i.occurredAt)), locationId: i.locationId ?? '',
  area: i.area ?? '', contractorId: i.contractorId ?? '', immediateActions: i.immediateActions ?? '', lostDays: String(i.lostDays || ''), persons: i.persons,
  restrictedDays: String(i.restrictedDays || ''), firstAidGiven: i.firstAidGiven, authorityNotifiedAt: i.authorityNotifiedAt ? localNow(new Date(i.authorityNotifiedAt)) : '',
  authorityReference: i.authorityReference ?? '',
  witnesses: i.witnesses, clientRequestId: '',
});

const SEVERITY = ['1 · Insignificant', '2 · Minor', '3 · Moderate', '4 · Major', '5 · Catastrophic'];

function People({ label, value, injury, onChange }: { label: string; value: IncidentPerson[]; injury?: boolean; onChange: (v: IncidentPerson[]) => void }) {
  const set = (i: number, patch: Partial<IncidentPerson>) => onChange(value.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  return (
    <div className="space-y-2">
      <h4 className="field-label">{label}</h4>
      {value.map((p, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-4 sm:items-end">
          <Input label="Name" value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
          <Input label="Trade or role" requirement="optional" value={p.role ?? ''} onChange={(e) => set(i, { role: e.target.value })} />
          <Input label="Employer" requirement="optional" value={p.employer ?? ''} onChange={(e) => set(i, { employer: e.target.value })} />
          {injury ? <Input label="Injury" requirement="optional" value={p.injury ?? ''} onChange={(e) => set(i, { injury: e.target.value })} />
            : <button type="button" className="btn btn-secondary" onClick={() => onChange(value.filter((_, n) => n !== i))}>Remove</button>}
        </div>
      ))}
      <button type="button" className="btn btn-secondary" onClick={() => onChange([...value, { name: '' }])}>Add person</button>
    </div>
  );
}

function Fields({ form, set, options, people }: { form: Form; set: (p: Partial<Form>) => void; people: boolean } & Pick<TabProps, 'options'>) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Type" value={form.type} onChange={(e) => set({ type: e.target.value as IncidentType })}>
          {INCIDENT_TYPES.map((t) => <option key={t} value={t}>{INCIDENT_TYPE_LABELS[t]}</option>)}
        </SelectField>
        <SelectField label="Severity" value={form.severity} onChange={(e) => set({ severity: e.target.value })}>
          <option value="">Choose</option>
          {SEVERITY.map((s, i) => <option key={s} value={i + 1}>{s}</option>)}
        </SelectField>
        <SelectField label="Could have been" requirement="optional" value={form.potentialSeverity} onChange={(e) => set({ potentialSeverity: e.target.value })}>
          <option value="">Not judged</option>
          {SEVERITY.map((s, i) => <option key={s} value={i + 1}>{s}</option>)}
        </SelectField>
        <Input label="When it happened" type="datetime-local" value={form.occurredAt} max={localNow()} onChange={(e) => set({ occurredAt: e.target.value })} />
      </div>
      <Input label="Short title" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      <Textarea label="What happened?" rows={4} value={form.description} onChange={(e) => set({ description: e.target.value })} />
      <PlaceFields options={options} value={form} onChange={set} />
      <Textarea label="Immediate actions taken" requirement="optional" rows={2} value={form.immediateActions} onChange={(e) => set({ immediateActions: e.target.value })} />
      {form.type === 'lti' && <Input label="Days lost so far" requirement="optional" type="number" min={0} value={form.lostDays} onChange={(e) => set({ lostDays: e.target.value })} />}
      {(form.type === 'restricted_work' || form.type === 'lti') && <Input label="Days on restricted duty" requirement="optional" type="number" min={0} value={form.restrictedDays} onChange={(e) => set({ restrictedDays: e.target.value })} />}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.firstAidGiven} onChange={(e) => set({ firstAidGiven: e.target.checked })} /> First aid was given</label>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Authority told on" requirement="optional" type="datetime-local" max={localNow()} value={form.authorityNotifiedAt} onChange={(e) => set({ authorityNotifiedAt: e.target.value })} />
        <Input label="Authority reference" requirement="optional" value={form.authorityReference} maxLength={100} onChange={(e) => set({ authorityReference: e.target.value })} />
      </div>
      {people && (
        <>
          <Note>Names and injuries are seen only by the HSE team and the person who reported the incident.</Note>
          <People label="People involved" injury value={form.persons} onChange={(persons) => set({ persons })} />
          <People label="Witnesses" value={form.witnesses} onChange={(witnesses) => set({ witnesses })} />
        </>
      )}
    </div>
  );
}

function Report({ projectId, options, onDone }: TabProps & { onDone: (id: string) => void }) {
  const draft = useDraft<Form>(`amnex:incident:${projectId}`, EMPTY);
  const create = useAmnexAction(projectId, () => amnexApi.post<AmnexIncident>(projectId, '/incidents', body(draft.form)),
    (i) => `${i.reference} reported. The HSE team has been told.`, (i) => { draft.clear(); onDone(i.id); });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
      <Fields form={draft.form} set={draft.set} options={options} people />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={!ready(draft.form) || create.isPending}>{create.isPending ? 'Sending…' : 'Send report'}</button>
        <button type="button" className="btn btn-secondary" onClick={draft.clear}>Clear</button>
      </div>
    </form>
  );
}

const lines = (v: string) => v.split('\n').map((l) => l.trim()).filter(Boolean);

function Investigation({ projectId, incident }: { projectId: string; incident: AmnexIncident }) {
  const v = incident.investigation;
  const [team, setTeam] = useState(v.team.join('\n'));
  const [timeline, setTimeline] = useState(v.timeline);
  const [whys, setWhys] = useState(Array.from({ length: 5 }, (_, i) => v.fiveWhys[i] ?? ''));
  const [rootCause, setRootCause] = useState(v.rootCause);
  const [factors, setFactors] = useState(v.contributingFactors.join('\n'));
  const investigation = (): IncidentInvestigation => ({
    team: lines(team), timeline: timeline.filter((t) => t.event.trim()), fiveWhys: whys.map((w) => w.trim()).filter(Boolean),
    rootCause: rootCause.trim(), contributingFactors: lines(factors),
  });
  // The names are sent back as they were read; a person who cannot read them sends none, and the saved ones stay.
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, `/incidents/${incident.id}`, {
    ...body(toForm(incident)), occurredAt: incident.occurredAt, investigation: investigation(),
  }), 'Investigation saved.');
  return (
    <div className="space-y-4">
      <h4 className="field-label">Investigation</h4>
      <Textarea label="Investigation team, one name per line" requirement="optional" rows={2} value={team} onChange={(e) => setTeam(e.target.value)} />
      <div className="space-y-2">
        <h5 className="field-label">Timeline</h5>
        {timeline.map((t, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <Input label="Time" value={t.at} onChange={(e) => setTimeline(timeline.map((x, n) => (n === i ? { ...x, at: e.target.value } : x)))} />
            <Input label="Event" value={t.event} onChange={(e) => setTimeline(timeline.map((x, n) => (n === i ? { ...x, event: e.target.value } : x)))} />
          </div>
        ))}
        <button type="button" className="btn btn-secondary" onClick={() => setTimeline([...timeline, { at: '', event: '' }])}>Add event</button>
      </div>
      {whys.map((w, i) => <Input key={i} label={`Why ${i + 1}`} requirement={i ? 'optional' : 'required'} value={w} onChange={(e) => setWhys(whys.map((x, n) => (n === i ? e.target.value : x)))} />)}
      <Textarea label="Root cause" rows={2} value={rootCause} onChange={(e) => setRootCause(e.target.value)} />
      <Textarea label="Contributing factors, one per line" requirement="optional" rows={3} value={factors} onChange={(e) => setFactors(e.target.value)} />
      <button type="button" className="btn btn-secondary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save investigation</button>
    </div>
  );
}

function InvestigationView({ v }: { v: IncidentInvestigation }) {
  if (!v.rootCause && !v.fiveWhys.length && !v.timeline.length) return null;
  return (
    <div className="space-y-2 text-sm">
      <h4 className="field-label">Investigation</h4>
      {v.team.length > 0 && <p>Team: {v.team.join(', ')}</p>}
      {v.timeline.length > 0 && <ul>{v.timeline.map((t, i) => <li key={i}>{t.at} · {t.event}</li>)}</ul>}
      {v.fiveWhys.length > 0 && <ol className="list-decimal pl-6">{v.fiveWhys.map((w, i) => <li key={i}>{w}</li>)}</ol>}
      {v.rootCause && <p><span className="text-ink-500">Root cause:</span> {v.rootCause}</p>}
      {v.contributingFactors.length > 0 && <p><span className="text-ink-500">Contributing factors:</span> {v.contributingFactors.join('; ')}</p>}
    </div>
  );
}

function OpenIncident({ projectId, options, id }: TabProps & { id: string }) {
  const { access } = options;
  const q = useRecords<AmnexIncident>(projectId, `/incidents/${id}`);
  const actions = useRecords<AmnexAction[]>(projectId, '/actions', { sourceId: id });
  const [form, setForm] = useState<Form | null>(null);
  const [adding, setAdding] = useState(false);
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, `/incidents/${id}`, body(form!)), 'Saved.', () => setForm(null));
  const step = useAmnexAction(projectId, (v: { key: string; note: string }) => amnexApi.post(projectId, `/incidents/${id}/${v.key}`, { note: v.note || undefined }), 'Updated.');
  const i = q.data;
  if (!i) return <Note>{q.isError ? 'Could not load this incident.' : 'Loading…'}</Note>;
  if (form) {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Fields form={form} set={(p) => setForm({ ...form, ...p })} options={options} people={i.confidentialVisible} />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={!ready(form) || save.isPending}>Save</button>
          <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
        </div>
      </form>
    );
  }
  const editable = access.investigate && (i.status === 'reported' || i.status === 'investigating');
  const steps = [
    access.investigate && i.status === 'reported' && { key: 'investigate', label: 'Start investigation', primary: true },
    access.investigate && i.status === 'investigating' && { key: 'submit', label: 'Send for approval', primary: true },
    access.manage && i.status === 'pending_approval' && { key: 'approve', label: 'Approve investigation', primary: true },
    access.manage && i.status === 'pending_approval' && { key: 'return', label: 'Return', note: 'required' as const },
    access.manage && i.status === 'approved' && { key: 'close', label: 'Verify and close', primary: true, note: 'optional' as const },
    access.manage && (i.status === 'approved' || i.status === 'closed') && { key: 'reopen', label: 'Reopen', note: 'required' as const },
  ].filter((s): s is Exclude<typeof s, false> => !!s);
  const person = (p: IncidentPerson) => [p.name, p.role, p.employer, p.injury].filter(Boolean).join(' · ');
  return (
    <div className="space-y-6">
      <div className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-2"><Status value={i.status} /><span className="text-xs text-ink-500">{INCIDENT_TYPE_LABELS[i.type]} · Severity {i.severity}{i.potentialSeverity ? `, could have been ${i.potentialSeverity}` : ''}{i.lostDays ? ` · ${i.lostDays} days lost` : ''}</span></div>
        <p className="text-xs text-ink-500">{[moment(i.occurredAt), i.locationLabel, i.area, i.contractorName, `Reported by ${i.reportedByName ?? '—'}`].filter(Boolean).join(' · ')}</p>
        <p className="whitespace-pre-wrap">{i.description}</p>
        {i.immediateActions && <p><span className="text-ink-500">Immediate actions:</span> {i.immediateActions}</p>}
        <p className="text-xs text-ink-500">
          First aid: {i.firstAidGiven ? 'given' : 'not recorded'}{i.restrictedDays ? ` · ${i.restrictedDays} days restricted` : ''} · Authority: {i.authorityNotifiedAt ? `told ${moment(i.authorityNotifiedAt)}${i.authorityReference ? `, ref ${i.authorityReference}` : ''}` : 'no notification recorded'}
        </p>
        {i.approvedByName && <p className="text-xs text-ink-500">Investigation approved by {i.approvedByName}{i.closedByName ? ` · closed by ${i.closedByName}` : ''}</p>}
      </div>
      {i.confidentialVisible ? (
        <div className="space-y-2 text-sm">
          <h4 className="field-label">People</h4>
          {!i.persons.length && !i.witnesses.length && <Note>None recorded.</Note>}
          {i.persons.map((p, n) => <p key={n}>{person(p)}</p>)}
          {i.witnesses.map((p, n) => <p key={n}><span className="text-ink-500">Witness:</span> {person(p)}</p>)}
        </div>
      ) : <Note>Names, injuries and evidence are restricted to the HSE team.</Note>}
      {editable && <button type="button" className="btn btn-secondary" onClick={() => setForm(toForm(i))}>Edit or reclassify</button>}
      {editable && i.status === 'investigating' ? <Investigation projectId={projectId} incident={i} /> : <InvestigationView v={i.investigation} />}
      <div className="space-y-2">
        <h4 className="field-label">Corrective and preventive actions</h4>
        {actions.data?.map((a) => <p key={a.id} className="flex flex-wrap items-center gap-2 text-sm">{a.reference} · {a.title} <Status value={a.status} /></p>)}
        {!actions.data?.length && <Note>None yet.</Note>}
        {access.record && i.status !== 'closed' && (adding
          ? <ActionForm projectId={projectId} options={options} source={{ sourceType: 'incident', sourceId: i.id }} onDone={() => setAdding(false)} />
          : <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>Add action</button>)}
      </div>
      <Steps steps={steps} busy={step.isPending} onStep={(key, note) => step.mutate({ key, note })} />
      {i.confidentialVisible && <Evidence projectId={projectId} entity="incident" id={i.id} canAdd={access.report} canRemove={access.manage} />}
      <History projectId={projectId} entity="incident" id={i.id} />
    </div>
  );
}

export default function IncidentsTab({ projectId, options }: TabProps) {
  const [status, setStatus] = useState<'all' | (typeof INCIDENT_STATUSES)[number]>('all');
  const q = useRecords<AmnexIncident[]>(projectId, '/incidents', status === 'all' ? undefined : { status });
  const { openId, open } = useOpenRecord();
  const current = q.data?.find((i) => i.id === openId);
  return (
    <Section title="Incidents and investigations"
      actions={options.access.report && <button type="button" className="btn btn-primary" onClick={() => open('new')}>Report an incident</button>}>
      <FilterTabs label="Status" value={status} onChange={setStatus} tabs={[{ value: 'all', label: 'All' }, ...INCIDENT_STATUSES.map((s) => ({ value: s, label: words(s) }))]} />
      <ListState query={q} empty="No incidents recorded." />
      <Rows>
        {q.data?.map((i) => (
          <Row key={i.id} reference={i.reference} title={i.title} meta={[INCIDENT_TYPE_LABELS[i.type], `Severity ${i.severity}`, i.locationLabel || i.area, day(i.occurredAt)]}
            onOpen={() => open(i.id)} chips={<Status value={i.status} />} />
        ))}
      </Rows>
      <Modal open={openId === 'new'} onClose={() => open(null)} title="Report an incident" wide>
        <Report projectId={projectId} options={options} onDone={open} />
      </Modal>
      <Modal open={!!openId && openId !== 'new'} onClose={() => open(null)} title={current?.title ?? 'Incident'} eyebrow={current?.reference} wide>
        {openId && openId !== 'new' && <OpenIncident key={openId} projectId={projectId} options={options} id={openId} />}
      </Modal>
    </Section>
  );
}
