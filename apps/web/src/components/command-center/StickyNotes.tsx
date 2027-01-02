import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import {
  listMyTasks, createMyTask, updateMyTask, deleteMyTask,
  type NoteColor, type UserTask, type UserTaskInput,
} from '../../lib/api/workspace.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { useAuthStore } from '../../store/auth.store';
import { TaskFormModal } from '../workspace/TaskFormModal';
import { CARD_H, CARD_W, DECK_HEIGHT, DECK_TOP, MAX_IN_DECK, cardPose, fanStep } from './deck-layout';
import { meKeys } from '../../lib/query-keys';

// The pointer light is sized to the cursor: a 32 px cursor x 1.2 = 38.4 px across, i.e. a radius of 19.2 px.
const LIGHT_RADIUS_PX = (32 * 1.2) / 2;

// Sticky notes: quick personal notes kept on the server for the signed-in
// person, so they follow them across sessions and devices. They are
// standalone: a note made here has no date, no calendar entry and no
// reminder. Shown as a pile that fans out like a deck of cards when the
// pointer comes over it (or on a tap, or with the keyboard); the note under
// the pointer stands up and tilts towards the cursor, and its neighbours
// ripple aside.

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
const SHADOW = '0 2px 4px rgba(20,24,38,0.12), 0 8px 16px rgba(20,24,38,0.10)';
const SHADOW_LIFTED = '0 4px 8px rgba(20,24,38,0.14), 0 20px 32px rgba(20,24,38,0.18)';
const EASE = 'transform 360ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 240ms ease';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

interface Draft {
  id?: string;
  title: string;
  notes: string;
  priority: UserTask['priority'];
  color: NoteColor;
  pinned: boolean;
  hasDate: boolean;
  clearDate: boolean;
}

const blank = (title = ''): Draft => ({ title, notes: '', priority: 'medium', color: 'yellow', pinned: false, hasDate: false, clearDate: false });
const fromTask = (t: UserTask): Draft => ({
  id: t.id, title: t.title, notes: t.notes ?? '', priority: t.priority, color: t.color ?? 'yellow', pinned: t.pinned,
  hasDate: Boolean(t.dueDate), clearDate: false,
});

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(840);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth || 840);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 840));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function StickyNotes() {
  const qc = useQueryClient();
  const tasks = useQuery({ queryKey: meKeys.tasks(), queryFn: () => listMyTasks() });
  const [quick, setQuick] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [view, setView] = useState<'deck' | 'grid'>('deck');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deckRef, width] = useWidth<HTMLDivElement>();
  const lastPointer = useRef<string>('mouse');
  // A task someone gave me opens read-only with the answer box, never in the note editor (owner, 23 Dec 2026).
  const myId = useAuthStore((st) => st.user?.id);
  const [answering, setAnswering] = useState<UserTask | null>(null);
  const isReceived = (t: UserTask) => Boolean(t.assignedById && t.assignedById !== myId);

  // Sticky notes are the caller's own list; tasks they delegated to someone else live in My tasks > Delegated.
  const all = useMemo(() => (tasks.data ?? []).filter((t) => t.mine), [tasks.data]);
  const done = useMemo(() => all.filter((n) => n.status === 'done'), [all]);
  const notes = useMemo(() => all.filter((n) => n.status !== 'done').sort((a, b) =>
    Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt)), [all]);
  const inDeck = notes.slice(0, MAX_IN_DECK);

  const refresh = () => qc.invalidateQueries({ queryKey: meKeys.all() });
  const onError = (e: unknown) => { showToast(apiErrorMessage(e), 'danger'); refresh(); };
  const create = useMutation({ mutationFn: (b: UserTaskInput & { title: string }) => createMyTask(b), onSuccess: refresh, onError });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UserTaskInput }) => updateMyTask(id, body),
    // The note changes on screen straight away; the server answer replaces it.
    onMutate: async ({ id, body }) => {
      await qc.cancelQueries({ queryKey: meKeys.tasks() });
      qc.setQueryData<UserTask[]>(meKeys.tasks(), (rows) => rows?.map((r) => (r.id === id ? { ...r, ...(body as Partial<UserTask>) } : r)));
    },
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => deleteMyTask(id), onSuccess: refresh, onError });

  // On touch there is no hover: the first tap fans the deck out, and a tap
  // elsewhere closes it again.
  useEffect(() => {
    if (!open || lastPointer.current === 'mouse') return undefined;
    const close = (e: globalThis.PointerEvent) => { if (!deckRef.current?.contains(e.target as Node)) { setOpen(false); setActive(null); } };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open, deckRef]);

  function submitQuick() {
    const title = quick.trim();
    if (!title) return;
    create.mutate({ title, kind: 'task', color: 'yellow' });
    setQuick('');
  }

  function saveNote(note: Draft) {
    const title = note.title.trim();
    if (!title) return;
    const body: UserTaskInput = { title, notes: note.notes.trim() || null, priority: note.priority, color: note.color, pinned: note.pinned };
    if (note.clearDate) Object.assign(body, { dueDate: null, dueTime: null, remindMinutes: null, kind: 'task' as const });
    if (note.id) patch.mutate({ id: note.id, body }); else create.mutate({ ...body, title, kind: 'task' });
    setDraft(null);
  }

  function complete(n: UserTask) {
    patch.mutate({ id: n.id, body: { status: 'done' } });
    showToast(`Done: ${n.title}`, 'success');
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (view !== 'deck' || inDeck.length === 0) return;
    if (e.key === 'Escape') { setOpen(false); setActive(null); return; }
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = Math.min(Math.max((active ?? 0) + (e.key === 'ArrowRight' ? 1 : -1), 0), inDeck.length - 1);
    setOpen(true);
    setActive(next);
    deckRef.current?.querySelector<HTMLElement>(`[data-note-index="${next}"] [data-note-title]`)?.focus();
  }

  const step = fanStep(width, inDeck.length);
  // The glow takes the colour of the note under the pointer.
  const glowColor = `${PAPER[(active !== null ? inDeck[active]?.color : null) ?? 'yellow'].fill}66`;
  const cardHandlers = {
    confirmingId: confirmDelete,
    onConfirm: setConfirmDelete,
    onComplete: complete,
    onPin: (x: UserTask) => patch.mutate({ id: x.id, body: { pinned: !x.pinned } }),
    onEdit: (x: UserTask) => (isReceived(x) ? setAnswering(x) : setDraft(fromTask(x))),
    onDelete: (x: UserTask) => remove.mutate(x.id),
    isReceived,
  };

  return (
    <section className="panel p-6 space-y-4" aria-label="Sticky notes">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-ink-100">Sticky notes</h2>
          <p className="text-xs text-ink-500">{notes.length === 0 ? 'Jot something down.' : `${notes.length} open ${notes.length === 1 ? 'note' : 'notes'}`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {notes.length > 1 && (
            <div role="radiogroup" aria-label="Notes layout" className="inline-flex rounded-full border border-ink-100/15">
              {(['deck', 'grid'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => { setView(v); setOpen(false); setActive(null); }}
                  className={`h-8 px-4 rounded-full text-xs font-medium capitalize ${view === v ? 'bg-ink-100 text-base-950' : 'text-ink-300 hover:text-ink-100'}`}>{v}</button>
              ))}
            </div>
          )}
          <button type="button" onClick={() => setDraft(blank())} className="btn-primary">+ New note</button>
        </div>
      </div>

      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); submitQuick(); }}>
        <input
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          placeholder="Jot a note, press Enter"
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
      ) : notes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-ink-100/15 p-6 text-center text-sm text-ink-500">
          No notes yet. Type above and press Enter, or use New note to pick a colour and priority.
        </div>
      ) : view === 'deck' ? (
        <div
          ref={deckRef}
          role="group"
          aria-label="Sticky notes deck. Use the left and right arrow keys to move between notes."
          className="relative select-none"
          style={{ height: DECK_HEIGHT, perspective: 900 }}
          onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
          onPointerMove={(e) => {
            // The glow follows the cursor. CSS variables only, so no re-render per move.
            if (e.pointerType !== 'mouse' || reducedMotion() || !deckRef.current) return;
            const r = deckRef.current.getBoundingClientRect();
            deckRef.current.style.setProperty('--glow-x', `${e.clientX - r.left}px`);
            deckRef.current.style.setProperty('--glow-y', `${e.clientY - r.top}px`);
          }}
          onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') { setOpen(false); setActive(null); } }}
          onClickCapture={(e) => {
            // First tap on touch fans the deck out instead of pressing a button under the finger.
            if (!open && lastPointer.current !== 'mouse') { e.preventDefault(); e.stopPropagation(); setOpen(true); }
          }}
          onFocus={() => setOpen(true)}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setOpen(false); setActive(null); } }}
          onKeyDown={onKeyDown}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-2xl"
            style={{
              background: `radial-gradient(${LIGHT_RADIUS_PX}px circle at var(--glow-x, 50%) var(--glow-y, 50%), ${glowColor}, transparent 100%)`,
              opacity: open && !reducedMotion() ? 1 : 0,
              transition: 'opacity 300ms ease',
            }}
          />
          <ul>
            {inDeck.map((n, i) => (
              <NoteCard key={n.id} note={n} index={i} deck={{ count: inDeck.length, open, active, step, onActive: setActive }} {...cardHandlers} />
            ))}
          </ul>
          {notes.length > MAX_IN_DECK && (
            <button type="button" onClick={() => setView('grid')} className="absolute right-0 bottom-0 text-xs font-medium text-blueprint hover:text-blueprint-hover">
              +{notes.length - MAX_IN_DECK} more in Grid
            </button>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {notes.map((n) => <NoteCard key={n.id} note={n} index={0} {...cardHandlers} />)}
        </ul>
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
                  <span className="line-through break-words min-w-0">{n.title}</span>
                  <button type="button" onClick={() => patch.mutate({ id: n.id, body: { status: 'todo' } })} className="text-xs font-medium text-blueprint hover:text-blueprint-hover shrink-0" aria-label={`Restore ${n.title}`}>Restore</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <NoteEditor draft={draft} onClose={() => setDraft(null)} onSave={saveNote} />
      <TaskFormModal open={Boolean(answering)} onClose={() => setAnswering(null)} task={answering} />
    </section>
  );
}

// ── One note ────────────────────────────────────────────────────────────────

interface DeckState { count: number; open: boolean; active: number | null; step: number; onActive: (i: number | null) => void }

function NoteCard({
  note: n, index, deck, confirmingId, onConfirm, onComplete, onPin, onEdit, onDelete, isReceived,
}: {
  note: UserTask; index: number; deck?: DeckState; confirmingId: string | null;
  onConfirm: (id: string | null) => void; onComplete: (n: UserTask) => void; onPin: (n: UserTask) => void;
  onEdit: (n: UserTask) => void; onDelete: (n: UserTask) => void; isReceived: (n: UserTask) => boolean;
}) {
  const received = isReceived(n);
  const paper = PAPER[n.color ?? 'yellow'];
  const ref = useRef<HTMLLIElement>(null);
  const still = reducedMotion();
  const pose = deck ? cardPose(index, deck.count, deck.open, deck.active, deck.step) : null;
  const lifted = deck ? deck.open && deck.active === index : false;
  const confirming = confirmingId === n.id;

  // The note under the pointer tilts towards the cursor. Written straight to
  // CSS variables so moving the mouse does not re-render anything.
  function tilt(e: PointerEvent<HTMLLIElement>) {
    if (!deck || still || e.pointerType !== 'mouse' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    ref.current.style.setProperty('--tilt-x', `${(px * 10).toFixed(2)}deg`);
    ref.current.style.setProperty('--tilt-y', `${(-py * 8).toFixed(2)}deg`);
    ref.current.style.setProperty('--sheen-x', `${((px + 0.5) * 100).toFixed(1)}%`);
    ref.current.style.setProperty('--sheen-y', `${((py + 0.5) * 100).toFixed(1)}%`);
  }
  function untilt() {
    ref.current?.style.setProperty('--tilt-x', '0deg');
    ref.current?.style.setProperty('--tilt-y', '0deg');
  }

  const style: CSSProperties = {
    background: paper.fill,
    borderBottom: `4px solid ${paper.edge}`,
    color: INK,
    boxShadow: lifted ? SHADOW_LIFTED : SHADOW,
  };
  if (deck && pose) {
    Object.assign(style, {
      position: 'absolute',
      top: DECK_TOP,
      left: `calc(50% - ${CARD_W / 2}px)`,
      width: CARD_W,
      height: CARD_H,
      zIndex: pose.z,
      transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg) scale(${pose.scale}) rotateX(var(--tilt-y, 0deg)) rotateY(var(--tilt-x, 0deg))`,
      transition: still ? 'none' : EASE,
      transformStyle: 'preserve-3d',
    } satisfies CSSProperties);
  } else {
    style.minHeight = 176;
  }

  return (
    <li
      ref={ref}
      data-note-index={index}
      className="relative rounded-sm p-4 pt-6 flex flex-col gap-2 overflow-hidden"
      style={style}
      onPointerEnter={(e) => { if (deck && e.pointerType === 'mouse') deck.onActive(index); }}
      onPointerMove={tilt}
      onPointerLeave={untilt}
      onFocus={() => deck?.onActive(index)}
    >
      {deck && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(${LIGHT_RADIUS_PX}px circle at var(--sheen-x, 50%) var(--sheen-y, 30%), rgba(255,255,255,0.45), transparent 100%)`,
            opacity: lifted && !still ? 1 : 0,
            transition: 'opacity 200ms ease',
          }}
        />
      )}
      <button
        type="button"
        onClick={() => onPin(n)}
        aria-label={n.pinned ? `Unpin ${n.title}` : `Pin ${n.title}`}
        aria-pressed={n.pinned}
        className="absolute top-2 right-2 h-8 w-8 flex items-center justify-center rounded-full hover:bg-black/5 transition-transform duration-200 motion-reduce:transition-none hover:scale-110 hover:-rotate-12"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill={n.pinned ? '#C92A2A' : 'none'} stroke={n.pinned ? '#C92A2A' : INK} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
        </svg>
      </button>
      <div className="flex items-start gap-2 pr-6">
        <button type="button" onClick={() => onComplete(n)} aria-label={`Mark ${n.title} done`} className="mt-2 h-4 w-4 shrink-0 rounded-full border-2 hover:bg-black/10" style={{ borderColor: INK }} />
        <button
          type="button"
          data-note-title
          onClick={() => onEdit(n)}
          aria-label={received ? `Open ${n.title} to answer` : `Edit ${n.title}`}
          className="text-left text-base font-semibold leading-snug break-words"
          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
        >
          {n.title}
        </button>
      </div>
      {n.notes && (
        <p className="text-sm whitespace-pre-line break-words" style={{ display: '-webkit-box', WebkitLineClamp: deck ? 3 : 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.notes}</p>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold uppercase tracking-wide" style={{ color: n.priority === 'critical' ? '#B42318' : n.priority === 'high' ? '#9A4B07' : INK, opacity: n.priority === 'low' || n.priority === 'medium' ? 0.55 : 1 }}>
          {n.priority}
        </span>
        <span className="inline-flex items-center gap-2">
          {confirming ? (
            <>
              <button type="button" onClick={() => { onDelete(n); onConfirm(null); }} className="h-8 px-2 rounded font-semibold" style={{ color: '#B42318' }} aria-label={`Confirm delete ${n.title}`}>Delete</button>
              <button type="button" onClick={() => onConfirm(null)} className="h-8 px-2 rounded hover:bg-black/5">Keep</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => onEdit(n)} aria-label={received ? `Answer ${n.title}` : `Open details for ${n.title}`} className="h-8 px-2 rounded hover:bg-black/5 font-medium">{received ? 'Answer' : 'Edit'}</button>
              {!received && <button type="button" onClick={() => onConfirm(n.id)} aria-label={`Delete ${n.title}`} className="h-8 px-2 rounded hover:bg-black/5 font-medium">Delete</button>}
            </>
          )}
        </span>
      </div>
    </li>
  );
}

// ── Editor ──────────────────────────────────────────────────────────────────

function NoteEditor({ draft, onClose, onSave }: { draft: Draft | null; onClose: () => void; onSave: (note: Draft) => void }) {
  const [note, setNote] = useState<Draft>(blank());
  useEffect(() => { if (draft) setNote(draft); }, [draft]);
  const setField = <K extends keyof Draft>(key: K, value: Draft[K]) => setNote((prev) => ({ ...prev, [key]: value }));
  const field = 'h-10 w-full px-4 rounded-lg border border-ink-100/10 bg-transparent text-sm text-ink-100 focus:outline-none focus:border-ink-100/40';

  return (
    <Modal open={Boolean(draft)} onClose={onClose} title={note.id ? 'Edit note' : 'New note'}>
      <form className="p-4 sm:p-6 space-y-4 overflow-y-auto" onSubmit={(e) => { e.preventDefault(); onSave(note); }}>
        <label className="block text-xs text-ink-300">
          Note
          <input autoFocus value={note.title} onChange={(e) => setField('title', e.target.value)} maxLength={300} required className={`${field} mt-2`} />
        </label>
        <label className="block text-xs text-ink-300">
          Details (optional)
          <textarea value={note.notes} onChange={(e) => setField('notes', e.target.value)} rows={3} maxLength={5000} className={`${field} mt-2 h-auto py-2`} />
        </label>
        <fieldset>
          <legend className="text-xs text-ink-300">Priority</legend>
          <div role="radiogroup" aria-label="Priority" className="mt-2 inline-flex rounded-full border border-ink-100/15">
            {(['low', 'medium', 'high', 'critical'] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={note.priority === p} onClick={() => setField('priority', p)}
                className={`h-8 px-4 rounded-full text-xs font-medium capitalize ${note.priority === p ? 'bg-ink-100 text-base-950' : 'text-ink-300 hover:text-ink-100'}`}>{p}</button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-xs text-ink-300">Colour</legend>
          <div role="radiogroup" aria-label="Colour" className="mt-2 flex items-center gap-2">
            {COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={note.color === c} aria-label={PAPER[c].label} onClick={() => setField('color', c)}
                className="h-8 w-8 rounded-full border-2" style={{ background: PAPER[c].fill, borderColor: note.color === c ? INK : PAPER[c].edge }} />
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-ink-100">
          <input type="checkbox" checked={note.pinned} onChange={(e) => setField('pinned', e.target.checked)} />
          Pin to the front
        </label>
        {note.hasDate && (
          <label className="flex items-center gap-2 text-sm text-ink-100">
            <input type="checkbox" checked={note.clearDate} onChange={(e) => setField('clearDate', e.target.checked)} />
            Take this note off my calendar (removes its date and reminder)
          </label>
        )}
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-lg border border-ink-100/10 text-sm text-ink-300 hover:text-ink-100">Cancel</button>
          <button type="submit" className="btn-primary" disabled={!note.title.trim()}>{note.id ? 'Save' : 'Add note'}</button>
        </div>
      </form>
    </Modal>
  );
}
