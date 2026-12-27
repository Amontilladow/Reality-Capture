import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { useAgenda, useToday } from './hooks';
import {
  listTodayDeferrals, deferTodayItem, undoTodayDeferral,
  type AgendaCategory, type AgendaItem, type TodayDeferral,
} from '../../lib/api/workspace.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { meKeys } from '../../lib/query-keys';

// "Today board": each item of the day (meetings, tasks, inspections,
// deadlines, reminders) is a sticky note pinned to a board. Opening a note
// shows its details and a perforated "can't make it" stub; tearing it off
// stamps the note DECLINED. This only records the user's own decision. It
// never cancels anything in Google, Outlook or CalDAV (those are read-only).
// Everything the tear does is also available from the plain "Can't make it"
// button, and motion is skipped under prefers-reduced-motion.

const PALETTE: Record<AgendaCategory, { fill: string; head: string; line: string; label: string }> = {
  meetings: { fill: '#F0E681', head: '#F4F2BD', line: '#E08A3C', label: 'MEETING' },
  my_tasks: { fill: '#C1F7AC', head: '#DEF7CF', line: '#6CC35E', label: 'TASK' },
  project_deadlines: { fill: '#F3BAAF', head: '#F8D9D3', line: '#D9705C', label: 'DEADLINE' },
  inspections: { fill: '#C9D8F2', head: '#E2EAF8', line: '#5E8EDB', label: 'INSPECTION' },
  reminders: { fill: '#D9CCF5', head: '#EBE3FA', line: '#8F77D6', label: 'REMINDER' },
};

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const ZIGZAG = (() => {
  const n = 30;
  const pts = ['0% 0%', '100% 0%', '100% calc(100% - 6px)'];
  for (let k = 0; k < n; k++) {
    pts.push(`${100 - ((k + 0.5) * 100) / n}% 100%`, `${100 - ((k + 1) * 100) / n}% calc(100% - 6px)`);
  }
  return `polygon(${pts.join(',')})`;
})();

function when(i: AgendaItem): string {
  if (!i.time) return 'All day';
  return i.endTime ? `${i.time} to ${i.endTime}` : i.time;
}

export function TodayBoard() {
  const qc = useQueryClient();
  const today = useToday();
  const agenda = useAgenda(today, today);
  const deferralsQ = useQuery({ queryKey: meKeys.todayDeferrals(today), queryFn: () => listTodayDeferrals(today) });
  const deferrals = useMemo(() => new Map<string, TodayDeferral>((deferralsQ.data ?? []).map((d) => [d.itemKey, d])), [deferralsQ.data]);

  const items = useMemo(
    () => (agenda.data?.items ?? [])
      .filter((i) => i.date === today && !i.done)
      .sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99')),
    [agenda.data, today],
  );
  const [index, setIndex] = useState(0);
  const [ripping, setRipping] = useState(false);
  const [open, setOpen] = useState(false);
  const safeIndex = Math.min(index, Math.max(items.length - 1, 0));
  const top = items[safeIndex];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: meKeys.todayDeferrals() });
    qc.invalidateQueries({ queryKey: meKeys.agenda() });
  };
  const defer = useMutation({ mutationFn: (b: Parameters<typeof deferTodayItem>[0]) => deferTodayItem(b), onSuccess: refresh });
  const undo = useMutation({
    mutationFn: (id: string) => undoTodayDeferral(id),
    onSuccess: () => { refresh(); showToast('Restored', 'success'); },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });

  const next = () => {
    if (ripping || safeIndex >= items.length - 1) return;
    if (reduced()) { setIndex(safeIndex + 1); return; }
    setRipping(true);
    window.setTimeout(() => { setIndex(safeIndex + 1); setRipping(false); }, 300);
  };
  const prev = () => { if (!ripping && safeIndex > 0) setIndex(safeIndex - 1); };

  if (agenda.isLoading || items.length === 0) {
    return (
      <section aria-label="Today board" className="panel p-6 text-sm text-ink-500">
        {agenda.isLoading ? 'Loading today…' : 'Nothing on your board today.'}
      </section>
    );
  }

  return (
    <section aria-label="Today board" className="panel p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-bold">{items.length} {items.length === 1 ? 'item' : 'items'} today</h2>
        <div className="flex items-center gap-2 text-sm text-ink-500">
          <span aria-live="polite">{safeIndex + 1}/{items.length}</span>
          <button type="button" className="btn-secondary h-8 px-4" onClick={prev} disabled={safeIndex === 0} aria-label="Previous note">&lt;</button>
          <button type="button" className="btn-secondary h-8 px-4" onClick={next} disabled={safeIndex >= items.length - 1} aria-label="Next note">&gt;</button>
        </div>
      </div>
      <div className="relative mx-auto" style={{ width: 300, height: 300 }}>
        {[2, 1, 0].map((slot) => {
          const item = items[safeIndex + slot];
          if (!item) return null;
          const abs = safeIndex + slot;
          const rot = slot === 0 ? -1.5 : abs % 2 === 1 ? -5 : 4;
          const dx = slot === 0 ? 0 : abs % 2 === 1 ? -8 : 8;
          const out = slot === 0 && ripping;
          return (
            <div
              key={item.key}
              className="absolute inset-0"
              style={{
                transform: out ? 'translate(-420px,-30px) rotate(-25deg)' : `translate(${dx}px,${slot * 8}px) rotate(${rot}deg)`,
                transition: out ? 'transform 300ms ease-in' : 'transform 350ms cubic-bezier(.3,1.3,.5,1)',
                zIndex: 3 - slot,
              }}
            >
              <Note item={item} deferred={deferrals.has(item.key)} showText={slot === 0} onOpen={slot === 0 ? () => setOpen(true) : undefined} />
            </div>
          );
        })}
        <Pin />
      </div>
      {top && (
        <Modal open={open} onClose={() => setOpen(false)} title="Up next">
          <Sheet
            key={top.key}
            item={top}
            deferral={deferrals.get(top.key)}
            today={today}
            pending={defer.isPending}
            onDefer={async (reason, newDate) => {
              await defer.mutateAsync({ itemKey: top.key, source: top.source, itemId: top.id, date: today, reason, newDate });
            }}
            onUndo={(id) => undo.mutate(id)}
            onError={(e) => showToast(apiErrorMessage(e), 'danger')}
          />
        </Modal>
      )}
    </section>
  );
}

function Pin() {
  return (
    <div aria-hidden="true" className="absolute left-1/2 -translate-x-1/2 z-10 pointer-events-none" style={{ top: -2 }}>
      <div className="w-6 h-6 rounded-full relative" style={{ background: 'radial-gradient(circle at 35% 30%, #5a5a5a, #0a0a0a)', boxShadow: '2px 3px 4px rgba(20,24,38,.35)' }}>
        <span className="absolute rounded-full bg-white/85" style={{ width: 7, height: 4, left: 5, top: 5, transform: 'rotate(-30deg)' }} />
      </div>
    </div>
  );
}

function Note({ item, deferred, showText, onOpen, big }: { item: AgendaItem; deferred: boolean; showText: boolean; onOpen?: () => void; big?: boolean }) {
  const c = PALETTE[item.category];
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag
      type={onOpen ? 'button' : undefined}
      onClick={onOpen}
      aria-label={onOpen ? `Open ${item.title}` : undefined}
      className="relative block w-full h-full text-left text-black"
      style={{ background: c.fill, boxShadow: '0 6px 14px rgba(20,24,38,.22)', clipPath: big ? undefined : 'polygon(0 0,100% 0,100% calc(100% - 24px),calc(100% - 24px) 100%,0 100%)' }}
    >
      <span className="flex items-center justify-between px-4 text-xs tracking-widest font-mono" style={{ background: c.head, height: 34, color: '#6F6A45', opacity: showText ? 1 : 0 }}>
        <span>{c.label}</span>
        <span>{deferred ? 'declined here' : when(item)}</span>
      </span>
      <span className="block px-6 pt-6 text-center" style={{ opacity: showText ? 1 : 0, transition: 'opacity 150ms ease-out 250ms' }}>
        <span className="block text-2xl font-semibold leading-tight" style={{ opacity: deferred ? 0.35 : 1, textDecoration: deferred ? 'line-through' : 'none' }}>{item.title}</span>
        {item.projectName && <span className="block mt-4 text-sm" style={{ color: '#9A9461' }}>{item.projectName}</span>}
        <span className="inline-block mt-4 text-lg font-medium" style={{ opacity: deferred ? 0.35 : 1, borderBottom: `4px solid ${c.line}` }}>{when(item)}</span>
      </span>
    </Tag>
  );
}

function Sheet({
  item, deferral, today, pending, onDefer, onUndo, onError,
}: {
  item: AgendaItem; deferral?: TodayDeferral; today: string; pending: boolean;
  onDefer: (reason?: string, newDate?: string) => Promise<void>; onUndo: (id: string) => void; onError: (e: unknown) => void;
}) {
  const [tearProgress, setTearProgress] = useState(deferral ? 1 : 0);
  const [dropProgress, setDropProgress] = useState(deferral ? 1 : 0);
  const [stamp, setStamp] = useState<'off' | 'in' | 'set'>(deferral ? 'set' : 'off');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [newDate, setNewDate] = useState('');
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // The sheet's own animation state decides what is shown; the refetched
  // deferral only confirms it (so the stub is not removed mid-tear).
  const declined = stamp !== 'off';
  useEffect(() => {
    if (deferral && stamp === 'set') setBusy(false);
    if (deferral && stamp === 'off' && !busy) { setTearProgress(1); setDropProgress(1); setStamp('set'); } // already declined
    if (!deferral && !busy && stamp === 'set') { setTearProgress(0); setDropProgress(0); setStamp('off'); } // undone
  }, [deferral, busy, stamp]);
  const c = PALETTE[item.category];

  const finish = () => {
    setDropProgress(1);
    window.setTimeout(() => {
      setStamp('in');
      requestAnimationFrame(() => requestAnimationFrame(() => setStamp('set')));
    }, 250);
  };

  const run = async () => {
    if (busy || declined) return;
    setBusy(true);
    try {
      await onDefer(reason.trim() || undefined, item.source === 'task' && !item.received && newDate ? newDate : undefined);
    } catch (e) {
      onError(e);
      setBusy(false);
      return;
    }
    if (reduced()) { setTearProgress(1); setDropProgress(1); setStamp('set'); return; }
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min((now - t0) / 550, 1);
      setTearProgress(easeInOut(t));
      if (t < 1) raf.current = requestAnimationFrame(step);
      else finish();
    };
    raf.current = requestAnimationFrame(step);
  };

  const angle = tearProgress < 0.5 ? 20 * tearProgress : 10 + (tearProgress - 0.5) * 8;
  const stub = (
    <div style={{ height: 90, background: c.fill, clipPath: ZIGZAG }} className="flex flex-col items-center justify-center">
      <span className="text-xs tracking-widest font-mono" style={{ color: '#6F6A45' }}>CAN&apos;T MAKE IT?</span>
      <span className="text-xl font-semibold text-black">tap to cancel</span>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="relative mx-auto" style={{ width: 300 }}>
        <div style={{ height: declined && dropProgress === 1 ? 'auto' : undefined }}>
          <div style={{ height: 250 }}>
            <Note item={item} deferred={declined} showText big />
          </div>
        </div>
        {stamp !== 'off' && (
          <div aria-hidden="true" className="absolute left-1/2 top-[150px] pointer-events-none" style={{
            transform: `translate(-50%,-50%) rotate(-8deg) scale(${stamp === 'in' ? 1.7 : 1})`,
            opacity: stamp === 'in' ? 0.25 : 0.9,
            transition: stamp === 'set' ? 'transform 120ms cubic-bezier(.3,1.6,.5,1), opacity 120ms' : 'none',
          }}>
            <span className="block px-4 py-2 font-black tracking-[0.2em] text-2xl" style={{ color: '#B5402F', border: '3px double #B5402F', borderRadius: 7 }}>DECLINED</span>
          </div>
        )}
        <dl className="mt-4 text-sm font-mono space-y-2">
          <Row k="Day" v="Today" />
          <Row k="Where" v={item.location ?? item.projectName ?? '-'} />
          {item.url && <Row k="Link" v={<a className="underline" href={item.url} target="_blank" rel="noopener noreferrer">Open ↗</a>} />}
        </dl>
        {!declined && (
          <div className="relative mt-4">
            <div style={{ transform: `translate(${130 * dropProgress}px,${330 * dropProgress}px) rotate(${28 * dropProgress}deg)`, transformOrigin: 'top left', transition: dropProgress ? 'transform 300ms ease-in' : 'none' }}>
              <div style={{ clipPath: `inset(0 ${100 - tearProgress * 100}% 0 0)`, transformOrigin: `${tearProgress * 100}% 0`, transform: `rotate(${-angle}deg)` }}>{stub}</div>
              <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${tearProgress * 100}%)` }}>{stub}</div>
            </div>
            <span aria-hidden="true" className="absolute top-0" style={{ left: `${tearProgress * 100}%`, transform: 'translate(-50%,-8px)', opacity: tearProgress >= 1 ? 0 : 1, transition: 'opacity 150ms' }}>
              <span className="block mx-auto rounded bg-[#292A30]" style={{ width: 26, height: 16 }} />
              <span className="block mx-auto rounded bg-[#292A30]" style={{ width: 14, height: 30, marginTop: -2 }} />
            </span>
            <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 opacity-0" onClick={run} disabled={busy || pending} />
          </div>
        )}
      </div>

      {!declined ? (
        <div className="space-y-4 pt-2">
          <label className="block text-sm">
            <span className="field-label">Reason (optional)</span>
            <input className="field-input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          {item.source === 'task' && item.received && (
            <p className="text-xs text-ink-500">This task was assigned to you, so its date is the assigner&apos;s to move. Open it in My tasks to send them your answer.</p>
          )}
          {item.source === 'task' && !item.received && (
            <label className="block text-sm">
              <span className="field-label">Move the task to (optional)</span>
              <input className="field-input" type="date" min={today} value={newDate} onChange={(e) => setNewDate(e.target.value)} />
            </label>
          )}
          <p className="text-xs text-ink-500">Declined here only. Your calendar and other people are not notified or changed.</p>
          <button type="button" className="btn-secondary w-full" onClick={run} disabled={busy || pending}>Can&apos;t make it</button>
        </div>
      ) : (
        <div className="space-y-2 pt-2 text-sm">
          <p>Declined here. Your calendar was not changed.{deferral?.reason ? ` Reason: ${deferral.reason}` : ''}{deferral?.newDate ? ` Moved to ${deferral.newDate}.` : ''}</p>
          {deferral && <button type="button" className="btn-secondary w-full" onClick={() => onUndo(deferral.id)}>Undo</button>}
        </div>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-ink-500">{k}</dt>
      <span aria-hidden="true" className="flex-1 border-b border-dotted border-ink-500/50" />
      <dd>{v}</dd>
    </div>
  );
}
