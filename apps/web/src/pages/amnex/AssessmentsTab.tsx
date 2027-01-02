import { useState } from 'react';
import { ASSESSMENT_KINDS, ASSESSMENT_KIND_LABELS, type AssessmentKind, type RiskControl } from '@engineeringos/types';
import { amnexApi, type AmnexAssessment, type AmnexAssessmentRevision } from '../../lib/api/amnex.api';
import { Modal } from '../../components/ui/Modal';
import { Input, SelectField } from '../../components/ui/Field';
import {
  cleanControls, Controls, day, Evidence, History, ListState, Note, Risk, RiskPicker, Row, Rows, Section, Status, Steps,
  useAmnexAction, useDraft, useOpenRecord, useRecords, words, type TabProps,
} from './common';

interface FormRow { step: string; hazard: string; likelihood: number | null; severity: number | null; controls: RiskControl[]; residualLikelihood: number | null; residualSeverity: number | null }
const ROW: FormRow = { step: '', hazard: '', likelihood: null, severity: null, controls: [], residualLikelihood: null, residualSeverity: null };
const EMPTY = { kind: 'jsa' as AssessmentKind, title: '', activity: '', locationId: '', contractorId: '', reviewDate: '', rows: [ROW] as FormRow[], clientRequestId: '' };
type Form = typeof EMPTY;

const toForm = (a: AmnexAssessment): Form => ({
  kind: a.kind, title: a.title, activity: a.activity ?? '', locationId: a.locationId ?? '', contractorId: a.contractorId ?? '', reviewDate: a.reviewDate ?? '', rows: a.rows, clientRequestId: '',
});
const filled = (r: FormRow) => !!r.hazard.trim() && !!r.likelihood && !!r.severity && !!r.residualLikelihood && !!r.residualSeverity;
const ready = (f: Form) => !!f.title.trim() && f.rows.length > 0 && f.rows.every(filled);
const body = (f: Form) => ({
  kind: f.kind, title: f.title.trim(), activity: f.activity.trim() || null, locationId: f.locationId || null, contractorId: f.contractorId || null,
  reviewDate: f.reviewDate || null, rows: f.rows.map((r) => ({ ...r, step: r.step.trim(), hazard: r.hazard.trim(), controls: cleanControls(r.controls) })),
  ...(f.clientRequestId ? { clientRequestId: f.clientRequestId } : {}),
});

function Fields({ form, set, options }: { form: Form; set: (p: Partial<Form>) => void } & Pick<TabProps, 'options'>) {
  const row = (i: number, patch: Partial<FormRow>) => set({ rows: form.rows.map((r, n) => (n === i ? { ...r, ...patch } : r)) });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Type" value={form.kind} onChange={(e) => set({ kind: e.target.value as AssessmentKind })}>
          {ASSESSMENT_KINDS.map((k) => <option key={k} value={k}>{ASSESSMENT_KIND_LABELS[k]}</option>)}
        </SelectField>
        <Input label="Title" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
        <Input label="Activity" requirement="optional" value={form.activity} onChange={(e) => set({ activity: e.target.value })} />
        <Input label="Review date" requirement="optional" type="date" value={form.reviewDate} onChange={(e) => set({ reviewDate: e.target.value })} />
        <SelectField label="Location" requirement="optional" value={form.locationId} onChange={(e) => set({ locationId: e.target.value })}>
          <option value="">None</option>
          {options.locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </SelectField>
        <SelectField label="Contractor" requirement="optional" value={form.contractorId} onChange={(e) => set({ contractorId: e.target.value })}>
          <option value="">Main contractor</option>
          {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </SelectField>
      </div>
      {form.rows.map((r, i) => (
        <fieldset key={i} className="panel p-4 space-y-4 min-w-0">
          <legend className="field-label">Step {i + 1}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Task step" requirement="optional" value={r.step} onChange={(e) => row(i, { step: e.target.value })} />
            <Input label="Hazard" value={r.hazard} onChange={(e) => row(i, { hazard: e.target.value })} />
          </div>
          <RiskPicker label="Initial risk" matrix={options.matrix} likelihood={r.likelihood} severity={r.severity} onChange={(likelihood, severity) => row(i, { likelihood, severity })} />
          <Controls value={r.controls} onChange={(controls) => row(i, { controls })} />
          <RiskPicker label="Residual risk" matrix={options.matrix} likelihood={r.residualLikelihood} severity={r.residualSeverity}
            onChange={(residualLikelihood, residualSeverity) => row(i, { residualLikelihood, residualSeverity })} />
          {form.rows.length > 1 && <button type="button" className="btn btn-secondary" onClick={() => set({ rows: form.rows.filter((_, n) => n !== i) })}>Remove step</button>}
        </fieldset>
      ))}
      <button type="button" className="btn btn-secondary" onClick={() => set({ rows: [...form.rows, ROW] })}>Add step</button>
    </div>
  );
}

function NewAssessment({ projectId, options, onDone }: TabProps & { onDone: (id: string) => void }) {
  const draft = useDraft<Form>(`amnex:assessment:${projectId}`, EMPTY);
  const create = useAmnexAction(projectId, () => amnexApi.post<AmnexAssessment>(projectId, '/assessments', body(draft.form)),
    (a) => `${a.reference} saved as a draft.`, (a) => { draft.clear(); onDone(a.id); });
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
      <Fields form={draft.form} set={draft.set} options={options} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={!ready(draft.form) || create.isPending}>Save draft</button>
        <button type="button" className="btn btn-secondary" onClick={draft.clear}>Clear</button>
      </div>
    </form>
  );
}

function Lines({ rows, options }: { rows: AmnexAssessment['rows'] } & Pick<TabProps, 'options'>) {
  return (
    <ol className="space-y-4 text-sm">
      {rows.map((r, i) => (
        <li key={i} className="panel p-4 space-y-2">
          <p className="font-semibold">{i + 1}. {r.step || r.hazard}</p>
          {r.step && <p>{r.hazard}</p>}
          <p className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
            Initial <Risk likelihood={r.likelihood} severity={r.severity} matrix={options.matrix} />
            Residual <Risk likelihood={r.residualLikelihood} severity={r.residualSeverity} matrix={options.matrix} />
          </p>
          <ul className="space-y-2">{r.controls.map((c, n) => <li key={n}><span className="text-ink-500">{words(c.level)}:</span> {c.description}{c.owner ? ` (${c.owner})` : ''}</li>)}</ul>
        </li>
      ))}
    </ol>
  );
}

function OpenAssessment({ projectId, options, id, onCopied }: TabProps & { id: string; onCopied: (id: string) => void }) {
  const { access } = options;
  const q = useRecords<AmnexAssessment & { revisions: AmnexAssessmentRevision[] }>(projectId, `/assessments/${id}`);
  const [form, setForm] = useState<Form | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, `/assessments/${id}`, body(form!)), 'Saved.', () => setForm(null));
  const step = useAmnexAction(projectId, (v: { key: string; note: string }) => amnexApi.post(projectId, `/assessments/${id}/${v.key}`, { note: v.note || undefined }), 'Updated.');
  // A copy is a new draft with its own number and approval: nothing of the original's sign-off comes with it.
  const copy = useAmnexAction(projectId, () => amnexApi.post<AmnexAssessment>(projectId, '/assessments', body({ ...toForm(q.data!), title: `${q.data!.title} (copy)`.slice(0, 200), reviewDate: '' })),
    (r) => `${r.reference} created from ${q.data!.reference}.`, (r) => onCopied(r.id));
  const a = q.data;
  if (!a) return <Note>{q.isError ? 'Could not load this assessment.' : 'Loading…'}</Note>;
  if (form) {
    return (
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <Fields form={form} set={(p) => setForm({ ...form, ...p })} options={options} />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary" disabled={!ready(form) || save.isPending}>Save</button>
          <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
        </div>
      </form>
    );
  }
  const steps = [
    access.record && a.status === 'draft' && { key: 'submit', label: 'Send for approval', primary: true },
    access.manage && a.status === 'submitted' && { key: 'approve', label: 'Approve', primary: true },
    access.manage && a.status === 'submitted' && { key: 'return', label: 'Return', note: 'required' as const },
  ].filter((s): s is Exclude<typeof s, false> => !!s);
  const old = a.revisions.find((r) => r.revision === shown);
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><Status value={a.status} /><span className="text-xs text-ink-500">Revision {a.revision} · {ASSESSMENT_KIND_LABELS[a.kind]}</span></div>
        <p className="text-xs text-ink-500">
          {[a.activity, a.locationLabel, a.contractorName].filter(Boolean).join(' · ')}{a.activity || a.locationLabel || a.contractorName ? ' · ' : ''}
          Prepared by {a.createdByName ?? '—'} · {a.approvedAt ? `Approved by ${a.approvedByName ?? '—'} on ${day(a.approvedAt)}` : 'Not approved'} · Review: {day(a.reviewDate)}
        </p>
        {a.returnNote && <p className="text-sm text-warn">Returned: {a.returnNote}</p>}
      </div>
      <Lines rows={a.rows} options={options} />
      {access.record && a.status !== 'submitted' && (
        <button type="button" className="btn btn-secondary" onClick={() => setForm(toForm(a))}>{a.status === 'approved' ? 'Start a new revision' : 'Edit'}</button>
      )}
      {access.record && <button type="button" className="btn btn-secondary ml-2" disabled={copy.isPending} onClick={() => copy.mutate(undefined)}>Copy as new</button>}
      <Steps steps={steps} busy={step.isPending} onStep={(key, note) => step.mutate({ key, note })} />
      {a.revisions.length > 0 && (
        <div>
          <h4 className="field-label">Approved revisions</h4>
          <div className="flex flex-wrap gap-2">
            {a.revisions.map((r) => (
              <button key={r.revision} type="button" className="btn btn-secondary" aria-pressed={shown === r.revision} onClick={() => setShown(shown === r.revision ? null : r.revision)}>
                Rev {r.revision} · {day(r.approvedAt)}
              </button>
            ))}
          </div>
          {old && <div className="mt-4"><p className="text-xs text-ink-500 mb-2">As approved by {old.approvedByName ?? '—'}</p><Lines rows={old.rows} options={options} /></div>}
        </div>
      )}
      <Evidence projectId={projectId} entity="assessment" id={a.id} canAdd={access.record} canRemove={access.manage} />
      <History projectId={projectId} entity="assessment" id={a.id} />
    </div>
  );
}

export default function AssessmentsTab({ projectId, options }: TabProps) {
  const q = useRecords<AmnexAssessment[]>(projectId, '/assessments');
  const { openId, open } = useOpenRecord();
  const current = q.data?.find((a) => a.id === openId);
  return (
    <Section title="Risk assessments, JSA and JHA"
      actions={options.access.record && <button type="button" className="btn btn-primary" onClick={() => open('new')}>New assessment</button>}>
      <ListState query={q} empty="No assessments yet." />
      <Rows>
        {q.data?.map((a) => (
          <Row key={a.id} reference={a.reference} title={a.title} meta={[ASSESSMENT_KIND_LABELS[a.kind], `Rev ${a.revision}`, a.contractorName, day(a.updatedAt)]}
            onOpen={() => open(a.id)} chips={<Status value={a.status} />} />
        ))}
      </Rows>
      <Modal open={openId === 'new'} onClose={() => open(null)} title="New assessment" wide>
        <NewAssessment projectId={projectId} options={options} onDone={open} />
      </Modal>
      <Modal open={!!openId && openId !== 'new'} onClose={() => open(null)} title={current?.title ?? 'Assessment'} eyebrow={current?.reference} wide>
        {openId && openId !== 'new' && <OpenAssessment key={openId} projectId={projectId} options={options} id={openId} onCopied={open} />}
      </Modal>
    </Section>
  );
}
