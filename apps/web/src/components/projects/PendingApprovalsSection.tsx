import { SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { CategoryRolePicker } from '../ui/CategoryRolePicker';
import type { ManageMembers } from './useManageMembers';

// Company-wide: people who accepted an invite and wait for their position to be approved.
export function PendingApprovalsSection({ mm }: { mm: ManageMembers }) {
  const { overrideRole, setOverrideRole, pendingUsers, approveMutation } = mm;
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      <div className="field-label">Pending approvals</div>
      <p className="text-xs text-ink-500">
        Company-wide, not specific to this project: anyone who’s accepted an invite but hasn't been approved yet.
      </p>
      {pendingUsers.length === 0 && (
        <p className="text-sm text-ink-500">No one's waiting on approval.</p>
      )}
      {pendingUsers.map((u) => {
        const role = overrideRole[u.id] ?? (u.requestedCompanyRole as CompanyRole);
        return (
          <div key={u.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 text-sm py-2 border-b border-base-700/60 last:border-0">
            <div>
              <div className="text-ink-100">
                {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}
                {u.organizationName && <span className="text-ink-500 font-normal"> ({u.organizationName})</span>}
              </div>
              <div className="text-ink-500 text-xs">
                requested: {COMPANY_ROLE_LABELS[u.requestedCompanyRole as CompanyRole] ?? u.requestedCompanyRole}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
              <CategoryRolePicker
                variant="compact"
                roles={SELF_REQUESTABLE_COMPANY_ROLES}
                value={role}
                onChange={(r) => setOverrideRole((prev) => ({ ...prev, [u.id]: r }))}
              />
              <button
                onClick={() => approveMutation.mutate({ userId: u.id, companyRole: role })}
                className="btn-primary !py-2 !px-2 shrink-0"
                disabled={approveMutation.isPending}
              >
                Approve
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
