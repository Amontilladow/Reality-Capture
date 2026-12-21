import { useState } from 'react';
import type { ProjectPhase } from '@engineeringos/types';
import { PROJECT_PHASES, PROJECT_PHASE_LABELS } from '@engineeringos/types';
import { Listbox } from '../ui/Listbox';
import { EditIcon } from '../ui/icons';

export function PhaseEditor({
  phase,
  onSave,
  saving,
}: {
  phase?: ProjectPhase;
  onSave: (phase: ProjectPhase | '') => void;
  saving?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<ProjectPhase | ''>(phase ?? '');

  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <Listbox aria-label="Project phase"
          autoFocus
          className="field-input !py-2 !text-xs w-auto"
          value={value}
          onChange={(e) => setValue(e.target.value as ProjectPhase | '')}
        >
          <option value="">Unspecified</option>
          {PROJECT_PHASES.map((p) => (
            <option key={p} value={p}>{PROJECT_PHASE_LABELS[p]}</option>
          ))}
        </Listbox>
        <button
          onClick={() => { onSave(value); setEditing(false); }}
          disabled={saving}
          className="btn-primary !px-2 !py-2 shrink-0"
        >
          Save
        </button>
        <button onClick={() => { setValue(phase ?? ''); setEditing(false); }} className="btn-ghost !px-2 !py-2 shrink-0">
          Cancel
        </button>
      </div>
    );
  }

  return (
    <button onClick={() => setEditing(true)} className="flex items-center gap-2 min-h-6 text-xs text-ink-500 hover:text-blueprint">
      <span>{phase ? PROJECT_PHASE_LABELS[phase] : 'Set phase'}</span>
      <EditIcon className="w-3 h-3" />
    </button>
  );
}

