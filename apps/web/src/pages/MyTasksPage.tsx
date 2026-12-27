import { Loading } from '../components/ui/AnimatedIcon';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { TaskFormModal } from '../components/workspace/TaskFormModal';
import { StatusBadge } from '../components/ui/Badge';
import { listMyTasks, listProjectTasks, updateMyTask, getWorkspace, type UserTask, type RankedItem } from '../lib/api/workspace.api';
import { canSeeAllProjectTasks } from '@engineeringos/types';
import { useAuthStore } from '../store/auth.store';
import { TASK_STATUS_TONE, taskStatusLabel } from '../lib/task-status';
import { recordHref, RECORD_LABEL, dueLabel } from '../lib/record-links';
import { buildMyDay, buildImportant, buildPlanned, PLANNED_GROUP_LABEL, type DayEntry } from '../lib/my-day';
import { usePreferences, useToday, useInvalidateWorkspace } from '../components/command-center/hooks';
import { meKeys } from '../lib/query-keys';

type View = 'myday' | 'important' | 'planned' | 'assigned' | 'personal' | 'reminders' | 'delegated' | 'done' | 'project';
const PRIORITY_TONE = { critical: 'critical', high: 'danger', medium: 'warning', low: 'neutral' } as const;

// My tasks: two clearly separate kinds of work. "Assigned to me" is
// project work other people gave you (it opens in its own module, where
// that module's permissions apply); "Personal" and "Reminders" are your
// own, private list, which you can edit and tick off here.
export default function MyTasksPage() {
  const { projectId } = useParams<{ projectId?: string }>();
  const [params] = useSearchParams();
  const [view, setView] = useState<View>(params.get('task') ? 'personal' : 'myday');
  const [editing, setEditing] = useState<UserTask | null>(null);
  const [creating, setCreating] = useState<null | 'task' | 'reminder'>(null);
  const [scope, setScope] = useState<'project' | 'all'>(projectId ? 'project' : 'all');
  const scopedProject = scope === 'project' ? projectId : undefined;
  const { hour12 } = usePreferences();
  const today = useToday();
  const invalidate = useInvalidateWorkspace();

  const me = useAuthStore((st) => st.user);
  // Technical Manager and Super Admin: every task on the project (checked again by the server).
  const oversee = canSeeAllProjectTasks(me?.companyRole);
  const tasks = useQuery({ queryKey: meKeys.tasks(), queryFn: () => listMyTasks() });
  const projectTasks = useQuery({ queryKey: meKeys.projectTasks(scopedProject ?? null), queryFn: () => listProjectTasks({ projectId: scopedProject }), enabled: oversee });
  const work = useQuery({ queryKey: meKeys.workspace(scopedProject ?? null), queryFn: () => getWorkspace(scopedProject) });
  const toggle = useMutation({
    mutationFn: (t: UserTask) => updateMyTask(t.id, { status: t.status === 'done' ? 'todo' : 'done' }),
    onSuccess: invalidate,
  });

  const highlighted = params.get('task');
  // A notification link (?task=id) opens that task, on the list it belongs to.
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (!highlighted || opened === highlighted) return;
    const t = tasks.data?.find((x) => x.id === highlighted) ?? projectTasks.data?.find((x) => x.id === highlighted);
    if (!t) return;
    setOpened(highlighted);
    setView(t.mine ? 'personal' : t.assignedById === me?.id ? 'delegated' : 'project');
    setEditing(t);
  }, [highlighted, opened, tasks.data, projectTasks.data, me?.id]);
  // Tasks I have to do (including ones someone gave me); tasks I gave to others are listed separately under Delegated.
  const own = useMemo(() => (tasks.data ?? []).filter((t) => t.mine).filter((t) => !scopedProject || t.projectId === scopedProject || !t.projectId), [tasks.data, scopedProject]);
  const personal = own.filter((t) => t.kind === 'task' && t.status !== 'done');
  const reminders = own.filter((t) => t.kind === 'reminder' && t.status !== 'done');
  const done = own.filter((t) => t.status === 'done');
  const delegated = useMemo(() => (tasks.data ?? []).filter((t) => !t.mine && (!scopedProject || t.projectId === scopedProject)), [tasks.data, scopedProject]);
  const assigned = useMemo(() => {
    const d = work.data;
    if (!d) return [] as RankedItem[];
    const seen = new Set<string>();
    return [...d.overdue, ...d.dueToday, ...d.awaitingResponse, ...d.awaitingReview, ...d.assigned]
      .filter((i) => i.relation !== 'own')
      .filter((i) => (seen.has(`${i.source}:${i.id}`) ? false : (seen.add(`${i.source}:${i.id}`), true)));
  }, [work.data]);

  const recordLabel = (i: RankedItem) => RECORD_LABEL[i.source];
  const myDay = useMemo(() => buildMyDay(own, assigned, today, recordLabel), [own, assigned, today]);
  const important = useMemo(() => buildImportant(own), [own]);
  const planned = useMemo(() => buildPlanned(own, assigned, today, recordLabel), [own, assigned, today]);
  const smartLoading = tasks.isLoading || work.isLoading;

  const tabs: { key: View; label: string; n?: number }[] = [
    { key: 'myday', label: 'My Day', n: tasks.data && work.data ? myDay.length : undefined },
    { key: 'important', label: 'Important', n: tasks.data ? important.length : undefined },
    { key: 'planned', label: 'Planned', n: tasks.data && work.data ? planned.reduce((n, g) => n + g.entries.length, 0) : undefined },
    { key: 'assigned', label: 'Assigned to me', n: work.data ? assigned.length : undefined },
    { key: 'personal', label: 'Personal', n: tasks.data ? personal.length : undefined },
    { key: 'reminders', label: 'Reminders', n: tasks.data ? reminders.length : undefined },
    { key: 'delegated', label: 'Delegated', n: tasks.data ? delegated.filter((t) => t.status !== 'done').length : undefined },
    { key: 'done', label: 'Completed', n: tasks.data ? done.length : undefined },
    ...(oversee ? [{ key: 'project' as View, label: 'Project tasks', n: projectTasks.data ? projectTasks.data.filter((t) => t.status !== 'done').length : undefined }] : []),
  ];


  function renderEntry(e: DayEntry) {
    const href = e.item ? recordHref(e.item.source, e.item.projectId, e.item.id, e.item.recordType) : null;
    const overdue = Boolean(e.dueDate && e.dueDate < today);
    return (
      <li key={e.key} className="flex items-center gap-4 px-6 py-4 border-b border-ink-100/10 last:border-b-0">
        {e.task ? (
          <input type="checkbox" checked={false} onChange={() => e.task && toggle.mutate(e.task)} aria-label={`Mark "${e.title}" done`} className="w-5 h-5 shrink-0 accent-[rgb(var(--rc-signal))]" />
        ) : <span className="w-5 h-5 shrink-0" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          {e.task ? (
            <button type="button" onClick={() => e.task && setEditing(e.task)} className="block max-w-full text-left text-sm font-semibold text-ink-100 truncate">{e.title}</button>
          ) : href ? (
            <Link to={href} className="block text-sm font-semibold text-ink-100 hover:text-blueprint truncate">{e.title}</Link>
          ) : <span className="block text-sm font-semibold text-ink-100 truncate">{e.title}</span>}
          <span className="block text-xs text-ink-500 truncate">{e.label}{e.projectName && ` · ${e.projectName}`}</span>
        </div>
        {e.priority && <StatusBadge tone={PRIORITY_TONE[e.priority]} label={cap(e.priority)} />}
        <span className={`w-36 text-right text-xs tabular-nums ${overdue ? 'text-danger font-medium' : 'text-ink-300'}`}>{dueLabel(e.dueDate, e.dueTime, today, hour12)}</span>
      </li>
    );
  }

  return (
    <>
      <PageHeader
        breadcrumbs={projectId ? [{ label: 'Projects', to: '/projects' }, { label: 'Overview', to: `/projects/${projectId}` }, { label: 'My tasks' }] : undefined}
        title="My tasks"
        subtitle="Work assigned to you, plus your own private tasks and reminders"
        actions={
          <>
            <button type="button" onClick={() => setCreating('reminder')} className="btn-secondary">Add reminder</button>
            <button type="button" onClick={() => setCreating('task')} className="btn-primary">New task</button>
          </>
        }
      />
      <div className="p-4 sm:p-6 space-y-4 max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div role="tablist" aria-label="Task lists" className="chip-row">
            {tabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={view === t.key} type="button" onClick={() => setView(t.key)}
                className={`shrink-0 h-10 px-4 rounded-full text-sm font-medium border ${view === t.key ? 'bg-signal text-on-signal border-transparent' : 'border-ink-100/15 text-ink-300 hover:text-ink-100'}`}>
                {t.label}{t.n !== undefined ? ` · ${t.n}` : ''}
              </button>
            ))}
          </div>
          {projectId && (
            <label className="flex items-center gap-2 text-sm text-ink-300">
              <input type="checkbox" checked={scope === 'all'} onChange={(e) => setScope(e.target.checked ? 'all' : 'project')} className="w-4 h-4 accent-[rgb(var(--rc-signal))]" />
              All projects
            </label>
          )}
        </div>

        <section className="panel overflow-hidden">
          {(view === 'myday' || view === 'important' || view === 'planned') && (
            <>
              <p className="px-6 py-4 text-xs text-ink-500 border-b border-ink-100/10">
                {view === 'myday' && 'What needs you today: your own items due today or overdue, anything pinned, and project work due today or overdue.'}
                {view === 'important' && 'Your own tasks and reminders marked high or critical priority.'}
                {view === 'planned' && 'Everything with a due date, own and assigned, by how soon it is.'}
              </p>
              {smartLoading && <div className="px-6 py-6"><Loading /></div>}
              {(tasks.isError || work.isError) && <p className="px-6 py-6 text-sm text-danger">Couldn't load everything. Some items may be missing.</p>}
              {view === 'myday' && <ul>{myDay.map(renderEntry)}</ul>}
              {view === 'important' && <ul>{important.map(renderEntry)}</ul>}
              {view === 'planned' && planned.map((g) => (
                <div key={g.key}>
                  <h3 className="px-6 py-2 text-xs font-semibold uppercase tracking-wide text-ink-500 bg-ink-100/5">{PLANNED_GROUP_LABEL[g.key]} · {g.entries.length}</h3>
                  <ul>{g.entries.map(renderEntry)}</ul>
                </div>
              ))}
              {!smartLoading && tasks.data && ((view === 'myday' && myDay.length === 0) || (view === 'important' && important.length === 0) || (view === 'planned' && planned.length === 0)) && (
                <p className="px-6 py-6 text-sm text-ink-500">
                  {view === 'myday' ? 'Nothing needs you today.' : view === 'important' ? 'Nothing is marked important.' : 'Nothing has a due date yet.'}{' '}
                  <button type="button" onClick={() => setCreating('task')} className="font-medium text-blueprint">Add a task</button>
                </p>
              )}
            </>
          )}
          {view === 'assigned' && (
            <>
              <p className="px-6 py-4 text-xs text-ink-500 border-b border-ink-100/10">
                Project records assigned to you or waiting on you. Open one to update it in its own module.
              </p>
              {work.isLoading && <div className="px-6 py-6"><Loading /></div>}
              {work.isError && <p className="px-6 py-6 text-sm text-danger">Couldn't load your assigned work.</p>}
              {work.data && assigned.length === 0 && <p className="px-6 py-6 text-sm text-ink-500">Nothing is assigned to you right now.</p>}
              <ul>
                {assigned.map((it) => {
                  const href = recordHref(it.source, it.projectId, it.id, it.recordType);
                  return (
                    <li key={`${it.source}:${it.id}`} className="flex items-center gap-4 px-6 py-4 border-b border-ink-100/10 last:border-b-0">
                      <div className="min-w-0 flex-1">
                        {href ? <Link to={href} className="block text-sm font-semibold text-ink-100 hover:text-blueprint truncate">{it.reference ? `${it.reference} · ` : ''}{it.title}</Link>
                          : <span className="block text-sm font-semibold text-ink-100 truncate">{it.title}</span>}
                        <span className="block text-xs text-ink-500 truncate">
                          {RECORD_LABEL[it.source]} · {it.relation === 'awaiting_response' ? 'waiting on your answer' : it.relation === 'awaiting_review' ? 'waiting on your review' : 'assigned to you'}
                          {it.projectName && ` · ${it.projectName}`}
                        </span>
                      </div>
                      {it.priority && <StatusBadge tone={PRIORITY_TONE[it.priority]} label={cap(it.priority)} />}
                      <span className={`w-36 text-right text-xs tabular-nums ${it.dueState === 'overdue' ? 'text-danger font-medium' : 'text-ink-300'}`}>{dueLabel(it.dueDate, it.dueTime, today, hour12)}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {(view === 'personal' || view === 'reminders' || view === 'delegated' || view === 'done' || view === 'project') && (
            <>
              <p className="px-6 py-4 text-xs text-ink-500 border-b border-ink-100/10">
                {view === 'delegated' ? 'Tasks you gave to other people. Their answers and status show here; open one to read them or reply.'
                  : view === 'project' ? `Every task on ${scopedProject ? 'this project' : 'your projects'}, whoever made it and whoever it was given to. Reminders stay private. Open one to read its answers.`
                  : 'A task someone gave you shows who it is from. Open it to send your answer and status.'}
              </p>
              {(view === 'project' ? projectTasks.isLoading : tasks.isLoading) && <div className="px-6 py-6"><Loading /></div>}
              {(view === 'project' ? projectTasks.isError : tasks.isError) && <p className="px-6 py-6 text-sm text-danger">Couldn't load the tasks.</p>}
              <ul>
                {(view === 'personal' ? personal : view === 'reminders' ? reminders : view === 'delegated' ? delegated : view === 'project' ? (projectTasks.data ?? []) : done).map((t) => (
                  <li key={t.id} className={`flex items-center gap-2 sm:gap-4 px-4 sm:px-6 py-4 border-b border-ink-100/10 last:border-b-0 ${highlighted === t.id ? 'bg-blueprint/10' : ''}`}>
                    <input type="checkbox" checked={t.status === 'done'} onChange={() => toggle.mutate(t)} disabled={!t.mine} aria-label={`Mark "${t.title}" ${t.status === 'done' ? 'not done' : 'done'}`}
                      className="w-5 h-5 shrink-0 accent-[rgb(var(--rc-signal))]" />
                    <button type="button" onClick={() => setEditing(t)} className="min-w-0 flex-1 text-left">
                      <span className={`block text-sm font-semibold truncate ${t.status === 'done' ? 'line-through text-ink-500' : 'text-ink-100'}`}>{t.title}</span>
                      <span className="block text-xs text-ink-500 truncate">
                        {t.kind === 'reminder' ? 'Reminder' : taskStatusLabel(t.status)}
                        {t.projectName && ` · ${t.projectName}`}
                        {!t.mine && t.assigneeName && ` · assigned to ${t.assigneeName}`}
                        {(t.mine || view === 'project') && t.assignedByName && ` · from ${t.assignedByName}`}
                      </span>
                      {t.lastUpdateMessage && (
                        <span className="block text-xs text-ink-300 truncate">{t.lastUpdateBy ? `${t.lastUpdateBy}: ` : ''}{t.lastUpdateMessage}</span>
                      )}
                    </button>
                    {t.status === 'blocked' || t.status === 'in_progress'
                      ? <StatusBadge tone={TASK_STATUS_TONE[t.status]} label={taskStatusLabel(t.status)} />
                      : <span className="hidden sm:inline-flex"><StatusBadge tone={PRIORITY_TONE[t.priority]} label={cap(t.priority)} /></span>}
                    <span className={`w-24 sm:w-36 shrink-0 text-right text-xs tabular-nums ${t.status !== 'done' && t.dueDate && t.dueDate < today ? 'text-danger font-medium' : 'text-ink-300'}`}>
                      {t.status === 'done' ? 'Done' : dueLabel(t.dueDate, t.dueTime, today, hour12)}
                    </span>
                  </li>
                ))}
              </ul>
              {view === 'project' && projectTasks.data && projectTasks.data.length === 0 && (
                <div className="px-6 py-6 text-sm text-ink-500">No tasks on {scopedProject ? 'this project' : 'your projects'} yet.</div>
              )}
              {view !== 'project' && tasks.data && (view === 'personal' ? personal : view === 'reminders' ? reminders : view === 'delegated' ? delegated : done).length === 0 && (
                <div className="px-6 py-6 text-sm text-ink-500">
                  {view === 'done' ? 'Nothing completed yet.' : view === 'delegated' ? 'You have not assigned any tasks. Open New task, pick a project and choose who it is for.' : (
                    <>Nothing here yet. <button type="button" onClick={() => setCreating(view === 'reminders' ? 'reminder' : 'task')} className="font-medium text-blueprint">Add one</button></>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
      <TaskFormModal open={Boolean(editing)} onClose={() => setEditing(null)} task={editing} />
      {/* A task added while looking at My Day is pinned to My Day, so it
          stays where it was made (user test 19 Dec 2026: it only showed
          under Personal). */}
      <TaskFormModal open={Boolean(creating)} onClose={() => setCreating(null)} defaults={{ kind: creating ?? 'task', projectId: projectId ?? '', ...(view === 'myday' ? { pinned: true } : {}) }} />
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
