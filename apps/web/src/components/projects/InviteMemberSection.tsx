import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type ProjectOrganizationSlot } from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { CategoryRolePicker } from '../ui/CategoryRolePicker';
import type { ManageMembers } from './useManageMembers';

// Invite one new person by email, with their position and organization.
export function InviteMemberSection({ mm }: { mm: ManageMembers }) {
  const {
    showInvite, setShowInvite, inviteEmail, setInviteEmail, inviteSlot, setInviteSlot, invitePosition, setInvitePosition,
    inviteMutation, inviteLink, invitableRoles, isSuperAdmin, canManageOrganizations,
  } = mm;
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      {!showInvite ? (
        <button onClick={() => setShowInvite(true)} className="text-sm text-blueprint hover:text-blueprint-hover">
          + Or invite one person by email
        </button>
      ) : (
        <>
          <div className="field-label">Invite a new person</div>
          <p className="text-xs text-ink-500">
            You choose their position here. They see it when they accept and cannot change it.
            The invitation is emailed to them. If the email can't be sent, you'll get a link to copy and send them yourself.
          </p>
          <input
            type="email"
            className="field-input"
            placeholder="their.email@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <CategoryRolePicker
            roleLabel="Position"
            hint={isSuperAdmin ? 'Final: it takes effect when they accept.' : 'An administrator approves this before they get access.'}
            roles={invitableRoles}
            value={invitePosition || invitableRoles[0]}
            onChange={setInvitePosition}
          />
          {canManageOrganizations && (
            <div>
              <div className="text-xs text-ink-500 mb-2">Organization on this project (optional)</div>
              <Listbox aria-label="Invitee organization"
                className="field-input"
                value={inviteSlot}
                onChange={(e) => setInviteSlot(e.target.value as ProjectOrganizationSlot | '')}
              >
                <option value="">No organization yet</option>
                {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
                ))}
              </Listbox>
              <p className="text-xs text-ink-500 mt-2">
                Recorded for this project only. It does not change their company role or what they are allowed to do.
              </p>
            </div>
          )}

          {inviteMutation.isError && <p className="field-error">{apiErrorMessage(inviteMutation.error)}</p>}

          {inviteMutation.data?.invitationSent ? (
            <p className="text-xs text-ink-100">
              Invitation emailed to {inviteMutation.data.email}. The link expires in 7 days.
            </p>
          ) : inviteLink ? (
            <div className="space-y-2">
              <p className="text-xs text-ink-100">
                Invite created for {inviteMutation.data?.email}, but the email could not be sent. Send them this link, which expires in 7 days:
              </p>
              <div className="flex gap-2">
                <input readOnly className="field-input font-mono text-xs" value={inviteLink} onClick={(e) => e.currentTarget.select()} />
                <button
                  onClick={() => navigator.clipboard.writeText(inviteLink)}
                  className="btn-secondary shrink-0"
                >
                  Copy
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => inviteMutation.mutate({ email: inviteEmail, companyRole: invitePosition || invitableRoles[0], ...(inviteSlot ? { organizationSlot: inviteSlot } : {}) })}
              className="btn-primary w-full"
              disabled={!inviteEmail || inviteMutation.isPending}
            >
              {inviteMutation.isPending ? 'Sending invite…' : 'Send invite'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
