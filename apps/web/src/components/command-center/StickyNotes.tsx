import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { usePreferences, useToday } from './hooks';
import {
  listMyTasks, createMyTask, updateMyTask, deleteMyTask,
  type NoteColor, type UserTask, type UserTaskInput,
} from '../../lib/workspace.api';
import { apiErrorMessage } from '../../lib/api';
import { showToast } from '../../store/toast.store';
import { addDays, isOverdue, dueLabel } from './note-dates';
import { disablePush, enablePush, getPushPublicKey, getPushState } from '../../lib/push';

// Sticky notes: the person's own quick tasks and reminders (the same personal
// tasks as "My tasks"), shown as paper notes. Each note can be coloured,
// pinned, edited, postponed, completed or deleted, and can carry an optional
// reminder. Notes belong to the signed-in user and are stored on the server,
// so they follow the person across sessions and devices. A reminder arrives
// in the notification bell and, if browser alerts are switched on, as a
// browser or phone notification.

const PAPER: Record<NoteColor, { fill: string; edge: string; label: string }> = {
  yellow: { fill: '#F7E987', edge: '#E3CF4B', label: 'Yellow' },
  green: { fill: '#BDEFA6', edge: '#8CCB74', label: 'Green' },
  pink: { fill: '#F7B8C8', edge: '#E28CA3', label: 'Pink' },
  blue: { fill: '#BCD6F5', edge: '#8DB3E3', label: 'Blue' },
  purple: { fill: '#D5C7F2', edge: '#B09FDF', label: 'Purple' },
  orange: { fill: '#F8CDA0', edge: '#E5A663', label: 'Orange' },
};
const COLORS = Object.keys(PAPER) as NoteColor[];
const INK = '#2B2A1F';
const SOFT_SHADOW = '0 2px 4px rgba(20,24,38,0.12), 0 8px 16px rgba(20,24,38,0.10)';
const VISIBLE = 12;

const REMIND_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 5, label: '5 minutes before' },
  { value: 10, label: '10 minutes before' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 120, label: '2 hours before' },
  { value: 1440, label: '1 day before' },
];

// ── Dates ───────────────────────────────────────────────────────────────────

function addHour(date: string, time: string): { date: string; time: string } {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + 60;
  const days = Math.floor(total / 1440);
  const mins = total % 1440;
  return {
    date: days ? addDays(date, days) : date,
    time: `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`,
  };
}

function nowTime(timeZone?: string | null): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone ?? undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return parts.replace('.', ':');
}

function wallMinutes(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, mi) / 60_000;
}

// ── Browser alerts ──────────────────────────────────────────────────────────

type AlertState = 'unsupported' | 'blocked' | 'off' | 'push' | 'tab';

/**
 * "Notify me in this browser". When the deployment has push set up, the
 * server sends the reminder to the device, even with M4OS closed. Without it,
 * a reminder still shows as a browser notification while M4OS is open in a tab.
 */
function useBrowserAlerts() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const keyQuery = useQuery({ queryKey: ['push-public-key'], queryFn: getPushPublicKey, staleTime: 60 * 60_000, enabled: supported, retry: false });
  const [state, setState] = useState<AlertState>(supported ? 'off' : 'unsupported');

  useEffect(() => {
    if (!supported) return;
    if (Notification.permission === 'denied') { setState('blocked'); return; }
    if (!keyQuery.isSuccess && !keyQuery.isError) return;
    const base: AlertState = Notification.permission === 'granted' ? 'tab' : 'off';
    if (!keyQuery.data) { setState(base); return; }
    getPushState(keyQuery.data).then((s) => setState(s === 'on' ? 'push' : base)).catch(() => setState(base));
  }, [supported, keyQuery.isSuccess, keyQuery.isError, keyQuery.data]);

  async function enable() {
    try {
      if (keyQuery.data) {
        const s = await enablePush(keyQuery.data).catch(() => null);
        if (s === 'on') { setState('push'); return; }
      }
      const permission = await Notification.requestPermission();
      setState(permission === 'granted' ? 'tab' : permission === 'denied' ? 'blocked' : 'off');
    } catch (e) {
      showToast(apiErrorMessage(e), 'danger');
    }
  }
  async function disable() {
    if (state === 'push') await disablePush();
    setState(Notification.permission === 'granted' ? 'tab' : 'off');
  }
  return { state, enable, disable };
}

/** While M4OS is open, show a browser notification when a note comes within its reminder window. */
function useTabAlerts(active: boolean, notes: UserTask[], timeZone?: string | null) {
  useEffect(() => {
    if (!active) return undefined;
    const check = () => {
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone ?? undefined, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date());
      const p = Object.fromEntries(local.map((x) => [x.type, x.value]));
      const nowMin = wallMinutes(`${p.year}-${p.month}-${p.day}`, `${p.hour}:${p.minute}`);
      for (const n of notes) {
        if (n.status === 'done' || !n.remindMinutes || !n.dueDate || !n.dueTime) continue;
        const diff = wallMinutes(n.dueDate, n.dueTime) - nowMin;
        if (diff > n.remindMinutes || diff < -5) continue;
        const key = `m4os-note-alert:${n.id}:${n.dueDate} ${n.dueTime}`;
        try {
          if (localStorage.getItem(key)) continue;
          localStorage.setItem(key, '1');
        } catch { /* storage unavailable: show it anyway, once per check */ }
        new Notification(diff > 0 ? `In ${diff} min: ${n.title}` : `Due now: ${n.title}`, { body: `Sticky note · ${n.dueTime}`, tag: `note-${n.id}` });
      }
    };
    check();
    const id = window.setInterval(check, 30_000);
    return () => window.clearInterval(id);
  }, [active, notes, timeZone]);
}

// ── Component ───────────────────────────────────────────────────────────────

interface Draft {
  id?: string;
  title: string;
  notes: string;
  dueDate: string;
  dueTime: string;
  priority: UserTask['priority'];
  color: NoteColor;
  pinned: boolean;
  remindMinutes: number | null;
}

const blank = (title = ''): Draft => ({ title, notes: '', dueDate: '', dueTime: '', priority: 'medium', color: 'yellow', pinned: false, remindMinutes: null });
const fromTask = (t: UserTask): Draft => ({
  id: t.id, title: t.title, notes: t.notes ?? '', dueDate: t.dueDate ?? '', dueTime: t.dueTime ?? '',
  priority: t.priority, color: t.color ?? 'yellow', pinned: t.pinned, remindMinutes: t.remindMinutes,
});

export function StickyNotes() {
  const qc = useQueryClient();
  const today = useToday();
  const { timeZone, prefs, update: updatePrefs } = usePreferences();
  const tasks = useQuery({ queryKey: ['me', 'tasks'], queryFn: () => listMyTasks() });
  const alerts = useBrowserAlerts();
  const [quick, setQuick] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [now, setNow] = useState(() => nowTime(timeZone));
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowTime(timeZone)), 30_000);
    return () => window.clearInterval(id);
  }, [timeZone]);

  const all = useMemo(() => tasks.data ?? [], [tasks.data]);
  const open = useMemo(() => all.filter((n) => n.status !== 'done'), [all]);
  const done = useMemo(() => all.filter((n) => n.status === 'done'), [all]);
  useTabAlerts(alerts.state === 'tab', open, timeZone);

  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });
  const onError = (e: unknown) => { showToast(apiErrorMessage(e), 'danger'); refresh(); };

  const create = useMutation({ mutationFn: (b: UserTaskInput & { title: string }) => createMyTask(b), onSuccess: refresh, onError });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UserTaskInput }) => updateMyTask(id, body),
    // The note changes on screen straight away; the server answer replaces it.
    onMutate: async ({ id, body }) => {
      await qc.cancelQueries({ queryKey: ['me', 'tasks'] });
      qc.setQueryData<UserTask[]>(['me', 'tasks'], (rows) => rows?.map((r) => (r.id === id ? { ...r, ...(body as Partial<UserTask>) } : r)));
    },
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => deleteMyTask(id), onSuccess: refresh, onError });

  const sorted = useMemo(() => [...open].sort((a, b) =>
    Number(b.pinned) - Number(a.pinned)
    || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
    || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99')
    || b.createdAt.localeCompare(a.createdAt)), [open]);
  const shown = showAll ? sorted : sorted.slice(0, VISIBLE);

  // A reminder is read in the person's saved time zone, so make sure one is saved.
  function ensureZone(d: Draft) {
    if (d.remindMinutes && !prefs?.timezone) {
      try { updatePrefs({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }); } catch { /* the server falls back to UTC */ }
    }
  }

  function submitQuick() {
    const title = quick.trim();
    if (!title) return;
    create.mutate({ title, kind: 'task', color: 'yellow' });
    setQuick('');
  }

  function save(d: Draft) {
    const title = d.title.trim();
    if (!title) return;
    const timed = Boolean(d.dueDate && d.dueTime);
    const body: UserTaskInput = {
      title,
      notes: d.notes.trim() || null,
      dueDate: d.dueDate || null,
      dueTime: d.dueDate && d.dueTime ? d.dueTime : null,
      priority: d.priority,
      color: d.color,
      pinned: d.pinned,
      remindMinutes: timed ? d.remindMinutes : null,
      kind: timed ? 'reminder' : 'task',
    };
    ensureZone(d);
    if (d.id) patch.mutate({ id: d.id, body }); else create.mutate({ ...body, title });
    setDraft(null);
  }

  function postpone(n: UserTask, to: 'hour' | 'tomorrow' | 'week') {
    setMenu(null);
    if (to === 'hour' && n.dueDate && n.dueTime) {
      const next = addHour(n.dueDate, n.dueTime);
      patch.mutate({ id: n.id, body: { dueDate: next.date, dueTime: next.time } });
    } else {
      patch.mutate({ id: n.id, body: { dueDate: addDays(today, to === 'week' ? 7 : 1) } });
    }
    showToast(to === 'hour' ? 'Moved one hour later' : to === 'week' ? 'Moved to next week' : 'Moved to tomorrow', 'success');
  }

  function complete(n: UserTask) {
    patch.mutate({ id: n.id, body: { status: 'done' } });
    showToast(`Done: ${n.title}`, 'success');
  }

  return (
    <section className="panel p-6 space-y-4" aria-label="Sticky notes">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-ink-100">Sticky notes</h2>
          <p className="text-xs text-ink-500">{open.length === 0 ? 'Jot something down.' : `${open.length} open ${open.length === 1 ? 'note' : 'notes'}`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {alerts.state === 'off' && (
            <button type="button" onClick={alerts.enable} className="h-8 px-4 rounded-lg border border-ink-100/10 text-xs text-ink-300 hover:text-ink-100">
              Turn on browser alerts
            </button>
          )}
          {(alerts.state === 'push' || alerts.state === 'tab') && (
            <button type="button" onClick={alerts.disable} className="h-8 px-4 rounded-lg border border-ink-100/10 text-xs text-ink-300 hover:text-ink-100" aria-label="Browser alerts are on. Turn off">
              Browser alerts on
            </button>
          )}
          {alerts.state === 'blocked' && <span className="text-xs text-ink-500">Alerts are blocked in this browser</span>}
          <button type="button" onClick={() => setDraft(blank())} className="btn-primary">+ New note</button>
        </div>
      </div>

      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); submitQuick(); }}>
        <input
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          placeholder="Jot a note or reminder, press Enter"
          aria-label="Quick note"
          maxLength={300}
          className="h-10 flex-1 min-w-0 px-4 rounded-lg border border-ink-100/10 bg-transparent text-sm text-ink-100 placeholder:text-ink-500 focus:outline-none focus:border-ink-100/40"
        />
        <button type="button" onClick={() => setDraft(blank(quick.trim()))} className="h-10 px-4 rounded-lg border border-ink-100/10 text-xs text-ink-300 hover:text-ink-100">Details</button>
      </form>

      {tasks.isError ? (
        <p className="text-sm text-danger">Couldn't load your notes.</p>
      ) : tasks.isLoading ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : shown.length === 0 ? (
        <div className="rounded-lg border border-dashed border-ink-100/15 p-6 text-center text-sm text-ink-500">
          No notes yet. Type above and press Enter, or use New note to set a date, colour and reminder.
        </div>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {shown.map((n, i) => {
            const paper = PAPER[n.color ?? 'yellow'];
            const overdue = isOverdue(n, today, now);
            const label = dueLabel(n, today);
            return (
              <li
                key={n.id}
                className="relative rounded-sm p-4 pt-6 flex flex-col gap-2 transition-transform duration-200 motion-reduce:transition-none hover:-translate-y-1"
                style={{ background: paper.fill, borderBottom: `4px solid ${paper.edge}`, color: INK, boxShadow: SOFT_SHADOW, rotate: `${i % 2 === 0 ? -0.6 : 0.6}deg` }}
              >
                <button
                  type="button"
                  onClick={() => patch.mutate({ id: n.id, body: { pinned: !n.pinned } })}
                  aria-label={n.pinned ? `Unpin ${n.title}` : `Pin ${n.title}`}
                  aria-pressed={n.pinned}
                  className="absolute top-2 right-2 h-8 w-8 flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill={n.pinned ? '#C92A2A' : 'none'} stroke={n.pinned ? '#C92A2A' : INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
                  </svg>
                </button>
                <div className="flex items-start gap-2 pr-6">
                  <button
                    type="button"
                    onClick={() => complete(n)}
                    aria-label={`Mark ${n.title} done`}
                    className="mt-2 h-4 w-4 shrink-0 rounded-full border-2 hover:bg-black/10"
                    style={{ borderColor: INK }}
                  />
                  <button type="button" onClick={() => setDraft(fromTask(n))} className="text-left text-base font-semibold leading-snug break-words" aria-label={`Edit ${n.title}`}>
                    {n.title}
                  </button>
                </div>
                {n.notes && (
                  <p className="text-sm whitespace-pre-line break-words" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.notes}</p>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-2 text-xs">
                  {label && (
                    <span className="inline-flex items-center gap-2 font-medium" style={overdue ? { color: '#B42318' } : undefined}>
                      {overdue ? 'Overdue · ' : ''}{label}
                    </span>
                  )}
                  {n.priority === 'critical' || n.priority === 'high' ? (
                    <span className="font-semibold uppercase tracking-wide" style={{ color: n.priority === 'critical' ? '#B42318' : '#9A4B07' }}>{n.priority}</span>
                  ) : n.priority === 'low' ? (
                    <span className="uppercase tracking-wide opacity-60">low</span>
                  ) : null}
                  {n.remindMinutes ? <span title={`Reminder ${n.remindMinutes} min before`} aria-label="Has a reminder">🔔</span> : null}
                </div>
                <div className="flex items-center gap-2 text-xs relative">
                  <button type="button" onClick={() => setMenu(menu === n.id ? null : n.id)} aria-expanded={menu === n.id} aria-label={`Postpone ${n.title}`} className="h-8 px-2 rounded hover:bg-black/5 font-medium">Postpone</button>
                  <button type="button" onClick={() => setDraft(fromTask(n))} aria-label={`Open details for ${n.title}`} className="h-8 px-2 rounded hover:bg-black/5 font-medium">Edit</button>
                  {confirmDelete === n.id ? (
                    <span className="inline-flex items-center gap-2">
                      <button type="button" onClick={() => { remove.mutate(n.id); setConfirmDelete(null); }} className="h-8 px-2 rounded font-semibold" style={{ color: '#B42318' }} aria-label={`Confirm delete ${n.title}`}>Delete</button>
                      <button type="button" onClick={() => setConfirmDelete(null)} className="h-8 px-2 rounded hover:bg-black/5">Keep</button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setConfirmDelete(n.id)} aria-label={`Delete ${n.title}`} className="h-8 px-2 rounded hover:bg-black/5 font-medium">Delete</button>
                  )}
                  {menu === n.id && (
                    <div role="menu" className="absolute left-0 bottom-10 z-10 w-48 rounded-lg p-2 flex flex-col text-sm" style={{ background: '#FFFEF7', color: INK, boxShadow: SOFT_SHADOW }}>
                      {n.dueDate && n.dueTime && <button role="menuitem" type="button" onClick={() => postpone(n, 'hour')} className="h-8 px-2 text-left rounded hover:bg-black/5">In 1 hour</button>}
                      <button role="menuitem" type="button" onClick={() => postpone(n, 'tomorrow')} className="h-8 px-2 text-left rounded hover:bg-black/5">Tomorrow</button>
                      <button role="menuitem" type="button" onClick={() => postpone(n, 'week')} className="h-8 px-2 text-left rounded hover:bg-black/5">Next week</button>
                      <button role="menuitem" type="button" onClick={() => { setMenu(null); setDraft(fromTask(n)); }} className="h-8 px-2 text-left rounded hover:bg-black/5">Pick a date…</button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {sorted.length > VISIBLE && (
        <button type="button" onClick={() => setShowAll(!showAll)} className="text-xs font-medium text-blueprint hover:text-blueprint-hover">
          {showAll ? 'Show fewer' : `Show all ${sorted.length} notes`}
        </button>
      )}

      {done.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowDone(!showDone)} aria-expanded={showDone} className="text-xs font-medium text-ink-300 hover:text-ink-100">
            {showDone ? 'Hide done' : `Done (${done.length})`}
          </button>
          {showDone && (
            <ul className="mt-2 space-y-2">
              {done.slice(0, 20).map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-4 text-sm text-ink-500">
                  <span className="line-through truncate">{n.title}</span>
                  <button type="button" onClick={() => patch.mutate({ id: n.id, body: { status: 'todo' } })} className="text-xs font-medium text-blueprint hover:text-blueprint-hover shrink-0" aria-label={`Restore ${n.title}`}>Restore</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <NoteEditor draft={draft} today={today} onClose={() => setDraft(null)} onSave={save} />
    </section>
  );
}

// ── Editor ──────────────────────────────────────────────────────────────────

function NoteEditor({ draft, today, onClose, onSave }: { draft: Draft | null; today: string; onClose: () => void; onSave: (d: Draft) => void }) {
  const [d, setD] = useState<Draft>(blank());
  useEffect(() => { if (draft) setD(draft); }, [draft]);
  const timed = Boolean(d.dueDate && d.dueTime);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const field = 'h-10 w-full px-4 rounded-lg border border-ink-100/10 bg-transparent text-sm text-ink-100 focus:outline-none focus:border-ink-100/40';

  return (
    <Modal open={Boolean(draft)} onClose={onClose} title={d.id ? 'Edit note' : 'New note'}>
      <form
        className="p-6 space-y-4 overflow-y-auto"
        onSubmit={(e) => { e.preventDefault(); onSave(d); }}
      >
        <label className="block text-xs text-ink-300">
          Note
          <input autoFocus value={d.title} onChange={(e) => set('title', e.target.value)} maxLength={300} required className={`${field} mt-2`} />
        </label>
        <label className="block text-xs text-ink-300">
          Details (optional)
          <textarea value={d.notes} onChange={(e) => set('notes', e.target.value)} rows={3} maxLength={5000} className={`${field} mt-2 h-auto py-2`} />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="block text-xs text-ink-300">
            Date
            <input type="date" value={d.dueDate} min={d.id ? undefined : today} onChange={(e) => set('dueDate', e.target.value)} className={`${field} mt-2`} />
          </label>
          <label className="block text-xs text-ink-300">
            Time
            <input type="time" value={d.dueTime} onChange={(e) => set('dueTime', e.target.value)} disabled={!d.dueDate} className={`${field} mt-2 disabled:opacity-50`} />
          </label>
        </div>
        <label className="block text-xs text-ink-300">
          Reminder
          <select
            value={d.remindMinutes ?? 0}
            onChange={(e) => set('remindMinutes', Number(e.target.value) || null)}
            disabled={!timed}
            className={`${field} mt-2 disabled:opacity-50`}
          >
            <option value={0}>No reminder</option>
            {REMIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {!timed && <span className="block mt-2 text-xs text-ink-500">Set a date and time to be reminded.</span>}
        </label>
        <fieldset>
          <legend className="text-xs text-ink-300">Priority</legend>
          <div role="radiogroup" aria-label="Priority" className="mt-2 inline-flex rounded-full border border-ink-100/15">
            {(['low', 'medium', 'high', 'critical'] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={d.priority === p} onClick={() => set('priority', p)}
                className={`h-8 px-4 rounded-full text-xs font-medium capitalize ${d.priority === p ? 'bg-ink-100 text-base-950' : 'text-ink-300 hover:text-ink-100'}`}>{p}</button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-xs text-ink-300">Colour</legend>
          <div role="radiogroup" aria-label="Colour" className="mt-2 flex items-center gap-2">
            {COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={d.color === c} aria-label={PAPER[c].label} onClick={() => set('color', c)}
                className="h-8 w-8 rounded-full border-2"
                style={{ background: PAPER[c].fill, borderColor: d.color === c ? INK : PAPER[c].edge }} />
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-ink-100">
          <input type="checkbox" checked={d.pinned} onChange={(e) => set('pinned', e.target.checked)} />
          Pin to the top
        </label>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-lg border border-ink-100/10 text-sm text-ink-300 hover:text-ink-100">Cancel</button>
          <button type="submit" className="btn-primary" disabled={!d.title.trim()}>{d.id ? 'Save' : 'Add note'}</button>
        </div>
      </form>
    </Modal>
  );
}
