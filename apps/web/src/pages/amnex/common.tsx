import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  riskBand, riskScore, CONTROL_LEVELS, CONTROL_LEVEL_LABELS,
  type AmnexEntity, type AmnexOptions, type RiskBand, type RiskControl, type RiskMatrix,
} from '@engineeringos/types';
import { amnexApi, amnexKeys, type AmnexEvent, type AmnexFile } from '../../lib/api/amnex.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Input, SelectField, Textarea } from '../../components/ui/Field';
import { StatusBadge } from '../../components/ui/Badge';
import { TakePhotoButton } from '../../components/ui/TakePhotoButton';
import type { StatusTone } from '../../lib/status-tone';
import { loadSavedForm, saveForm } from '../../lib/saved-form';
import { confirmDialog } from '../../store/confirm.store';
import { showToast } from '../../store/toast.store';

export interface TabProps { projectId: string; options: AmnexOptions }

export const words = (v: string) => v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const moment = (v: string) => new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const STATUS_TONES: Record<string, StatusTone> = {
  open: 'warning', submitted: 'info', approved: 'success', closed: 'neutral', draft: 'neutral', returned: 'warning', reported: 'warning', investigating: 'progress',
  pending_approval: 'progress', in_progress: 'progress', pending_verification: 'progress', published: 'success', archived: 'neutral',
};
export const Status = ({ value }: { value: string }) => <StatusBadge tone={STATUS_TONES[value] ?? 'neutral'} label={words(value)} />;

const BAND_TONES: Record<RiskBand, StatusTone> = { low: 'success', medium: 'warning', high: 'danger', critical: 'critical' };
export function Risk({ likelihood, severity, matrix }: { likelihood: number; severity: number; matrix: RiskMatrix }) {
  const score = riskScore(likelihood, severity);
  const band = riskBand(score, matrix);
  return <StatusBadge tone={BAND_TONES[band]} label={`${words(band)} ${score}`} />;
}

export function RiskPicker({ label, matrix, likelihood, severity, optional, onChange }: {
  label: string; matrix: RiskMatrix; likelihood: number | null; severity: number | null; optional?: boolean;
  onChange: (likelihood: number | null, severity: number | null) => void;
}) {
  const options = (names: string[]) => [
    <option key="" value="">{optional ? 'Not rated' : 'Choose'}</option>,
    ...names.map((n, i) => <option key={n} value={i + 1}>{`${i + 1} · ${n}`}</option>),
  ];
  const num = (v: string) => (v ? Number(v) : null);
  return (
    <fieldset className="min-w-0">
      <legend className="field-label flex items-center gap-2">
        {label}{likelihood && severity ? <Risk likelihood={likelihood} severity={severity} matrix={matrix} /> : null}
      </legend>
      <div className="grid grid-cols-2 gap-4">
        <SelectField label="Likelihood" aria-label={`${label}: likelihood`} value={likelihood ?? ''} onChange={(e) => onChange(num(e.target.value), severity)}>{options(matrix.likelihood)}</SelectField>
        <SelectField label="Severity" aria-label={`${label}: severity`} value={severity ?? ''} onChange={(e) => onChange(likelihood, num(e.target.value))}>{options(matrix.severity)}</SelectField>
      </div>
    </fieldset>
  );
}

/** Controls in the order of the hierarchy: removing the hazard comes before PPE. */
export function Controls({ value, onChange }: { value: RiskControl[]; onChange: (v: RiskControl[]) => void }) {
  const set = (i: number, patch: Partial<RiskControl>) => onChange(value.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-4">
      {value.map((c, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[12rem_1fr_10rem_auto] sm:items-end">
          <SelectField label="Control type" value={c.level} onChange={(e) => set(i, { level: e.target.value as RiskControl['level'] })}>
            {CONTROL_LEVELS.map((l) => <option key={l} value={l}>{CONTROL_LEVEL_LABELS[l]}</option>)}
          </SelectField>
          <Input label="Control" value={c.description} onChange={(e) => set(i, { description: e.target.value })} />
          <Input label="Owner" requirement="optional" value={c.owner ?? ''} onChange={(e) => set(i, { owner: e.target.value })} />
          <button type="button" className="btn btn-secondary" onClick={() => onChange(value.filter((_, n) => n !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn btn-secondary" onClick={() => onChange([...value, { level: 'engineering', description: '' }])}>Add control</button>
    </div>
  );
}
export const cleanControls = (controls: RiskControl[]) =>
  controls.filter((c) => c.description.trim()).map((c) => ({ level: c.level, description: c.description.trim(), ...(c.owner?.trim() ? { owner: c.owner.trim() } : {}) }));

export interface Place { locationId: string; area: string; contractorId: string }
export function PlaceFields({ options, value, onChange }: { options: AmnexOptions; value: Place; onChange: (patch: Partial<Place>) => void }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <SelectField label="Location" requirement="optional" value={value.locationId} onChange={(e) => onChange({ locationId: e.target.value })}>
        <option value="">None</option>
        {options.locations.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </SelectField>
      <Input label="Work area or zone" requirement="optional" value={value.area} onChange={(e) => onChange({ area: e.target.value })} />
      <SelectField label="Contractor" requirement="optional" value={value.contractorId} onChange={(e) => onChange({ contractorId: e.target.value })}>
        <option value="">Main contractor</option>
        {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </SelectField>
    </div>
  );
}
export const placeBody = (p: Place) => ({ locationId: p.locationId || null, area: p.area.trim() || null, contractorId: p.contractorId || null });

export function PersonField({ label, options, value, onChange }: { label: string; options: AmnexOptions; value: string; onChange: (v: string) => void }) {
  return (
    <SelectField label={label} requirement="optional" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not assigned</option>
      {options.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </SelectField>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h2 className="text-base font-display font-bold">{title}</h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-500">{children}</p>;

/** A register row: one record, opened by tapping anywhere on it. Built for a thumb on a phone. */
export function Row({ reference, title, meta, chips, onOpen }: { reference: string; title: string; meta: (string | null | undefined)[]; chips: ReactNode; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="w-full text-left py-4 flex flex-wrap items-center gap-x-4 gap-y-2 hover:bg-ink-100/5">
        <span className="min-w-0 flex-1 basis-56">
          <span className="block text-sm font-semibold break-words">{title}</span>
          <span className="block text-xs text-ink-500">{[reference, ...meta].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2">{chips}</span>
      </button>
    </li>
  );
}
export const Rows = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-base-600/60">{children}</ul>;

/** The list on a tab, with its loading, failure and empty states. */
export function useRecords<T>(projectId: string, path: string, params?: object) {
  return useQuery({ queryKey: [...amnexKeys.all(projectId), path, params ?? {}], queryFn: () => amnexApi.get<T>(projectId, path, params) });
}
export function ListState({ query, empty }: { query: { isLoading: boolean; isError: boolean; data?: unknown[] }; empty: string }) {
  if (query.isLoading) return <Note>Loading…</Note>;
  if (query.isError) return <p role="alert" className="text-sm text-danger">Could not load. Try refreshing.</p>;
  return query.data?.length ? null : <Note>{empty}</Note>;
}

/** The open record is in the address, so a link or a notification lands on it. */
export function useOpenRecord() {
  const [params, setParams] = useSearchParams();
  return {
    openId: params.get('id'),
    open: (id: string | null) => setParams((p) => { if (id) p.set('id', id); else p.delete('id'); return p; }, { replace: true }),
  };
}

/** A change: reports the outcome and refreshes everything for this project. */
export function useAmnexAction<V, R>(projectId: string, run: (v: V) => Promise<R>, done?: string | ((r: R) => string), then?: (r: R) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (r) => {
      if (done) showToast(typeof done === 'string' ? done : done(r), 'success');
      void client.invalidateQueries({ queryKey: amnexKeys.all(projectId) });
      void client.invalidateQueries({ queryKey: amnexKeys.summaries });
      then?.(r);
    },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
}

/**
 * A new record's form, remembered per project on this device: switching project, or losing the page on site, loses nothing.
 * The request id stays with the draft, so sending it twice creates one record.
 */
export function useDraft<T extends object>(key: string, initial: T) {
  const blank = () => ({ ...initial, clientRequestId: crypto.randomUUID() });
  const [form, setForm] = useState(() => loadSavedForm(key, blank()));
  const current = useRef(key);
  useEffect(() => {
    if (current.current !== key) { current.current = key; setForm(loadSavedForm(key, blank())); return; }
    saveForm(key, form);
  }, [key, form]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    form,
    set: (patch: Partial<T>) => setForm((f) => ({ ...f, ...patch })),
    clear: () => { const next = blank(); saveForm(key, next); setForm(next); },
  };
}

/** Steps that change a record's state. A step that needs a reason shows the note box first. */
export function Steps({ steps, busy, onStep }: {
  steps: { key: string; label: string; primary?: boolean; note?: 'required' | 'optional' }[]; busy: boolean; onStep: (key: string, note: string) => void;
}) {
  const [note, setNote] = useState('');
  if (!steps.length) return null;
  return (
    <div className="space-y-4">
      {steps.some((s) => s.note) && <Textarea label="Note" requirement="optional" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}
      <div className="flex flex-wrap gap-2">
        {steps.map((s) => (
          <button key={s.key} type="button" className={`btn ${s.primary ? 'btn-primary' : 'btn-secondary'}`} disabled={busy || (s.note === 'required' && !note.trim())}
            title={s.note === 'required' && !note.trim() ? 'Write a note first' : undefined} onClick={() => { onStep(s.key, note.trim()); setNote(''); }}>
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function History({ projectId, entity, id }: { projectId: string; entity: AmnexEntity; id: string }) {
  const q = useRecords<AmnexEvent[]>(projectId, `/records/${entity}/${id}/history`);
  if (!q.data?.length) return null;
  return (
    <div>
      <h4 className="field-label">History</h4>
      <ul className="space-y-2 text-xs text-ink-500">
        {q.data.map((e) => (
          <li key={e.id}>{moment(e.createdAt)} · {e.userName ?? 'Removed user'} · {words(e.action)}{e.note ? `: ${e.note}` : ''}</li>
        ))}
      </ul>
    </div>
  );
}

export function Evidence({ projectId, entity, id, canAdd, canRemove }: { projectId: string; entity: AmnexEntity; id: string; canAdd: boolean; canRemove: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const q = useRecords<AmnexFile[]>(projectId, `/records/${entity}/${id}/files`);
  const add = useAmnexAction(projectId, (file: File) => amnexApi.uploadFile(projectId, entity, id, file), 'File added.');
  const remove = useAmnexAction(projectId, (fileId: string) => amnexApi.removeFile(projectId, fileId), 'File removed.');
  return (
    <div>
      <h4 className="field-label">Photos and files</h4>
      {q.isError && <Note>Only the HSE team can see the files here.</Note>}
      <ul className="space-y-2 mb-2">
        {q.data?.map((f) => (
          <li key={f.id} className="flex items-center justify-between gap-4 text-sm">
            <a href={f.url} target="_blank" rel="noreferrer" className="text-blueprint underline break-all">{f.fileName}</a>
            {canRemove && (
              <button type="button" className="text-xs text-ink-500 hover:text-danger"
                onClick={async () => { if (await confirmDialog({ message: `Remove ${f.fileName}? The file is deleted.` })) remove.mutate(f.id); }}>Remove</button>
            )}
          </li>
        ))}
      </ul>
      {canAdd && !q.isError && (
        <div className="flex flex-wrap gap-2">
          <TakePhotoButton onPhoto={(file) => add.mutate(file)} disabled={add.isPending} />
          <input ref={input} type="file" className="sr-only" aria-label="Attach a file" accept="image/*,video/*,.pdf,.docx,.xlsx"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) add.mutate(f); }} />
          <button type="button" className="btn btn-secondary" disabled={add.isPending} onClick={() => input.current?.click()}>{add.isPending ? 'Uploading…' : 'Attach file'}</button>
        </div>
      )}
    </div>
  );
}
