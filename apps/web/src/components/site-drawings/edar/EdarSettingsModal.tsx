import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EdarProjectSettings } from '@engineeringos/types';
import { Modal } from '../../ui/Modal';
import { Listbox } from '../../ui/Listbox';
import { apiErrorMessage } from '../../../lib/api/client';
import { getEdarPeople, getEdarSettings, updateEdarSettings } from '../../../lib/api/edar.api';
import { edarKeys } from '../../../lib/query-keys';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']] as const;

// Per-project engineering review settings: what consultant Code A and Code B mean on this project, the 24-hour SLA
// with its reminder and escalation points, the working-hours calendar, and the default reviewer. The server allows
// engineering reviewers and company administrators to save; everyone else gets its refusal.
export function EdarSettingsModal({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: edarKeys.settings(projectId), queryFn: () => getEdarSettings(projectId), enabled: open });
  const people = useQuery({ queryKey: edarKeys.people(projectId), queryFn: () => getEdarPeople(projectId), enabled: open });
  const [f, setF] = useState<EdarProjectSettings | null>(null);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  const save = useMutation({
    // The server's settings body has no projectId (the route names the project), and it refuses unknown fields.
    mutationFn: (all: EdarProjectSettings) => { const body: Partial<EdarProjectSettings> = { ...all }; delete body.projectId; return updateEdarSettings(projectId, body); },
    onSuccess: (s) => { queryClient.setQueryData(edarKeys.settings(projectId), s); onClose(); },
  });
  const set = (patch: Partial<EdarProjectSettings>) => setF((x) => (x ? { ...x, ...patch } : x));
  const num = (v: string) => Math.max(1, Math.round(Number(v) || 1));

  return (
    <Modal open={open} onClose={onClose} title="Engineering review settings">
      {!f ? <p className="text-sm text-ink-500">Loading…</p> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f); }}>
          <fieldset className="grid sm:grid-cols-2 gap-2">
            <legend className="field-label">Consultant codes on this project</legend>
            <label className="text-xs text-ink-300">Code A label<input className="field-input w-full" value={f.codeALabel} onChange={(e) => set({ codeALabel: e.target.value })} required /></label>
            <label className="text-xs text-ink-300">Code A meaning<input className="field-input w-full" value={f.codeADescription ?? ''} onChange={(e) => set({ codeADescription: e.target.value })} /></label>
            <label className="text-xs text-ink-300">Code B label<input className="field-input w-full" value={f.codeBLabel} onChange={(e) => set({ codeBLabel: e.target.value })} required /></label>
            <label className="text-xs text-ink-300">Code B meaning<input className="field-input w-full" value={f.codeBDescription ?? ''} onChange={(e) => set({ codeBDescription: e.target.value })} /></label>
          </fieldset>
          <fieldset className="grid grid-cols-3 gap-2">
            <legend className="field-label">Initial assessment (hours)</legend>
            <label className="text-xs text-ink-300">SLA<input type="number" min={1} className="field-input w-full" value={f.slaHours} onChange={(e) => set({ slaHours: num(e.target.value) })} /></label>
            <label className="text-xs text-ink-300">Reminder at<input type="number" min={1} className="field-input w-full" value={f.reminderHours} onChange={(e) => set({ reminderHours: num(e.target.value) })} /></label>
            <label className="text-xs text-ink-300">Escalate at<input type="number" min={1} className="field-input w-full" value={f.escalationHours} onChange={(e) => set({ escalationHours: num(e.target.value) })} /></label>
          </fieldset>
          <fieldset className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-ink-100">
              <input type="checkbox" checked={f.workingHoursEnabled} onChange={(e) => set({ workingHoursEnabled: e.target.checked })} />
              Count working hours only
            </label>
            {f.workingHoursEnabled && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
                {DAYS.map(([d, l]) => (
                  <label key={d} className="flex items-center gap-2">
                    <input type="checkbox" checked={f.workingDays.includes(d)}
                      onChange={(e) => set({ workingDays: e.target.checked ? [...f.workingDays, d].sort() : f.workingDays.filter((x) => x !== d) })} />{l}
                  </label>
                ))}
                <input type="time" aria-label="Working day starts" className="field-input w-auto" value={f.workingStart} onChange={(e) => set({ workingStart: e.target.value })} />
                <span>to</span>
                <input type="time" aria-label="Working day ends" className="field-input w-auto" value={f.workingEnd} onChange={(e) => set({ workingEnd: e.target.value })} />
                <span className="text-ink-500">({f.timeZone})</span>
              </div>
            )}
          </fieldset>
          <label className="block text-xs text-ink-300">Default reviewer
            <Listbox aria-label="Default reviewer" value={f.defaultReviewerId ?? ''} onChange={(e) => set({ defaultReviewerId: e.target.value || null })} className="field-input w-full">
              <option value="">No default (every project reviewer is notified)</option>
              {(people.data?.reviewers ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Listbox>
          </label>
          {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save settings'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
