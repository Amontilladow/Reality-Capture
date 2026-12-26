import { AnimatedButton } from '../ui/AnimatedIcon';
import { confirmDialog } from '../../store/confirm.store';
import aTrash from 'react-useanimations/lib/trash2';
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Input, Textarea } from '../ui/Field';
import { Listbox } from '../ui/Listbox';
import { TimeOfDayField } from '../ui/TimeOfDayField';
import { createMyTask, updateMyTask, deleteMyTask, type UserTask, type UserTaskInput, type TaskStep } from '../../lib/api/workspace.api';
import { listProjects, getAssignableMembers } from '../../lib/api/projects.api';
import { canDelegateTasks } from '@engineeringos/types';
import { useAuthStore } from '../../store/auth.store';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { useInvalidateWorkspace } from '../command-center/hooks';
import { projectKeys } from '../../lib/query-keys';
import { TaskActivity, TaskReadView } from './TaskActivity';

// Create or edit one of the caller's own tasks or reminders. These are
// private: only their owner ever sees them.
export function TaskFormModal({ open, onClose, task, defaults }: {
  open: boolean;
  onClose: () => void;
  task?: UserTask | null;
  defaults?: Partial<UserTaskInput>;
}) {
  const invalidate = useInvalidateWorkspace();
  const [form, setForm] = useState<UserTaskInput & { title: string }>(() => blank(defaults));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(task ? {
      kind: task.kind, title: task.title, description: task.description ?? '', notes: task.notes ?? '',
      dueDate: task.dueDate ?? '', dueTime: task.dueTime ?? '', priority: task.priority, status: task.status, projectId: task.projectId ?? '',
      repeatRule: task.repeatRule, steps: task.steps ?? [], sourceUrl: task.sourceUrl ?? '', remindMinutes: task.remindMinutes,
      assigneeId: task.assigneeId,
    } : blank(defaults));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task]);

  const projects = useQuery({ queryKey: projectKeys.picker(), queryFn: () => listProjects({ perPage: 100 }), enabled: open });

  const me = useAuthStore((s) => s.user);
  // A task someone else gave me is not mine to change: I read it and answer with a status (owner, 23 Dec 2026).
  const received = Boolean(task && task.mine && task.assignedById && task.assignedById !== me?.id);
  // A task I can see only because I oversee the project (Technical Manager, Super Admin): read only.
  const viewing = Boolean(task && !task.mine && task.assignedById !== me?.id);
  // A task I gave to someone else: I can still change it, and I see and reply to their answers.
  const gaveIt = Boolean(task && !task.mine && task.assignedById === me?.id);
  const canAssign = canDelegateTasks(me?.companyRole) && !received && form.kind === 'task';
  const members = useQuery({
    queryKey: projectKeys.assignableMembers(form.projectId ?? undefined),
    queryFn: () => getAssignableMembers(form.projectId as string),
    enabled: open && canAssign && Boolean(form.projectId),
  });

  const save = useMutation({
    mutationFn: () => {
      const body: UserTaskInput & { title: string } = {
        ...form,
        title: form.title.trim(),
        description: form.description || null,
        notes: form.notes || null,
        dueDate: form.dueDate || null,
        dueTime: form.dueDate && form.dueTime ? form.dueTime : null,
        projectId: form.projectId || null,
        repeatRule: form.dueDate ? form.repeatRule ?? null : null,
        steps: (form.steps ?? []).map((x) => ({ text: x.text.trim(), done: x.done })).filter((x) => x.text),
        sourceUrl: form.sourceUrl?.trim() || null,
        remindMinutes: form.dueDate ? form.remindMinutes ?? null : null,
        // Only people on the chosen project can be given the task; without a project it stays yours.
        assigneeId: canAssign && form.projectId && form.assigneeId ? form.assigneeId : undefined,
      };
      return task ? updateMyTask(task.id, body) : createMyTask(body);
    },
    onSuccess: () => {
      invalidate();
      showToast(task ? 'Saved' : form.kind === 'reminder' ? 'Reminder added' : 'Task added', 'success');
      onClose();
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteMyTask(task!.id),
    onSuccess: () => { invalidate(); showToast('Deleted', 'success'); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setStep = (i: number, patch: Partial<TaskStep>) => set('steps', (form.steps ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Give it a title.');
    if (form.kind === 'reminder' && !form.dueDate) return setError('A reminder needs a date.');
    if (form.sourceUrl?.trim() && !/^https?:\/\//i.test(form.sourceUrl.trim())) return setError('The link must start with http:// or https://.');
    save.mutate();
  };
  const isReminder = form.kind === 'reminder';

  if (task && (received || viewing)) {
    return (
      <Modal open={open} onClose={onClose} title={received ? `Task from ${task.assignedByName ?? 'a colleague'}` : 'Task'}>
        <div className="space-y-4">
          <TaskReadView key={task.id} task={task} role={received ? 'assignee' : 'viewer'} />
          <div className="flex justify-end pt-2">
            <button type="button" onClick={onClose} className="btn-secondary">Close</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title={task ? (isReminder ? 'Edit reminder' : 'Edit task') : isReminder ? 'New reminder' : 'New personal task'}>
      <form onSubmit={submit} className="space-y-4">
        {!task && (
          <div role="radiogroup" aria-label="Type" className="grid grid-cols-2 gap-2">
            {(['task', 'reminder'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => set('kind', k)}
                className={`h-10 rounded-lg border text-sm font-medium ${form.kind === k ? 'bg-signal text-on-signal border-transparent' : 'border-ink-100/15 text-ink-300 hover:text-ink-100'}`}>
                {k === 'task' ? 'Task' : 'Reminder'}
              </button>
            ))}
          </div>
        )}
        <Input label="Title" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={300} autoFocus placeholder={isReminder ? 'e.g. Call the façade supplier' : 'e.g. Review STR-204 Rev.03'} />
        <div className="grid grid-cols-2 gap-4">
          <Input label="Due date" requirement={isReminder ? 'required' : 'optional'} type="date" value={form.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value)} />
          <TimeOfDayField label="Time" requirement="optional" value={form.dueTime ?? ''} onChange={(next) => set('dueTime', next)} disabled={!form.dueDate} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="field-label">Priority</span>
            <Listbox value={form.priority} onChange={(e) => set('priority', e.target.value as UserTask['priority'])} aria-label="Priority" className="field-input">
              <option value="critical">Critical</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </Listbox>
          </label>
          <label className="block">
            <span className="field-label">Status</span>
            <Listbox value={form.status} onChange={(e) => set('status', e.target.value as UserTask['status'])} aria-label="Status" className="field-input">
              <option value="todo">To do</option><option value="in_progress">In progress</option><option value="blocked">Blocked</option><option value="done">Done</option>
            </Listbox>
          </label>
        </div>
        <label className="block">
          <span className="field-label">Project <span className="text-ink-500 font-normal">(optional)</span></span>
          <Listbox value={form.projectId ?? ''} onChange={(e) => set('projectId', e.target.value)} aria-label="Project" className="field-input">
            <option value="">No project</option>
            {(projects.data?.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Listbox>
        </label>
        {canAssign && (
          <label className="block">
            <span className="field-label">Assign to <span className="text-ink-500 font-normal">(optional)</span></span>
            <Listbox value={form.assigneeId ?? me?.id ?? ''} onChange={(e) => set('assigneeId', e.target.value || undefined)} aria-label="Assign to" className="field-input" disabled={!form.projectId}>
              <option value={me?.id ?? ''}>Myself</option>
              {(members.data ?? []).filter((m) => m.userId !== me?.id).map((m) => (
                <option key={m.userId} value={m.userId}>{`${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() || m.email}</option>
              ))}
            </Listbox>
            <span className="block text-xs text-ink-500 mt-2">{form.projectId ? 'Everyone on this project can be given the task. They get a notification and see the same task in their list.' : 'Choose a project first to give this task to someone else.'}</span>
          </label>
        )}
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="field-label">Repeat</span>
            <Listbox value={form.repeatRule ?? ''} onChange={(e) => set('repeatRule', (e.target.value || null) as UserTask['repeatRule'])} aria-label="Repeat" className="field-input" disabled={!form.dueDate}>
              <option value="">Does not repeat</option><option value="daily">Every day</option><option value="weekdays">Every weekday</option><option value="weekly">Every week</option><option value="monthly">Every month</option>
            </Listbox>
          </label>
          <label className="block">
            <span className="field-label">Remind me</span>
            <Listbox value={String(form.remindMinutes ?? '')} onChange={(e) => set('remindMinutes', e.target.value ? Number(e.target.value) : null)} aria-label="Remind me" className="field-input" disabled={!form.dueDate}>
              <option value="">No reminder</option><option value="5">5 minutes before</option><option value="15">15 minutes before</option><option value="30">30 minutes before</option><option value="60">1 hour before</option><option value="120">2 hours before</option><option value="1440">1 day before</option>
            </Listbox>
          </label>
        </div>
        <fieldset>
          <legend className="field-label">Steps <span className="text-ink-500 font-normal">(optional)</span></legend>
          <ul className="space-y-2">
            {(form.steps ?? []).map((st, i) => (
              <li key={i} className="flex items-center gap-2">
                <input type="checkbox" checked={st.done} aria-label={`Step ${i + 1} done`} onChange={(e) => setStep(i, { done: e.target.checked })} />
                <input className="field-input flex-1" value={st.text} maxLength={300} aria-label={`Step ${i + 1}`} onChange={(e) => setStep(i, { text: e.target.value })} />
                <button type="button" className="btn-ghost" aria-label={`Remove step ${i + 1}`} onClick={() => set('steps', (form.steps ?? []).filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
          {(form.steps ?? []).length < 50 && (
            <button type="button" className="btn-ghost mt-2" onClick={() => set('steps', [...(form.steps ?? []), { text: '', done: false }])}>Add a step</button>
          )}
        </fieldset>
        <Input label="Link" requirement="optional" type="url" value={form.sourceUrl ?? ''} onChange={(e) => set('sourceUrl', e.target.value)} placeholder="https://…" hint="Paste a link to the email, document or page this came from. Works with any mail system." />
        <Textarea label="Description" requirement="optional" rows={3} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
        <Textarea label="Notes" requirement="optional" rows={2} value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} hint={task && (task.assignedById || !task.mine) ? 'The person doing this task can read it. They answer below, not here.' : form.projectId && form.kind === 'task' ? "Visible to you, and to the project's Technical Manager and Super Admin." : 'Only you can see this.'} />
        {error && <p role="alert" className="field-error">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          {task && (
            <AnimatedButton animation={aTrash} interaction="hover" type="button" onClick={async () => { if (await confirmDialog({ message: 'Delete this task? This cannot be undone.', tone: 'danger' })) remove.mutate(); }} disabled={remove.isPending} className="btn-ghost text-danger mr-auto">Delete</AnimatedButton>
          )}
          <button type="button" onClick={onClose} className="btn-secondary ml-auto">Cancel</button>
          <button type="submit" disabled={save.isPending} className="btn-primary">{save.isPending ? 'Saving…' : task ? 'Save' : 'Add'}</button>
        </div>
      </form>
      {gaveIt && task && <div className="mt-6"><TaskActivity key={`${task.id}-activity`} task={task} role="assigner" /></div>}
    </Modal>
  );
}

function blank(d?: Partial<UserTaskInput>): UserTaskInput & { title: string } {
  return { kind: 'task', title: '', description: '', notes: '', dueDate: '', dueTime: '', priority: 'medium', status: 'todo', projectId: '', repeatRule: null, steps: [], sourceUrl: '', remindMinutes: null, ...d } as UserTaskInput & { title: string };
}
