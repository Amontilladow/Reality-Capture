import { ASSIGNABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { EmailLink } from '../ui/EmailLink';
import { apiErrorMessage } from '../../lib/api/client';
import { CategoryRolePicker } from '../ui/CategoryRolePicker';
import type { ManageMembers } from './useManageMembers';

// Company-wide directory: position, sign-in link, deactivate or cancel an invitation.
export function CompanyMembersSection({ mm }: { mm: ManageMembers }) {
  const {
    currentUser, overrideRole, setOverrideRole, usersQuery, cancelInvitationMutation, deactivateMutation, resetLinks,
    resetPasswordMutation, canResetPasswords, changeRoleMutation, isSuperAdmin,
  } = mm;
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      <div className="field-label">Company members</div>
      <p className="text-xs text-ink-500">
        Deactivating someone revokes their access company-wide (not just this project) and frees their seat.
        Only a super admin can deactivate people, remove them from a project, or cancel an invitation that was never accepted.
      </p>
      {deactivateMutation.isError && <p className="field-error">{apiErrorMessage(deactivateMutation.error)}</p>}
      {cancelInvitationMutation.isError && <p className="field-error">{apiErrorMessage(cancelInvitationMutation.error)}</p>}
      {changeRoleMutation.isError && <p className="field-error">{apiErrorMessage(changeRoleMutation.error)}</p>}
      {resetPasswordMutation.isError && <p className="field-error">{apiErrorMessage(resetPasswordMutation.error)}</p>}
      {(usersQuery.data?.data ?? []).map((u) => {
        const isSelf = u.id === currentUser?.id;
        const role = overrideRole[u.id] ?? (u.companyRole as CompanyRole);
        const roleChanged = role !== u.companyRole;
        const resetResult = resetLinks[u.id];
        return (
          <div key={u.id} className="py-2 border-b border-base-700/60 last:border-0">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-4 text-sm">
              <div className="min-w-0">
                <div className="text-ink-100">
                  {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}
                  {u.organizationName && <span className="text-ink-500 font-normal"> ({u.organizationName})</span>}
                </div>
                <div className="text-ink-500 text-xs">
                  <EmailLink email={u.email} className="text-ink-500 hover:text-blueprint-hover" />
                  {!u.firstName && !u.lastName && ' (invited, hasn’t accepted yet)'}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
                {/* Unlike the self-requested-role picker above, super_admin IS a
                      valid option here; this is an admin deliberately setting someone
                      else's role, and excluding it would make an existing super_admin's
                      own row silently misdisplay as company_admin, with a Save button
                      one click away from actually demoting them. */}
                <CategoryRolePicker
                  variant="compact"
                  roles={ASSIGNABLE_COMPANY_ROLES}
                  value={role}
                  onChange={(r) => setOverrideRole((prev) => ({ ...prev, [u.id]: r }))}
                />
                {roleChanged && (
                  <button
                    onClick={() => changeRoleMutation.mutate({ userId: u.id, companyRole: role })}
                    className="btn-primary !py-2 !px-2 shrink-0"
                    disabled={changeRoleMutation.isPending}
                  >
                    Save
                  </button>
                )}
                {canResetPasswords && (
                  <button
                    onClick={() => resetPasswordMutation.mutate(u.id)}
                    className="text-xs text-blueprint hover:text-blueprint-hover shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    disabled={resetPasswordMutation.isPending}
                    title="Email this person a password reset link and show the link here so you can send it yourself if the email is held back"
                  >
                    Send sign-in link
                  </button>
                )}
                {!isSuperAdmin ? null : !u.firstName && !u.lastName ? (
                  // Never accepted: the super admin can cancel the invitation (removes them from the company and every project).
                  <button
                    data-testid={`cancel-invitation-${u.id}`}
                    onClick={() => cancelInvitationMutation.mutate(u.id)}
                    className="text-xs text-danger hover:text-danger/80 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    disabled={cancelInvitationMutation.isPending}
                  >
                    Cancel invitation
                  </button>
                ) : (
                  <button
                    onClick={() => deactivateMutation.mutate(u.id)}
                    className="text-xs text-danger hover:text-danger/80 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    disabled={deactivateMutation.isPending || isSelf}
                    title={isSelf ? "You can't deactivate your own account." : undefined}
                  >
                    Deactivate
                  </button>
                )}
              </div>
            </div>
            {resetResult && (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-ink-100">
                  Reset link for {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}, expires {new Date(resetResult.expiresAt).toLocaleString()}:
                </p>
                <div className="flex gap-2">
                  <input readOnly className="field-input font-mono text-xs" value={resetResult.resetLink} onClick={(e) => e.currentTarget.select()} />
                  <button onClick={() => navigator.clipboard.writeText(resetResult.resetLink)} className="btn-secondary shrink-0 !py-2 ">
                    Copy
                  </button>
                </div>
                <p className="text-xs text-ink-500" data-testid={`reset-email-status-${u.id}`}>
                  {resetResult.emailStatus === 'sent'
                    ? 'An email with this link was accepted by the mail server. If they do not receive it, copy the link above and send it to them yourself (WhatsApp, in person).'
                    : 'The email could not be sent. Copy the link above and send it to them yourself (WhatsApp, email, in person).'}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
