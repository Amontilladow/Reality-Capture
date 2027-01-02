import { ModuleAccessPicker } from './ModuleAccessPicker';
import { useAuthStore } from '../../store/auth.store';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type ProjectOrganizationSlot } from '@engineeringos/types';
import { upsertOrganization, uploadOrganizationLogo, type ProjectOrganization } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { projectKeys } from '../../lib/query-keys';
import type { ManageMembers } from './useManageMembers';

// The companies on a project (name, reference, contact, logo) and, for outside ones, what they may reach.
export function ProjectOrganizationsSection({ mm, projectId }: { mm: ManageMembers; projectId: string }) {
  const { canManageOrganizations, organizationsQuery, organizationsBySlot } = mm;
  // The server takes the access choice from the super admin only.
  const chooses = useAuthStore((s) => s.user?.companyRole === 'super_admin');
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      <div className="field-label">Project organizations</div>
      <p className="text-xs text-ink-500">
        Each company on this project: name, reference, contact and logo. Outside companies reach only the
        modules chosen under Module access. Requires the 'Manage team' permission on this project.
      </p>
      {!canManageOrganizations && (
        <p className="text-sm text-ink-500">You don't have permission to view or edit this project's organizations.</p>
      )}
      {canManageOrganizations && organizationsQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
      {canManageOrganizations && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6">
          {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
            <OrganizationRow
              key={slot}
              projectId={projectId}
              slot={slot}
              org={organizationsBySlot.get(slot)}
              canEdit={canManageOrganizations}
              chooses={chooses}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// One row per stakeholder slot. Edits are buffered locally and committed
// with an explicit "Save" button (shown only once a field actually differs
// from the server value): same "dirty -> Save button appears" pattern
// the Project team dialog already uses for its company-role pickers, rather than
// autosaving on blur. The logo, however, uploads immediately on file pick
// (EditProjectModal's pattern), independent of the row's Save button.
function OrganizationRow({
  projectId, slot, org, canEdit, chooses,
}: {
  projectId: string;
  slot: ProjectOrganizationSlot;
  org?: ProjectOrganization;
  canEdit: boolean;
  chooses: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(org?.name ?? '');
  const [orgRef, setOrgRef] = useState(org?.orgRef ?? '');
  const [contactName, setContactName] = useState(org?.contactName ?? '');
  const [contactEmail, setContactEmail] = useState(org?.contactEmail ?? '');
  const [showAccess, setShowAccess] = useState(false);

  // Re-sync the local buffer whenever the server row changes (e.g. after a
  // save, or the modal re-fetches): same pattern RfiDetailPage uses to
  // reset its own drafts when the underlying query data changes.
  useEffect(() => {
    setName(org?.name ?? '');
    setOrgRef(org?.orgRef ?? '');
    setContactName(org?.contactName ?? '');
    setContactEmail(org?.contactEmail ?? '');
  }, [org]);

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: projectKeys.organizations(projectId) });
  }

  const saveMutation = useMutation({
    mutationFn: () => upsertOrganization(projectId, slot, {
      name: name || undefined,
      orgRef: orgRef || undefined,
      contactName: contactName || undefined,
      contactEmail: contactEmail || undefined,
    }),
    // A company just added: ask straight away what it may reach.
    onSuccess: () => { if (!org?.name) setShowAccess(true); invalidate(); },
  });

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadOrganizationLogo(projectId, slot, file),
    onSuccess: invalidate,
  });

  const dirty =
    name !== (org?.name ?? '') ||
    orgRef !== (org?.orgRef ?? '') ||
    contactName !== (org?.contactName ?? '') ||
    contactEmail !== (org?.contactEmail ?? '');

  return (
    <div className="py-2 border-b border-base-700/60 last:border-0">
      <div className="flex items-start gap-4">
        <div className="shrink-0 flex flex-col items-center gap-2 w-16">
          {org?.logoUrl ? (
            <img src={org.logoUrl} alt="" loading="lazy" className="w-10 h-10 object-contain rounded border border-base-600 bg-base-950" />
          ) : (
            <div className="w-10 h-10 rounded border border-dashed border-base-600 bg-base-900/60 flex items-center justify-center text-ink-500 text-xs text-center">
              No logo
            </div>
          )}
          {canEdit && (
            <label className="text-xs text-blueprint hover:text-blueprint-hover cursor-pointer text-center">
              {logoMutation.isPending ? 'Uploading…' : org?.logoUrl ? 'Change' : 'Upload'}
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                disabled={logoMutation.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) logoMutation.mutate(file);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <div className="text-xs text-ink-500 font-medium">{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</div>
          <div className="grid grid-cols-2 gap-2">
            <input
              className="field-input !py-2 text-xs"
              placeholder="Organization name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!canEdit}
            />
            <input
              className="field-input !py-2 text-xs"
              placeholder="Reference"
              value={orgRef}
              onChange={(e) => setOrgRef(e.target.value)}
              disabled={!canEdit}
            />
            <input
              className="field-input !py-2 text-xs"
              placeholder="Contact name"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              disabled={!canEdit}
            />
            <input
              type="email"
              className="field-input !py-2 text-xs"
              placeholder="Contact email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              disabled={!canEdit}
            />
          </div>
          {saveMutation.isError && <p className="field-error">{apiErrorMessage(saveMutation.error)}</p>}
          {logoMutation.isError && <p className="field-error">{apiErrorMessage(logoMutation.error)}</p>}
          {chooses && slot !== 'main_contractor' && (
            <>
              <button type="button" aria-expanded={showAccess} onClick={() => setShowAccess((v) => !v)} className="text-xs text-blueprint hover:text-blueprint-hover">
                {showAccess ? 'Hide module access' : 'Module access'}
              </button>
              {showAccess && <ModuleAccessPicker projectId={projectId} slot={slot} saved={org?.moduleAccess} />}
            </>
          )}
        </div>

        {canEdit && dirty && (
          <button
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            className="btn-primary !px-4 !py-2 shrink-0"
          >
            {saveMutation.isPending ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>
    </div>
  );
}
