import { useState } from 'react';
import {
  CHECK_TYPES, FINDING_SEVERITIES, inspectionProblems, isItemShown,
  type CheckType, type ChecklistItem, type FindingSeverity, type InspectionAnswer, type InspectionAnswers,
} from '@engineeringos/types';
import { amnexApi, type AmnexInspection, type AmnexTemplate } from '../../lib/api/amnex.api';
import { Modal } from '../../components/ui/Modal';
import { Input, SelectField, Textarea } from '../../components/ui/Field';
import { Listbox } from '../../components/ui/Listbox';
import { loadSavedForm, saveForm } from '../../lib/saved-form';
import {
  day, Evidence, History, ListState, moment, Note, PersonField, placeBody, PlaceFields, Row, Rows, Section, Status, Steps,
  useAmnexAction, useDraft, useOpenRecord, useRecords, words, type Place, type TabProps,
} from './common';

const ANSWERS = [['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']] as const;

function Check({ item, answer, onChange, options }: { item: ChecklistItem; answer: InspectionAnswer; onChange: (a: InspectionAnswer) => void } & Pick<TabProps, 'options'>) {
  const set = (patch: Partial<InspectionAnswer>) => onChange({ ...answer, ...patch });
  return (
    <fieldset className="panel p-4 space-y-4 min-w-0">
      <legend className="sr-only">{item.label}</legend>
      <p className="text-sm font-semibold">{item.label}{item.required === false && <span className="font-normal text-ink-500"> (optional)</span>}</p>
      {item.type === 'pass_fail' ? (
        <div className="grid grid-cols-3 gap-2">
          {ANSWERS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={answer.value === value} aria-label={`${item.label}: ${label}`} onClick={() => set({ value })}
              className={`btn justify-center ${answer.value !== value ? 'btn-secondary' : value === 'fail' ? 'btn-danger' : `btn-secondary ${value === 'pass' ? '!bg-ok/20 !border-ok !text-ok' : '!bg-base-700 !border-ink-500'}`}`}>{label}</button>
          ))}
        </div>
      ) : item.type === 'choice' ? (
        <Listbox aria-label={item.label} value={answer.value} onChange={(e) => set({ value: e.target.value })}>
          <option value="">Choose</option>
          {item.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </Listbox>
      ) : (
        <input aria-label={item.label} className="field-input" type={item.type === 'text' ? 'text' : item.type} value={answer.value} onChange={(e) => set({ value: e.target.value })} />
      )}
      {item.type === 'pass_fail' && answer.value === 'fail' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Textarea label="What failed?" rows={2} value={answer.note ?? ''} onChange={(e) => set({ note: e.target.value })} /></div>
          <SelectField label="Severity" value={answer.severity ?? ''} onChange={(e) => set({ severity: (e.target.value || undefined) as FindingSeverity | undefined })}>
            <option value="">Choose</option>
            {FINDING_SEVERITIES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
          </SelectField>
          <PersonField label="Who fixes it" options={options} value={answer.assigneeId ?? ''} onChange={(assigneeId) => set({ assigneeId: assigneeId || null })} />
          <SelectField label="Contractor" requirement="optional" value={answer.contractorId ?? ''} onChange={(e) => set({ contractorId: e.target.value || null })}>
            <option value="">Same as inspection</option>
            {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectField>
          <Input label="Fix by" requirement="optional" type="date" value={answer.dueDate ?? ''} onChange={(e) => set({ dueDate: e.target.value || null })} />
        </div>
      )}
    </fieldset>
  );
}

const blankAnswer: InspectionAnswer = { value: '' };

function Fill({ projectId, options, inspection }: TabProps & { inspection: AmnexInspection }) {
  // Answers are also kept on this device, so a lost signal or a switch of project loses nothing.
  const key = `amnex:inspection:${inspection.id}`;
  const [state, setState] = useState(() => loadSavedForm(key, {
    answers: inspection.answers as InspectionAnswers, locationId: inspection.locationId ?? '', area: inspection.area ?? '',
    contractorId: inspection.contractorId ?? '', signedName: '',
  }));
  const update = (patch: Partial<typeof state>) => setState((s) => { const next = { ...s, ...patch }; saveForm(key, next); return next; });
  const payload = () => ({ answers: state.answers, ...placeBody(state as Place) });
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, `/inspections/${inspection.id}`, payload()), 'Saved.');
  const submit = useAmnexAction(projectId, async () => {
    await amnexApi.put(projectId, `/inspections/${inspection.id}`, payload());
    return amnexApi.post<AmnexInspection>(projectId, `/inspections/${inspection.id}/submit`, { signedName: state.signedName.trim() });
  }, (r) => `${r.reference} submitted${r.failCount ? `: ${r.failCount} action(s) raised` : ''}.`, () => localStorage.removeItem(key));
  const problems = inspectionProblems(inspection.items, state.answers);
  const shown = inspection.items.filter((i) => isItemShown(i, state.answers));
  return (
    <div className="space-y-4">
      {inspection.reviewNote && <p className="text-sm text-warn">Returned: {inspection.reviewNote}</p>}
      <PlaceFields options={options} value={state as Place} onChange={update} />
      {shown.map((item) => (
        <Check key={item.id} item={item} options={options} answer={state.answers[item.id] ?? blankAnswer}
          onChange={(a) => update({ answers: { ...state.answers, [item.id]: a } })} />
      ))}
      <Input label="Sign with your full name" value={state.signedName} onChange={(e) => update({ signedName: e.target.value })} />
      {problems.length > 0 && <Note>{problems.length} item(s) still to answer. First: {problems[0]}</Note>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={problems.length > 0 || !state.signedName.trim() || submit.isPending} onClick={() => submit.mutate(undefined)}>Sign and submit</button>
        <button type="button" className="btn btn-secondary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save draft</button>
      </div>
    </div>
  );
}

function OpenInspection({ projectId, options, id, userMayFill }: TabProps & { id: string; userMayFill: boolean }) {
  const { access } = options;
  const q = useRecords<AmnexInspection>(projectId, `/inspections/${id}`);
  const review = useAmnexAction(projectId, (v: { key: string; note: string }) => amnexApi.post(projectId, `/inspections/${id}/${v.key}`, { note: v.note || undefined }), 'Updated.');
  const i = q.data;
  if (!i) return <Note>{q.isError ? 'Could not load this inspection.' : 'Loading…'}</Note>;
  const editable = userMayFill && (i.status === 'draft' || i.status === 'returned');
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Status value={i.status} />
        <span className="text-xs text-ink-500">Checklist version {i.templateVersion} · {i.inspectorName ?? '—'} · {day(i.createdAt)}</span>
      </div>
      {editable ? <Fill key={`${i.id}:${i.status}`} projectId={projectId} options={options} inspection={i} /> : (
        <>
          <p className="text-sm">{i.passCount} passed · {i.failCount} failed{i.signedName ? ` · Signed ${i.signedName}, ${moment(i.signedAt!)}` : ''}</p>
          <p className="text-xs text-ink-500">{[i.locationLabel, i.area, i.contractorName].filter(Boolean).join(' · ')}</p>
          <ul className="divide-y divide-base-600/60 text-sm">
            {i.items.filter((item) => isItemShown(item, i.answers)).map((item) => {
              const a = i.answers[item.id];
              return (
                <li key={item.id} className="py-2">
                  <div className="flex justify-between gap-4">
                    <span>{item.label}</span>
                    <span className={`shrink-0 font-semibold ${a?.value === 'fail' ? 'text-danger' : ''}`}>{ANSWERS.find(([v]) => v === a?.value)?.[1] ?? a?.value ?? '—'}</span>
                  </div>
                  {a?.value === 'fail' && <p className="text-xs text-ink-500">{words(a.severity ?? '')}: {a.note}</p>}
                </li>
              );
            })}
          </ul>
          {i.reviewedByName && <p className="text-xs text-ink-500">Reviewed by {i.reviewedByName}{i.reviewNote ? `: ${i.reviewNote}` : ''}</p>}
        </>
      )}
      <Steps busy={review.isPending} onStep={(key, note) => review.mutate({ key, note })}
        steps={access.manage && i.status === 'submitted' ? [{ key: 'approve', label: 'Approve', primary: true }, { key: 'return', label: 'Return', note: 'required' }] : []} />
      <Evidence projectId={projectId} entity="inspection" id={i.id} canAdd={access.record} canRemove={access.manage} />
      <History projectId={projectId} entity="inspection" id={i.id} />
    </div>
  );
}

function StartInspection({ projectId, options, templates, onDone }: TabProps & { templates: AmnexTemplate[]; onDone: (id: string) => void }) {
  const draft = useDraft(`amnex:start:${projectId}`, { templateId: '', locationId: '', area: '', contractorId: '', clientRequestId: '' });
  const published = templates.filter((t) => t.status === 'published');
  const chosen = published.find((t) => t.id === draft.form.templateId);
  const start = useAmnexAction(projectId,
    () => amnexApi.post<AmnexInspection>(projectId, '/inspections', { templateId: chosen!.id, ...placeBody(draft.form), clientRequestId: draft.form.clientRequestId }),
    undefined, (r) => { draft.clear(); onDone(r.id); });
  if (!published.length) return <Note>No checklist is published yet. {options.access.manage ? 'Add the standard checklists below.' : 'Ask an HSE lead to add one.'}</Note>;
  return (
    <div className="space-y-4">
      <SelectField label="Checklist" value={chosen?.id ?? ''} onChange={(e) => draft.set({ templateId: e.target.value })}>
        <option value="">Choose a checklist</option>
        {published.map((t) => <option key={t.id} value={t.id}>{t.name} (v{t.version})</option>)}
      </SelectField>
      <PlaceFields options={options} value={draft.form} onChange={draft.set} />
      <button type="button" className="btn btn-primary" disabled={!chosen || start.isPending} onClick={() => start.mutate(undefined)}>Start inspection</button>
    </div>
  );
}

// ── Checklist builder ──
const newId = () => `c${crypto.randomUUID().slice(0, 8)}`;

function Builder({ projectId, template, onClose }: { projectId: string; template: AmnexTemplate | null; onClose: () => void }) {
  const [name, setName] = useState(template?.name ?? '');
  const [items, setItems] = useState<ChecklistItem[]>(template?.items ?? [{ id: newId(), label: '', type: 'pass_fail' }]);
  const set = (i: number, patch: Partial<ChecklistItem>) => setItems(items.map((item, n) => (n === i ? { ...item, ...patch } : item)));
  const payload = () => ({
    name: name.trim(),
    items: items.filter((i) => i.label.trim()).map((i) => ({
      id: i.id, label: i.label.trim(), type: i.type, ...(i.required === false ? { required: false } : {}),
      ...(i.type === 'choice' ? { options: (i.options ?? []).map((o) => o.trim()).filter(Boolean) } : {}),
      ...(i.section ? { section: i.section } : {}), ...(i.showIf ? { showIf: i.showIf } : {}),
    })),
  });
  const persist = () => (template ? amnexApi.put<AmnexTemplate>(projectId, `/templates/${template.id}`, payload()) : amnexApi.post<AmnexTemplate>(projectId, '/templates', payload()));
  const save = useAmnexAction(projectId, persist, 'Saved as a draft.', onClose);
  const publish = useAmnexAction(projectId, async () => { const saved = await persist(); return amnexApi.post(projectId, `/templates/${saved.id}/publish`); }, 'Published.', onClose);
  const ok = !!name.trim() && items.some((i) => i.label.trim());
  return (
    <div className="space-y-4">
      {template?.status === 'published' && <Note>Saving starts version {template.version + 1}. Inspections already made keep the version they used.</Note>}
      <Input label="Checklist name" value={name} onChange={(e) => setName(e.target.value)} />
      {items.map((item, i) => {
        const earlier = items.slice(0, i).filter((p) => p.type === 'pass_fail' && p.label.trim());
        return (
          <fieldset key={item.id} className="panel p-4 grid gap-4 sm:grid-cols-2 min-w-0">
            <legend className="field-label">Check {i + 1}</legend>
            <div className="sm:col-span-2"><Input label="Question" value={item.label} onChange={(e) => set(i, { label: e.target.value })} /></div>
            <SelectField label="Answer type" value={item.type} onChange={(e) => set(i, { type: e.target.value as CheckType })}>
              {CHECK_TYPES.map((t) => <option key={t} value={t}>{words(t)}</option>)}
            </SelectField>
            <SelectField label="Show only when" requirement="optional" value={item.showIf?.item ?? ''}
              onChange={(e) => set(i, { showIf: e.target.value ? { item: e.target.value, equals: 'fail' } : undefined })}>
              <option value="">Always</option>
              {earlier.map((p) => <option key={p.id} value={p.id}>“{p.label}” fails</option>)}
            </SelectField>
            {item.type === 'choice' && <div className="sm:col-span-2"><Input label="Options, separated by commas" value={(item.options ?? []).join(',')} onChange={(e) => set(i, { options: e.target.value.split(',') })} /></div>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.required !== false} onChange={(e) => set(i, { required: e.target.checked })} /> Required</label>
            <button type="button" className="btn btn-secondary justify-self-end" onClick={() => setItems(items.filter((_, n) => n !== i))}>Remove</button>
          </fieldset>
        );
      })}
      <button type="button" className="btn btn-secondary" onClick={() => setItems([...items, { id: newId(), label: '', type: 'pass_fail' }])}>Add check</button>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={!ok || publish.isPending} onClick={() => publish.mutate(undefined)}>Publish</button>
        <button type="button" className="btn btn-secondary" disabled={!ok || save.isPending} onClick={() => save.mutate(undefined)}>Save draft</button>
      </div>
    </div>
  );
}

export default function InspectionsTab({ projectId, options }: TabProps) {
  const q = useRecords<AmnexInspection[]>(projectId, '/inspections');
  const templates = useRecords<AmnexTemplate[]>(projectId, '/templates');
  const standard = useAmnexAction(projectId, () => amnexApi.post(projectId, '/templates/standard'), 'Standard checklists added.');
  const { openId, open } = useOpenRecord();
  const [editing, setEditing] = useState<AmnexTemplate | 'new' | null>(null);
  const current = q.data?.find((i) => i.id === openId);
  const { access } = options;
  return (
    <div className="space-y-4">
      <Section title="Site inspections" actions={access.record && <button type="button" className="btn btn-primary" onClick={() => open('new')}>Start inspection</button>}>
        <ListState query={q} empty="No inspections yet." />
        <Rows>
          {q.data?.map((i) => (
            <Row key={i.id} reference={i.reference} title={i.templateName} meta={[i.locationLabel || i.area, i.contractorName, i.inspectorName, day(i.createdAt)]} onOpen={() => open(i.id)}
              chips={<>{i.failCount > 0 && <span className="text-xs text-danger">{i.failCount} failed</span>}<Status value={i.status} /></>} />
          ))}
        </Rows>
      </Section>
      {access.manage && (
        <Section title="Checklists" actions={<>
          <button type="button" className="btn btn-secondary" disabled={standard.isPending} onClick={() => standard.mutate(undefined)}>Add standard checklists</button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing('new')}>New checklist</button>
        </>}>
          <ListState query={templates} empty="No checklists yet." />
          <Rows>
            {templates.data?.map((t) => (
              <Row key={t.id} reference={`Version ${t.version}`} title={t.name} meta={[`${t.items.length} checks`]} onOpen={() => setEditing(t)} chips={<Status value={t.status} />} />
            ))}
          </Rows>
        </Section>
      )}
      <Modal open={openId === 'new'} onClose={() => open(null)} title="Start inspection" wide>
        <StartInspection projectId={projectId} options={options} templates={templates.data ?? []} onDone={open} />
      </Modal>
      <Modal open={!!openId && openId !== 'new'} onClose={() => open(null)} title={current?.templateName ?? 'Inspection'} eyebrow={current?.reference} wide>
        {openId && openId !== 'new' && current && (
          <OpenInspection key={openId} projectId={projectId} options={options} id={openId} userMayFill={access.record} />
        )}
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Checklist" wide>
        {editing && <Builder projectId={projectId} template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}
