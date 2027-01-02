import { useState } from 'react';
import { ACTION_TYPES, FINDING_SEVERITIES, type ActionSource, type ActionType, type FindingSeverity } from '@engineeringos/types';
import { amnexApi, type AmnexAction } from '../../lib/api/amnex.api';
import { useAuthStore } from '../../store/auth.store';
import { Modal } from '../../components/ui/Modal';
import { Input, SelectField, Textarea } from '../../components/ui/Field';
import { FilterTabs } from '../../components/layout/PageTabs';
import {
  day, Evidence, History, ListState, Note, PersonField, Row, Rows, Section, Status, Steps,
  useAmnexAction, useDraft, useOpenRecord, useRecords, words, type TabProps,
} from './common';

const EMPTY = { title: '', description: '', actionType: 'corrective' as ActionType, priority: 'medium' as FindingSeverity, assigneeId: '', contractorId: '', dueDate: '', clientRequestId: '' };
type Form = typeof EMPTY;
interface Source { sourceType: ActionSource; sourceId?: string | null }
const body = (f: Form, source: Source) => ({
  ...source, title: f.title.trim(), description: f.description.trim() || null, actionType: f.actionType, priority: f.priority,
  assigneeId: f.assigneeId || null, contractorId: f.contractorId || null, dueDate: f.dueDate || null,
  ...(f.clientRequestId ? { clientRequestId: f.clientRequestId } : {}),
});

function Fields({ form, set, options }: { form: Form; set: (p: Partial<Form>) => void } & Pick<TabProps, 'options'>) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><Input label="Action needed" value={form.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} /></div>
      <div className="sm:col-span-2"><Textarea label="Details" requirement="optional" rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} /></div>
      <SelectField label="Type" value={form.actionType} onChange={(e) => set({ actionType: e.target.value as ActionType })}>
        {ACTION_TYPES.map((t) => <option key={t} value={t}>{words(t)}</option>)}
      </SelectField>
      <SelectField label="Priority" value={form.priority} onChange={(e) => set({ priority: e.target.value as FindingSeverity })}>
        {FINDING_SEVERITIES.map((s) => <option key={s} value={s}>{words(s)}</option>)}
      </SelectField>
      <PersonField label="Responsible person" options={options} value={form.assigneeId} onChange={(assigneeId) => set({ assigneeId })} />
      <SelectField label="Contractor" requirement="optional" value={form.contractorId} onChange={(e) => set({ contractorId: e.target.value })}>
        <option value="">Main contractor</option>
        {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </SelectField>
      <Input label="Due date" requirement="optional" type="date" value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
    </div>
  );
}

export function ActionForm({ projectId, options, source, onDone }: TabProps & { source: Source; onDone: () => void }) {
  const draft = useDraft<Form>(`amnex:action:${projectId}:${source.sourceId ?? source.sourceType}`, EMPTY);
  const create = useAmnexAction(projectId, () => amnexApi.post<AmnexAction>(projectId, '/actions', body(draft.form, source)),
    (a) => `${a.reference} raised.`, () => { draft.clear(); onDone(); });
  return (
    <div className="space-y-4">
      <Fields form={draft.form} set={draft.set} options={options} />
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={!draft.form.title.trim() || create.isPending} onClick={() => create.mutate(undefined)}>Raise action</button>
        <button type="button" className="btn btn-secondary" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

// Where an action can be raised by hand here. Inspection and incident actions are raised from their own records.
const MANUAL_SOURCES: [ActionSource, string][] = [['manual', 'Site observation'], ['audit', 'Audit'], ['environmental', 'Environmental observation'], ['management_review', 'Management review']];

function NewAction(props: TabProps & { onDone: () => void }) {
  const [sourceType, setSourceType] = useState<ActionSource>('manual');
  return (
    <div className="space-y-4">
      <SelectField label="Where it comes from" value={sourceType} onChange={(e) => setSourceType(e.target.value as ActionSource)}>
        {MANUAL_SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </SelectField>
      <ActionForm {...props} source={{ sourceType }} />
    </div>
  );
}

function OpenAction({ projectId, options, action }: TabProps & { action: AmnexAction }) {
  const { access } = options;
  const userId = useAuthStore((s) => s.user?.id);
  const mine = action.assigneeId === userId;
  const [form, setForm] = useState<Form | null>(null);
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, `/actions/${action.id}`, body(form!, { sourceType: action.sourceType, sourceId: action.sourceId })), 'Saved.', () => setForm(null));
  const step = useAmnexAction(projectId, (v: { key: string; note: string }) => amnexApi.post(projectId, `/actions/${action.id}/${v.key}`, { note: v.note || undefined }), 'Updated.');
  if (form) {
    return (
      <div className="space-y-4">
        <Fields form={form} set={(p) => setForm({ ...form, ...p })} options={options} />
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary" disabled={!form.title.trim() || save.isPending} onClick={() => save.mutate(undefined)}>Save</button>
          <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
        </div>
      </div>
    );
  }
  const working = action.status === 'open' || action.status === 'in_progress';
  const steps = [
    working && (mine || access.record) && { key: 'complete', label: 'Mark done', primary: true, note: 'optional' as const },
    working && (mine || access.record) && { key: 'progress', label: 'Add progress', note: 'required' as const },
    access.manage && action.status === 'pending_verification' && { key: 'verify', label: 'Verify and close', primary: true, note: 'optional' as const },
    access.manage && action.status === 'pending_verification' && { key: 'reject', label: 'Send back', note: 'required' as const },
    access.manage && action.status === 'closed' && { key: 'reopen', label: 'Reopen', note: 'required' as const },
  ].filter((s): s is Exclude<typeof s, false> => !!s);
  return (
    <div className="space-y-6">
      <div className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center gap-2"><Status value={action.status} /><span className="text-xs text-ink-500">{words(action.actionType)} · {words(action.priority)} priority · open {action.ageDays} days</span></div>
        {action.description && <p className="whitespace-pre-wrap">{action.description}</p>}
        <p className="text-xs text-ink-500">
          {[action.sourceReference ? `From ${action.sourceReference}` : words(action.sourceType), `Responsible: ${action.assigneeName ?? 'not assigned'}`, action.contractorName, `Due ${day(action.dueDate)}`].filter(Boolean).join(' · ')}
        </p>
        {action.overdueDays > 0 && <p className="text-danger">{action.overdueDays} days overdue</p>}
        {action.verifiedByName && <p className="text-xs text-ink-500">Verified by {action.verifiedByName} on {day(action.closedAt)}</p>}
        {action.status === 'pending_verification' && <Note>Someone other than the person who did the work verifies it.</Note>}
      </div>
      {access.record && working && (
        <button type="button" className="btn btn-secondary" onClick={() => setForm({
          title: action.title, description: action.description ?? '', actionType: action.actionType, priority: action.priority,
          assigneeId: action.assigneeId ?? '', contractorId: action.contractorId ?? '', dueDate: action.dueDate ?? '', clientRequestId: '',
        })}>Edit or reassign</button>
      )}
      <Evidence projectId={projectId} entity="action" id={action.id} canAdd={mine || access.record} canRemove={access.manage} />
      <Steps steps={steps} busy={step.isPending} onStep={(key, note) => step.mutate({ key, note })} />
      <History projectId={projectId} entity="action" id={action.id} />
    </div>
  );
}

type Filter = 'all' | 'mine' | 'overdue' | 'verify' | 'closed';
const PARAMS: Record<Filter, object | undefined> = { all: undefined, mine: { mine: 'true' }, overdue: { overdue: 'true' }, verify: { status: 'pending_verification' }, closed: { status: 'closed' } };

export default function ActionsTab({ projectId, options }: TabProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const q = useRecords<AmnexAction[]>(projectId, '/actions', PARAMS[filter]);
  const { openId, open } = useOpenRecord();
  // Read on its own, so a notification opens it even when the chosen filter leaves it out.
  const one = useRecords<AmnexAction[]>(projectId, '/actions');
  const current = one.data?.find((a) => a.id === openId);
  return (
    <Section title="Corrective and preventive actions"
      actions={options.access.record && <button type="button" className="btn btn-primary" onClick={() => open('new')}>New action</button>}>
      <FilterTabs label="Show" value={filter} onChange={setFilter}
        tabs={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Mine' }, { value: 'overdue', label: 'Overdue' }, { value: 'verify', label: 'To verify' }, { value: 'closed', label: 'Closed' }]} />
      <ListState query={q} empty="No actions here." />
      <Rows>
        {q.data?.map((a) => (
          <Row key={a.id} reference={a.reference} title={a.title} meta={[a.sourceReference, a.assigneeName ?? 'Not assigned', `Due ${day(a.dueDate)}`]} onOpen={() => open(a.id)}
            chips={<>{a.overdueDays > 0 && <span className="text-xs text-danger">{a.overdueDays} days overdue</span>}<Status value={a.status} /></>} />
        ))}
      </Rows>
      <Modal open={openId === 'new'} onClose={() => open(null)} title="New action" wide>
        <NewAction projectId={projectId} options={options} onDone={() => open(null)} />
      </Modal>
      <Modal open={!!current} onClose={() => open(null)} title={current?.title ?? ''} eyebrow={current?.reference} wide>
        {current && <OpenAction key={current.id} projectId={projectId} options={options} action={current} />}
      </Modal>
    </Section>
  );
}
