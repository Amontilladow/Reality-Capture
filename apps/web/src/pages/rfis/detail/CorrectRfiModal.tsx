import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { RFI_DISCIPLINES, RFI_DISCIPLINE_LABELS, type RfiDiscipline } from '@engineeringos/types';
import { Modal } from '../../../components/ui/Modal';
import { Listbox } from '../../../components/ui/Listbox';
import { updateRfi, type RfiListItem } from '../../../lib/api/rfis.api';
import { apiErrorMessage } from '../../../lib/api/client';

// Corrects what was typed or read from the uploaded file, at any status. It changes the record only, never the
// workflow: a closed RFI stays closed.
export function CorrectRfiModal({ projectId, rfi, onClose, onSaved }: {
  projectId: string; rfi: RfiListItem; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState({
    originReference: rfi.originReference ?? '', subject: rfi.subject ?? '', discipline: (rfi.discipline ?? '') as RfiDiscipline | '',
    question: rfi.question ?? '', answer: rfi.answer ?? '',
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = useMutation({
    mutationFn: () => updateRfi(projectId, rfi.id, {
      originReference: f.originReference.trim() || undefined, subject: f.subject.trim(), question: f.question,
      discipline: f.discipline || undefined, answer: f.answer || undefined,
    }),
    onSuccess: () => { onSaved(); onClose(); },
  });

  return (
    <Modal open onClose={onClose} title="Correct RFI details">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <label className="block text-xs text-ink-300">RFI number on the form
          <input className="field-input w-full" maxLength={255} value={f.originReference} onChange={(e) => set({ originReference: e.target.value })} />
        </label>
        <label className="block text-xs text-ink-300">Title
          <input className="field-input w-full" maxLength={500} required value={f.subject} onChange={(e) => set({ subject: e.target.value })} />
        </label>
        <label className="block text-xs text-ink-300">Discipline
          <Listbox aria-label="Discipline" className="field-input w-full" value={f.discipline} onChange={(e) => set({ discipline: e.target.value as RfiDiscipline })}>
            {RFI_DISCIPLINES.map((d) => <option key={d} value={d}>{RFI_DISCIPLINE_LABELS[d]}</option>)}
          </Listbox>
        </label>
        <label className="block text-xs text-ink-300">Question
          <textarea className="field-input w-full min-h-[128px]" required value={f.question} onChange={(e) => set({ question: e.target.value })} />
        </label>
        <label className="block text-xs text-ink-300">Response
          <textarea className="field-input w-full min-h-[128px]" value={f.answer} onChange={(e) => set({ answer: e.target.value })} />
        </label>
        {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save corrections'}</button>
        </div>
      </form>
    </Modal>
  );
}
