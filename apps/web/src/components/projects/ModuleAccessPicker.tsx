import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ACCESS_LEVEL_LABELS, EXTERNAL_MODULES, PROJECT_ORGANIZATION_SLOT_LABELS, defaultAccess, offeredLevels,
  type AccessLevel, type ModuleAccess, type OutsideSlot,
} from '@engineeringos/types';
import { setModuleAccess } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { projectKeys } from '../../lib/query-keys';
import { Listbox } from '../ui/Listbox';

/** What one outside company may read or write on this project, module by module. */
export function ModuleAccessPicker({ projectId, slot, saved }: { projectId: string; slot: OutsideSlot; saved?: ModuleAccess | null }) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<ModuleAccess | null>(null);
  const access = chosen ?? saved ?? defaultAccess(slot);
  const save = useMutation({
    mutationFn: () => setModuleAccess(projectId, slot, access),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.organizations(projectId) });
      setChosen(null);
    },
  });

  return (
    <div className="space-y-2">
      <div className="space-y-2">
        {EXTERNAL_MODULES.filter((m) => offeredLevels(slot, m.key).length > 1).map((m) => (
          <label key={m.key} className="block text-xs text-ink-300">
            <span className="block mb-2">{m.label}</span>
            <Listbox
              className="field-input !py-2 text-xs w-full"
              aria-label={`${PROJECT_ORGANIZATION_SLOT_LABELS[slot]}: ${m.label}`}
              value={access[m.key] ?? 'none'}
              onChange={(e) => setChosen({ ...access, [m.key]: e.target.value as AccessLevel })}
            >
              {offeredLevels(slot, m.key).map((level) => <option key={level} value={level}>{ACCESS_LEVEL_LABELS[level]}</option>)}
            </Listbox>
          </label>
        ))}
      </div>
      {save.isError && <p className="field-error">{apiErrorMessage(save.error)}</p>}
      {(chosen || !saved) && (
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary !px-4 !py-2">
          {save.isPending ? 'Saving…' : 'Save access'}
        </button>
      )}
    </div>
  );
}
