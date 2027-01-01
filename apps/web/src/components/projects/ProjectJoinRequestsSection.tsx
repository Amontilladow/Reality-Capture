import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PROJECT_ROLES, type ProjectRole } from '@engineeringos/types';
import { decideProjectJoinRequest, getProjectJoinRequests } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { COMPANY_ROLE_LABELS, PROJECT_ROLE_LABELS } from '../../lib/constants/issue-constants';
import { projectKeys } from '../../lib/query-keys';
import { Listbox } from '../ui/Listbox';

// People who opened this project's link and asked to join. The approver confirms the person and sets their project
// role (the person never chooses it), or rejects the request.
export function ProjectJoinRequestsSection({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const [roles, setRoles] = useState<Record<string, ProjectRole>>({});
  const queryKey = ['project-join-requests', projectId];
  const requests = useQuery({ queryKey, queryFn: () => getProjectJoinRequests(projectId) });
  const decide = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => decideProjectJoinRequest(projectId, v.id, { approve: v.approve, ...(v.approve ? { role: roles[v.id] ?? 'viewer' } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: projectKeys.members(projectId) });
    },
  });

  const list = requests.data ?? [];
  if (list.length === 0) return null;
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-ink-100">Requests to join this project ({list.length})</h3>
      {decide.isError && <p className="field-error">{apiErrorMessage(decide.error)}</p>}
      <ul className="space-y-4">
        {list.map((r) => (
          <li key={r.id} className="rounded-lg border border-base-600 p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm text-ink-100">{[r.firstName, r.lastName].filter(Boolean).join(' ') || r.email}</p>
              <p className="text-xs text-ink-500 break-all">{r.email} · {(COMPANY_ROLE_LABELS as Record<string, string>)[r.companyRole] ?? r.companyRole}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Listbox
                aria-label={`Project role for ${r.email}`}
                className="field-input !py-2 text-sm"
                value={roles[r.id] ?? 'viewer'}
                onChange={(e) => setRoles((prev) => ({ ...prev, [r.id]: e.target.value as ProjectRole }))}
              >
                {PROJECT_ROLES.filter((p) => p !== 'subcontractor').map((p) => <option key={p} value={p}>{PROJECT_ROLE_LABELS[p] ?? p}</option>)}
              </Listbox>
              <button type="button" className="btn-primary !px-4 !py-2" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true })}>Approve</button>
              <button type="button" className="btn-secondary !px-4 !py-2" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: false })}>Reject</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
