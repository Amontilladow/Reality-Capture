import {
  PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type CompanyRole, type ProjectOrganizationSlot,
} from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { Listbox } from '../ui/Listbox';
import type { ManageMembers } from './useManageMembers';

// Add people from the company directory: search, tick several, pick their
// organization and whether they lead the project.
export function AddMembersSection({ mm }: { mm: ManageMembers }) {
  const {
    picked, setPicked, search, setSearch, addSlot, setAddSlot, makeLead, setMakeLead, usersQuery, addableUsers,
    shownUsers, pickedHasSubcontractor, pickedAllSubcontractors, bulkAddMutation, isSuperAdmin, canManageOrganizations,
  } = mm;
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      <div className="field-label">Add people from your company to this project</div>
      {usersQuery.isSuccess && addableUsers.length === 0 ? (
        <p className="text-xs text-ink-500">
          Everyone in your company is already on this project. To bring in someone new, use
          {isSuperAdmin ? ' your company’s sign-up link or ' : ' '}an invite below.
        </p>
      ) : (
        <div className="space-y-4">
          <div>
            <input type="search" className="field-input" aria-label="Search people" placeholder="Search by name, email or position…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="flex items-center justify-between mt-2 text-xs text-ink-500">
              <span>{picked.size} selected</span>
              <button
                type="button"
                className="text-blueprint hover:text-blueprint-hover"
                onClick={() => setPicked((prev) => {
                  const next = new Set(prev);
                  const allShown = shownUsers.length > 0 && shownUsers.every((u) => next.has(u.id));
                  shownUsers.forEach((u) => (allShown ? next.delete(u.id) : next.add(u.id)));
                  return next;
                })}
              >
                {shownUsers.length > 0 && shownUsers.every((u) => picked.has(u.id)) ? 'Clear shown' : 'Select all shown'}
              </button>
            </div>
            <ul role="group" aria-label="People to add" className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-base-600 divide-y divide-base-700/60">
              {shownUsers.length === 0 && <li className="px-4 py-2 text-sm text-ink-500">No one matches your search.</li>}
              {shownUsers.map((u) => (
                <li key={u.id}>
                  <label className="flex items-center gap-4 px-4 py-2 text-sm cursor-pointer hover:bg-ink-100/5">
                    <input
                      type="checkbox"
                      checked={picked.has(u.id)}
                      onChange={(e) => setPicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(u.id); else next.delete(u.id); return next; })}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-ink-100 truncate">{[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}</span>
                      <span className="block text-xs text-ink-500 truncate">{COMPANY_ROLE_LABELS[u.companyRole as CompanyRole] ?? u.companyRole}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {canManageOrganizations && (
              <label className="block">
                <span className="text-xs text-ink-500 mb-2 block">Organization on this project (for everyone selected)</span>
                <Listbox aria-label="Organization for everyone added" className="field-input" value={addSlot} onChange={(e) => setAddSlot(e.target.value as ProjectOrganizationSlot | '')}>
                  <option value="">No organization</option>
                  {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                    <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                  ))}
                </Listbox>
              </label>
            )}
            {!pickedAllSubcontractors && (
              <label className="flex items-center gap-2 text-sm text-ink-300 sm:self-end sm:pb-2">
                <input type="checkbox" checked={makeLead} onChange={(e) => setMakeLead(e.target.checked)} />
                Make Project Lead (full authority on this project)
              </label>
            )}
            {pickedHasSubcontractor && (
              <p className="sm:col-span-2 text-xs text-ink-300">
                Subcontractor staff only see their own company’s RFIs and close the NCRs and SORs addressed to
                their company; your QA/QC confirms each closure. They always join as Subcontractor.
              </p>
            )}
            <p className="sm:col-span-2 text-xs text-ink-500">
              What they can do here follows their position, set once for the whole company. You can change a position
              on the person’s own row above.
            </p>
          </div>
        </div>
      )}

      {bulkAddMutation.isError && <p className="field-error">{apiErrorMessage(bulkAddMutation.error)}</p>}

      {addableUsers.length > 0 && (
        <button
          onClick={() => bulkAddMutation.mutate()}
          className="btn-primary w-full"
          disabled={picked.size === 0 || bulkAddMutation.isPending}
        >
          {bulkAddMutation.isPending ? 'Adding…' : picked.size > 1 ? `Add ${picked.size} people to project` : 'Add to project'}
        </button>
      )}
    </div>
  );
}
