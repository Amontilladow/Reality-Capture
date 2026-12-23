import { PROJECT_PERMISSIONS } from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { PROJECT_PERMISSION_LABELS } from '../../lib/constants/issue-constants';
import type { ManageMembers } from './useManageMembers';

// Per-project permission grants for Company Admin accounts.
export function ProjectPermissionsSection({ mm }: { mm: ManageMembers }) {
  const { companyAdmins, grantedSet, grantMutation, revokeMutation } = mm;
  return (
    <div className="pt-2 border-t border-base-600 space-y-4">
      <div className="field-label">Project permissions</div>
      <p className="text-xs text-ink-500">
        A Company Admin has no authority on a project by default. Grant them specific permissions here,
        scoped to just this project. Only a Super Admin can grant or revoke these.
      </p>
      {(grantMutation.isError) && <p className="field-error">{apiErrorMessage(grantMutation.error)}</p>}
      {(revokeMutation.isError) && <p className="field-error">{apiErrorMessage(revokeMutation.error)}</p>}
      {companyAdmins.length === 0 && (
        <p className="text-sm text-ink-500">No Company Admin accounts to grant permissions to.</p>
      )}
      {companyAdmins.map((u) => (
        <div key={u.id} className="py-2 border-b border-base-700/60 last:border-0">
          <div className="text-ink-100 text-sm">{[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}</div>
          <div className="flex flex-wrap gap-2 mt-2">
            {PROJECT_PERMISSIONS.map((permission) => {
              const granted = grantedSet.has(`${u.id}:${permission}`);
              const pending = grantMutation.isPending || revokeMutation.isPending;
              return (
                <button
                  key={permission}
                  onClick={() =>
                    granted
                      ? revokeMutation.mutate({ userId: u.id, permission })
                      : grantMutation.mutate({ userId: u.id, permission })
                  }
                  disabled={pending}
                  className={
                    granted
                      ? 'text-xs px-2 py-2 rounded border border-blueprint bg-blueprint/20 text-blueprint disabled:opacity-40'
                      : 'text-xs px-2 py-2 rounded border border-base-600 text-ink-500 hover:text-ink-100 disabled:opacity-40'
                  }
                  title={granted ? `Click to revoke '${permission}'` : `Click to grant '${permission}'`}
                >
                  {PROJECT_PERMISSION_LABELS[permission]}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
