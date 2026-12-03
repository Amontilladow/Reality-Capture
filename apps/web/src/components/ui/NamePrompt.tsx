import { useState } from 'react';
import { Modal } from './Modal';

// The app's own single-line text prompt (house rule: no native prompt()/confirm()). Mount it only while it is
// needed; it starts from `initial` and calls onSubmit with the trimmed value.
export function NamePrompt({
  title, label, initial = '', confirmLabel = 'Save', onSubmit, onClose,
}: {
  title: string; label: string; initial?: string; confirmLabel?: string; onSubmit: (value: string) => void; onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ok = value.trim().length > 0;
  return (
    <Modal open onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ok) { onSubmit(value.trim()); onClose(); } }}>
        <div>
          <label className="field-label" htmlFor="name-prompt">{label}</label>
          <input id="name-prompt" autoFocus className="field-input" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!ok}>{confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}
