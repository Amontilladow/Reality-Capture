import { useState } from 'react';
import { HAZARD_CATEGORIES, HAZARD_KINDS, HAZARD_STATUSES, type HazardCategory, type HazardKind, type RiskControl } from '@engineeringos/types';
import { amnexApi, type AmnexHazard } from '../../lib/api/amnex.api';
import { Modal } from '../../components/ui/Modal';
import { Input, SelectField, Textarea } from '../../components/ui/Field';
import { FilterTabs } from '../../components/layout/PageTabs';
import {
  cleanControls, Controls, day, Evidence, History, ListState, PersonField, placeBody, PlaceFields, Risk, RiskPicker, Row, Rows,
  Section, Status, Steps, useAmnexAction, useDraft, useOpenRecord, useRecords, words, type TabProps,
} from './common';

const EMPTY = {
  kind: 'hazard' as HazardKind, title: '', description: '', category: 'work_at_height' as HazardCategory, activity: '', locationId: '', area: '', contractorId: '',
  likelihood: null as number | null, severity: null as number | null, residualLikelihood: null as number | null, residualSeverity: null as number | null,
  controls: [] as RiskControl[], responsibleId: '', reviewDate: '', clientRequestId: '',
};
type Form = typeof EMPTY;

const toForm = (h: AmnexHazard): Form => ({
  kind: h.kind, title: h.title, description: h.description, category: h.category, activity: h.activity ?? '', locationId: h.locationId ?? '', area: h.area ?? '',
  contractorId: h.contractorId ?? '', likelihood: h.likelihood, severity: h.severity, residualLikelihood: h.residualLikelihood, residualSeverity: h.residualSeverity,
  controls: h.controls, responsibleId: h.responsibleId ?? '', reviewDate: h.reviewDate ?? '', clientRequestId: '',
});

const body = (f: Form) => ({
  kind: f.kind, title: f.title.trim(), description: f.description, category: f.category, activity: f.activity.trim() || null, ...placeBody(f),
  likelihood: f.likelihood, severity: f.severity, residualLikelihood: f.residualLikelihood, residualSeverity: f.residualSeverity,
  controls: cleanControls(f.controls), responsibleId: f.responsibleId || null, reviewDate: f.reviewDate || null,
  ...(f.clientRequestId ? { clientRequestId: f.clientRequestId } : {}),
});

function Fields({ form, set, options, full }: { form: Form; set: (p: Partial<Form>) => void; full: boolean } & Pick<TabProps, 'options'>) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Type" value={form.kind} onChange={(e) => set({ kind: e.target.value as HazardKind })}>
          {HAZARD_KINDS.map((k) => <option key={k} value={k}>{words(k)}</option>)}
        </SelectField>
        <SelectField label="Category" value={form.category} onChange={(e) => set({ category: e.target.value as HazardCategory })}>
          {HAZARD_CATEGORIES.map((c) => <option key={c} value={c}>{words(c)}</option>)}
        </SelectField>
      </div>
      <Input label="What is the hazard?" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      <Textarea label="Details" requirement="optional" rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
      <RiskPicker label="Initial risk" matrix={options.matrix} likelihood={form.likelihood} severity={form.severity} onChange={(likelihood, severity) => set({ likelihood, severity })} />
      <PlaceFields options={options} value={form} onChange={set} />
      {full && (
        <>
          <Input label="Activity" requirement="optional" value={form.activity} onChange={(e) => set({ activity: e.target.value })} />
          <div><h4 className="field-label">Controls, strongest first</h4><Controls value={form.controls} onChange={(controls) => set({ controls })} /></div>
          <RiskPicker label="Residual risk" optional matrix={options.matrix} likelihood={form.residualLikelihood} severity={form.residualSeverity}
            onChange={(residualLikelihood, residualSeverity) => set({ residualLikelihood, residualSeverity })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <PersonField label="Responsible person" options={options} value={form.responsibleId} onChange={(responsibleId) => set({ responsibleId })} />
            <Input label="Review date" requirement="optional" type="date" value={form.reviewDate} onChange={(e) => set({ reviewDate: e.target.value })} />
          </div>
        </>
      )}
    </div>
  );
}

const ready = (f: Form) => !!f.title.trim() && !!f.likelihood && !!f.severity;

function NewHazard({ projectId, options, onClose }: TabProps & { onClose: () => void }) {
  const draft = useDraft<Form>(`amnex:hazard:${projectId}`, EMPTY);
  const create = useAmnexAction(projectId, () => amnexApi.post<AmnexHazard>(projectId, '/hazards', body(draft.form)), (h) => `${h.reference} reported.`, () => { draft.clear(); onClose(); });
  // On site: the few fields that matter first; the rest can be added when the hazard is reviewed.
  const [more, setMore] = useState(false);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
      <Fields form={draft.form} set={draft.set} options={options} full={more} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={!ready(draft.form) || create.isPending}>{create.isPending ? 'Saving…' : 'Report'}</button>
        {options.access.record && <button type="button" className="btn btn-secondary" onClick={() => setMore(!more)}>{more ? 'Fewer fields' : 'Add controls and owner'}</button>}
        <button type="button" className="btn btn-secondary" onClick={draft.clear}>Clear</button>
      </div>
    </form>
  );
}

function OpenHazard({ projectId, options, hazard }: TabProps & { hazard: AmnexHazard }) {
  const { access } = options;
  const [form, setForm] = useState<Form | null>(null);
  const save = useAmnexAction(projectId, () => amnexApi.put<AmnexHazard>(projectId, `/hazards/${hazard.id}`, body(form!)), 'Saved.', () => setForm(null));
  const step = useAmnexAction(projectId, (v: { key: string; note: string }) => amnexApi.post<AmnexHazard>(projectId, `/hazards/${hazard.id}/${v.key}`, { note: v.note || undefined }), 'Updated.');
  const steps = [
    access.record && hazard.status === 'open' && { key: 'submit', label: 'Send for approval', primary: true },
    access.manage && hazard.status === 'submitted' && { key: 'approve', label: 'Approve', primary: true },
    access.manage && hazard.status === 'submitted' && { key: 'return', label: 'Return', note: 'required' as const },
    access.manage && (hazard.status === 'open' || hazard.status === 'approved') && { key: 'close', label: 'Close', note: 'optional' as const },
    access.manage && hazard.status === 'closed' && { key: 'reopen', label: 'Reopen', note: 'required' as const },
  ].filter((s): s is Exclude<typeof s, false> => !!s);
  if (form) {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Fields form={form} set={(p) => setForm({ ...form, ...p })} options={options} full />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={!ready(form) || save.isPending}>Save</button>
          <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
        </div>
      </form>
    );
  }
  return (
    <div className="space-y-6">
      <div className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Status value={hazard.status} />
          <span className="text-xs text-ink-500">Initial</span><Risk likelihood={hazard.likelihood} severity={hazard.severity} matrix={options.matrix} />
          {hazard.residualLikelihood && hazard.residualSeverity
            ? <><span className="text-xs text-ink-500">Residual</span><Risk likelihood={hazard.residualLikelihood} severity={hazard.residualSeverity} matrix={options.matrix} /></>
            : null}
        </div>
        <p className="whitespace-pre-wrap">{hazard.description || 'No details.'}</p>
        <p className="text-xs text-ink-500">
          {[words(hazard.category), hazard.activity, hazard.locationLabel, hazard.area, hazard.contractorName].filter(Boolean).join(' · ')}
        </p>
        <p className="text-xs text-ink-500">
          Reported by {hazard.createdByName ?? '—'} on {day(hazard.createdAt)} · Responsible: {hazard.responsibleName ?? 'not assigned'} · Review: {day(hazard.reviewDate)}
        </p>
      </div>
      <div>
        <h4 className="field-label">Controls</h4>
        {hazard.controls.length === 0 && <p className="text-sm text-ink-500">None recorded.</p>}
        <ul className="space-y-2 text-sm">{hazard.controls.map((c, i) => <li key={i}><span className="text-ink-500">{words(c.level)}:</span> {c.description}{c.owner ? ` (${c.owner})` : ''}</li>)}</ul>
      </div>
      {hazard.status !== 'closed' && (access.record || (access.report && hazard.status === 'open')) && (
        <button type="button" className="btn btn-secondary" onClick={() => setForm(toForm(hazard))}>Edit</button>
      )}
      <Steps steps={steps} busy={step.isPending} onStep={(key, note) => step.mutate({ key, note })} />
      <Evidence projectId={projectId} entity="hazard" id={hazard.id} canAdd={access.report} canRemove={access.manage} />
      <History projectId={projectId} entity="hazard" id={hazard.id} />
    </div>
  );
}

export default function HazardsTab({ projectId, options }: TabProps) {
  const [status, setStatus] = useState<'all' | (typeof HAZARD_STATUSES)[number]>('all');
  const q = useRecords<AmnexHazard[]>(projectId, '/hazards', status === 'all' ? undefined : { status });
  const { openId, open } = useOpenRecord();
  const hazard = q.data?.find((h) => h.id === openId);
  return (
    <Section title="Hazard register and observations"
      actions={options.access.report && <button type="button" className="btn btn-primary" onClick={() => open('new')}>Report a hazard</button>}>
      <FilterTabs label="Status" value={status} onChange={setStatus} tabs={[{ value: 'all', label: 'All' }, ...HAZARD_STATUSES.map((s) => ({ value: s, label: words(s) }))]} />
      <ListState query={q} empty="No hazards recorded." />
      <Rows>
        {q.data?.map((h) => (
          <Row key={h.id} reference={h.reference} title={h.title} meta={[words(h.kind), h.locationLabel || h.area, h.contractorName, day(h.createdAt)]} onOpen={() => open(h.id)}
            chips={<><Risk likelihood={h.likelihood} severity={h.severity} matrix={options.matrix} /><Status value={h.status} /></>} />
        ))}
      </Rows>
      <Modal open={openId === 'new'} onClose={() => open(null)} title="Report a hazard" wide>
        <NewHazard projectId={projectId} options={options} onClose={() => open(null)} />
      </Modal>
      <Modal open={!!hazard} onClose={() => open(null)} title={hazard?.title ?? ''} eyebrow={hazard?.reference} wide>
        {hazard && <OpenHazard key={hazard.id} projectId={projectId} options={options} hazard={hazard} />}
      </Modal>
    </Section>
  );
}
