import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ASSIGNEE_TASK_STATUSES, TASK_STATUSES, type TaskStatus } from '@engineeringos/types';
import { StatusBadge } from '../ui/Badge';
import { Textarea } from '../ui/Field';
import { addTaskUpdate, listTaskUpdates, updateMyTask, type UserTask } from '../../lib/api/workspace.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { useInvalidateWorkspace } from '../command-center/hooks';
import { TASK_STATUS_TONE, taskStatusLabel } from '../../lib/task-status';
import { meKeys } from '../../lib/query-keys';

// A delegated task, read side and answer side (owner, 23 Dec 2026).
//
// The person a task was given to does not edit it. They read what was asked and answer: a status (In progress,
// Blocked, Done) with a written reply. Every answer is kept, oldest first, so the person who assigned it sees what was
// said and when, the way Procore and ACC keep an assignee's responses in the item's activity rather than letting them
// overwrite the item. The person who assigned it can reply and send it back. The Technical Manager and Super Admin
// read the same history without posting.

export type TaskRole = 'assignee' | 'assigner' | 'viewer';

const PRIORITY_TONE = { critical: 'critical', high: 'danger', medium: 'warning', low: 'neutral' } as const;

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** What was asked, shown read-only to the person doing it and to the overseers. Steps can be ticked by the assignee. */
export function TaskSummary({ task, role }: { task: UserTask; role: TaskRole }) {
  const invalidate = useInvalidateWorkspace();
  const [steps, setSteps] = useState(task.steps ?? []);
  const tick = useMutation({
    mutationFn: (next: typeof steps) => updateMyTask(task.id, { steps: next }),
    onSuccess: invalidate,
    onError: (e) => { setSteps(task.steps ?? []); showToast(apiErrorMessage(e), 'danger'); },
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={TASK_STATUS_TONE[task.status]} label={taskStatusLabel(task.status)} dot />
        <StatusBadge tone={PRIORITY_TONE[task.priority]} label={`${task.priority.charAt(0).toUpperCase()}${task.priority.slice(1)} priority`} />
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <Fact label={role === 'assignee' ? 'From' : 'Assigned by'} value={task.assignedByName ?? (task.assignedById ? 'A colleague' : task.assigneeName ?? '')} />
        <Fact label="Assigned to" value={task.assigneeName ?? ''} />
        <Fact label="Due" value={task.dueDate ? `${task.dueDate}${task.dueTime ? ` ${task.dueTime}` : ''}` : 'No due date'} />
        <Fact label="Project" value={task.projectName ?? 'No project'} />
      </dl>
      {task.description && <Block label="What is needed" text={task.description} />}
      {task.notes && <Block label={role === 'assignee' ? 'Notes from the person who assigned it' : 'Notes'} text={task.notes} />}
      {task.sourceUrl && (
        <p className="text-sm"><a href={task.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-blueprint break-all">Open the linked email or document</a></p>
      )}
      {steps.length > 0 && (
        <fieldset>
          <legend className="field-label">Steps</legend>
          <ul className="space-y-2">
            {steps.map((st, i) => (
              <li key={i} className="flex items-center gap-2 text-sm text-ink-100">
                <input type="checkbox" checked={st.done} disabled={role !== 'assignee' || tick.isPending} aria-label={`Step ${i + 1} done: ${st.text}`}
                  onChange={(e) => { const next = steps.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)); setSteps(next); tick.mutate(next); }}
                  className="w-5 h-5 shrink-0 accent-[rgb(var(--rc-signal))]" />
                <span className={st.done ? 'line-through text-ink-500' : ''}>{st.text}</span>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="text-ink-100 truncate">{value}</dd>
    </div>
  );
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <p className="text-sm text-ink-100 whitespace-pre-line break-words">{text}</p>
    </div>
  );
}

/** The answers and status changes on a task, and (for the two people on it) the box to add one. */
export function TaskActivity({ task, role }: { task: UserTask; role: TaskRole }) {
  const qc = useQueryClient();
  const invalidate = useInvalidateWorkspace();
  const key = ['me', 'tasks', task.id, 'updates'];
  const history = useQuery({ queryKey: key, queryFn: () => listTaskUpdates(task.id) });
  const choices: readonly TaskStatus[] = role === 'assignee' ? ASSIGNEE_TASK_STATUSES : TASK_STATUSES;
  const [status, setStatus] = useState<TaskStatus | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () => addTaskUpdate(task.id, { ...(status ? { status } : {}), ...(message.trim() ? { message: message.trim() } : {}) }),
    onSuccess: () => {
      setStatus(null); setMessage(''); setError(null);
      void qc.invalidateQueries({ queryKey: key });
      invalidate();
      showToast(role === 'assignee' ? `Answer sent to ${task.assignedByName ?? 'the person who assigned it'}` : `Reply sent to ${task.assigneeName ?? 'the assignee'}`, 'success');
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!message.trim() && !status) return setError(role === 'assignee' ? 'Write your answer or choose a status.' : 'Write a reply or choose a status.');
    if (status === 'blocked' && !message.trim()) return setError('Say what is blocking it, so they can help.');
    send.mutate();
  };
  const updates = history.data?.updates ?? [];

  return (
    <section aria-label="Answers and status history" className="space-y-4 border-t border-ink-100/10 pt-4">
      <h3 className="text-sm font-semibold text-ink-100">{role === 'assignee' ? 'Your answers' : 'Answers and status history'}</h3>
      {history.isLoading && <p className="text-sm text-ink-500">Loading history…</p>}
      {history.isError && <p className="text-sm text-danger">Couldn't load the history.</p>}
      {history.data && updates.length === 0 && (
        <p className="text-sm text-ink-500">{role === 'assignee' ? 'No answer yet. Your answer and status go to the person who assigned this task.' : 'No answer yet.'}</p>
      )}
      {updates.length > 0 && (
        <ol className="space-y-2">
          {updates.map((u) => (
            <li key={u.id} className="rounded-lg border border-ink-100/10 p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
                <span className="font-semibold text-ink-100">{u.authorName || 'Someone'}</span>
                <span>{u.authorRole === 'assignee' ? 'assignee' : u.authorRole === 'assigner' ? 'assigned it' : ''}</span>
                <span aria-hidden="true">·</span>
                <time dateTime={u.createdAt}>{when(u.createdAt)}</time>
                {u.statusTo && (
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden="true">·</span>
                    {u.statusFrom && <span>{taskStatusLabel(u.statusFrom)} to</span>}
                    <StatusBadge tone={TASK_STATUS_TONE[u.statusTo]} label={taskStatusLabel(u.statusTo)} />
                  </span>
                )}
              </div>
              {u.message && <p className="text-sm text-ink-100 whitespace-pre-line break-words">{u.message}</p>}
            </li>
          ))}
        </ol>
      )}

      {role !== 'viewer' && (
        <form onSubmit={submit} className="space-y-4" aria-label={role === 'assignee' ? 'Answer this task' : 'Reply on this task'}>
          <div role="radiogroup" aria-label="Status" className="chip-row">
            {choices.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(status === s ? null : s)}
                className={`shrink-0 h-10 px-4 rounded-full text-sm font-medium border ${status === s ? 'bg-signal text-on-signal border-transparent' : 'border-ink-100/15 text-ink-300 hover:text-ink-100'}`}>
                {s === task.status ? `${taskStatusLabel(s)} (now)` : taskStatusLabel(s)}
              </button>
            ))}
          </div>
          <Textarea label={role === 'assignee' ? 'Your answer' : 'Reply'} rows={3} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder={role === 'assignee' ? 'What you did, what you found, or what you need' : 'Your reply to the assignee'} />
          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="flex justify-end">
            <button type="submit" disabled={send.isPending} className="btn-primary">{send.isPending ? 'Sending…' : role === 'assignee' ? 'Send answer' : 'Send reply'}</button>
          </div>
        </form>
      )}
      {role === 'viewer' && <p className="text-xs text-ink-500">You can see this task because you oversee the project. Only the person who assigned it can change it.</p>}
    </section>
  );
}

/** The whole read-and-answer view, kept fresh from the history read (status and last answer change while it is open). */
export function TaskReadView({ task, role }: { task: UserTask; role: Exclude<TaskRole, 'assigner'> }) {
  const history = useQuery({ queryKey: meKeys.taskUpdates(task.id), queryFn: () => listTaskUpdates(task.id) });
  const current = history.data?.task ?? task;
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-bold text-ink-100 break-words">{current.title}</h2>
      <TaskSummary key={`${current.id}-${current.updatedAt}`} task={current} role={role} />
      <TaskActivity task={current} role={role} />
    </div>
  );
}
