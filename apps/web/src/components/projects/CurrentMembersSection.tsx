import {
  ASSIGNABLE_COMPANY_ROLES, PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type CompanyRole,
  type ProjectOrganizationSlot,
} from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { CategoryRolePicker } from '../ui/CategoryRolePicker';
import type { ManageMembers } from './useManageMembers';

// Current members: organization on this project, company position, Project
// Lead and removal, with a bulk organization change for ticked rows.
export function CurrentMembersSection({ mm }: { mm: ManageMembers }) {
  const {
    ticked, setTicked, bulkSlot, setBulkSlot, overrideRole, setOverrideRole, membersQuery, usersQuery, companyTitleOf,
    addMutation, bulkOrgMutation, removeMutation, changeRoleMutation, isSuperAdmin, canManageOrganizations,
    orgSlotByUserId, setOrgSlotMutation,
  } = mm;
  return (
    <div className="space-y-2">
      <div className="field-label">Current members</div>
      {membersQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
      {membersQuery.data?.length === 0 && (
        <div className="text-sm text-ink-500">No one's been added to this project yet.</div>
      )}
      {removeMutation.isError && <p className="field-error">{apiErrorMessage(removeMutation.error)}</p>}
      {canManageOrganizations && (membersQuery.data ?? []).length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label="Select all members"
              checked={(membersQuery.data ?? []).length > 0 && ticked.size === (membersQuery.data ?? []).length}
              onChange={(e) => setTicked(e.target.checked ? new Set((membersQuery.data ?? []).map((m) => m.userId)) : new Set())}
            />
            Select all
          </label>
          {ticked.size > 0 && (
            <>
              <span>{ticked.size} selected</span>
              <Listbox aria-label="Organization for selected members" className="field-input !py-0 !w-auto text-xs" value={bulkSlot} onChange={(e) => setBulkSlot(e.target.value as ProjectOrganizationSlot | '')}>
                <option value="">No organization</option>
                {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                ))}
              </Listbox>
              <button type="button" className="btn-secondary !py-2 !px-2" onClick={() => bulkOrgMutation.mutate()} disabled={bulkOrgMutation.isPending}>
                {bulkOrgMutation.isPending ? 'Applying…' : 'Apply organization'}
              </button>
            </>
          )}
        </div>
      )}
      {bulkOrgMutation.isError && <p className="field-error">{apiErrorMessage(bulkOrgMutation.error)}</p>}
      {(membersQuery.data ?? []).map((m) => (
        // The pickers on the right are wider than this dialog leaves room
        // for beside a name, so the row wraps them under the name instead
        // of squeezing the name to one letter per line (user test 19 Dec 2026).
        <div key={m.userId} className="flex flex-wrap items-start gap-2 text-sm py-2 border-b border-base-700/60 last:border-0">
          {canManageOrganizations && (
            <input
              type="checkbox"
              className="shrink-0"
              aria-label={`Select ${[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}`}
              checked={ticked.has(m.userId)}
              onChange={(e) => setTicked((prev) => { const next = new Set(prev); if (e.target.checked) next.add(m.userId); else next.delete(m.userId); return next; })}
            />
          )}
          <div className="min-w-[12rem] flex-1 basis-48">
            <div className="text-ink-100 break-words">{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</div>
            <div className="text-ink-500 text-xs">
              {/* Managers edit the position in the picker on this row, so the text is only for people who cannot. */}
              {!canManageOrganizations && companyTitleOf(m.userId) && <span title="Company-wide position">{companyTitleOf(m.userId)}</span>}
              {orgSlotByUserId.get(m.userId) && (
                <span className="ml-2 text-ink-100" data-testid={`org-designation-${m.userId}`}>
                  · {PROJECT_ORGANIZATION_SLOT_LABELS[orgSlotByUserId.get(m.userId) as ProjectOrganizationSlot]} on this project
                </span>
              )}
              {m.role === 'project_lead' && <span className="ml-2 text-ink-100 font-medium">· Project Lead</span>}
              {m.role === 'subcontractor' && <span className="ml-2">· Subcontractor</span>}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
            {canManageOrganizations && (
              <Listbox aria-label="Organization slot"
                className="field-input !py-0 !w-auto text-xs"
                value={orgSlotByUserId.get(m.userId) ?? ''}
                onChange={(e) =>
                  setOrgSlotMutation.mutate({ userId: m.userId, slot: e.target.value as ProjectOrganizationSlot | '' })
                }
                disabled={setOrgSlotMutation.isPending}
                title="This person's organization on this project (client/PMC/LDC/main contractor/subcontractor)"
              >
                <option value="">No organization</option>
                {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                ))}
              </Listbox>
            )}
            {/* Position is company-wide: it is the same value as under Company members below, saved the same way
                and capped by the same authority rules on the server. */}
            {canManageOrganizations && (() => {
              const current = ((usersQuery.data?.data ?? []).find((u) => u.id === m.userId)?.companyRole ?? m.companyRole) as CompanyRole;
              const pos = overrideRole[m.userId] ?? current;
              return (
                <>
                  <CategoryRolePicker variant="compact" roles={ASSIGNABLE_COMPANY_ROLES} value={pos} onChange={(r) => setOverrideRole((prev) => ({ ...prev, [m.userId]: r }))} />
                  {pos !== current && (
                    <button type="button" className="btn-primary !py-2 !px-2 shrink-0" onClick={() => changeRoleMutation.mutate({ userId: m.userId, companyRole: pos })} disabled={changeRoleMutation.isPending}>
                      Save position
                    </button>
                  )}
                </>
              );
            })()}
            {canManageOrganizations && m.role !== 'subcontractor' && (
              <button
                type="button"
                onClick={() => addMutation.mutate({ userId: m.userId, role: m.role === 'project_lead' ? 'viewer' : 'project_lead' })}
                className="text-xs text-blueprint hover:text-blueprint-hover"
                disabled={addMutation.isPending}
              >
                {m.role === 'project_lead' ? 'Remove as Project Lead' : 'Make Project Lead'}
              </button>
            )}
            {isSuperAdmin && (
              <button
                onClick={() => removeMutation.mutate(m.userId)}
                className="text-xs text-danger hover:text-danger/80"
                disabled={removeMutation.isPending}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      ))}
      {setOrgSlotMutation.isError && <p className="field-error">{apiErrorMessage(setOrgSlotMutation.error)}</p>}
    </div>
  );
}
