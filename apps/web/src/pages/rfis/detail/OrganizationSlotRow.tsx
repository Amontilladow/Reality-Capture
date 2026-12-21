import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type ProjectOrganizationSlot } from '@engineeringos/types';
import { getOrganizations, uploadOrganizationLogo } from '../../../lib/api/projects.api';
import { apiErrorMessage } from '../../../lib/api/client';
import { MobileFold } from '../../../components/ui/MobileFold';
import { projectKeys } from '../../../lib/query-keys';

export function OrganizationSlotRow({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const organizationsQuery = useQuery({
    queryKey: projectKeys.organizations(projectId),
    queryFn: () => getOrganizations(projectId),
    enabled: Boolean(projectId),
    retry: false,
  });
  const bySlot = new Map((organizationsQuery.data ?? []).map((o) => [o.slot, o]));

  // Inline shortcut for the same upload ManageMembersModal's organizations
  // section offers; lets whoever is already looking at the RFI header fix a
  // missing/wrong logo without leaving the page. Full name/reference/contact
  // editing still lives only in ManageMembersModal.
  const logoMutation = useMutation({
    mutationFn: ({ slot, file }: { slot: ProjectOrganizationSlot; file: File }) =>
      uploadOrganizationLogo(projectId, slot, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.organizations(projectId) });
    },
  });

  // Five "No logo" placeholders tell a reader nothing, so an unconfigured
  // strip only shows to someone who can fill it in.
  const configured = PROJECT_ORGANIZATION_SLOTS.some((slot) => bySlot.get(slot)?.logoUrl || bySlot.get(slot)?.name);
  if (!configured && !canEdit) return null;

  return (
    <MobileFold title="Project organizations" summary={configured ? undefined : 'No logos added yet'}>
    <section className="panel tick-frame p-4">
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-4">
        {PROJECT_ORGANIZATION_SLOTS.map((slot) => {
          const org = bySlot.get(slot);
          const isUploading = logoMutation.isPending && logoMutation.variables?.slot === slot;
          return (
            <div key={slot} className="flex flex-col items-center gap-2 text-center">
              {org?.logoUrl ? (
                <img
                  src={org.logoUrl}
                  alt={org.name ?? PROJECT_ORGANIZATION_SLOT_LABELS[slot]}
                  loading="lazy"
                  className="w-14 h-14 object-contain rounded border border-base-600 bg-base-950"
                />
              ) : (
                <div className="w-14 h-14 rounded border border-dashed border-base-600 bg-base-900/60 flex items-center justify-center text-ink-500 text-xs">
                  No logo
                </div>
              )}
              <div className="text-xs text-ink-500 font-medium">{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</div>
              {org?.name && <div className="text-xs text-ink-100 truncate max-w-full">{org.name}</div>}
              {canEdit && (
                <label className="text-xs text-blueprint hover:text-blueprint-hover cursor-pointer">
                  {isUploading ? 'Uploading…' : org?.logoUrl ? 'Change logo' : 'Upload logo'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png"
                    className="hidden"
                    disabled={logoMutation.isPending}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) logoMutation.mutate({ slot, file });
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>
      {logoMutation.isError && <p className="field-error mt-2">{apiErrorMessage(logoMutation.error)}</p>}
    </section>
    </MobileFold>
  );
}
