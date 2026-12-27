import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listReportingLines, setReportingLine } from '../../lib/api/workforce.api';
import { listUsers } from '../../lib/api/users.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { roleLabel } from './workforce-format';
import { userKeys, workforceKeys } from '../../lib/query-keys';

// Minimal company-admin-only screen for setting who reports to whom;
// not an org-chart builder, just a table with one "manager" dropdown per
// row (per the brief's own scope: "this is not an HRIS"). Gated
// client-side on the current user's companyRole for display only; the
// actual enforcement is server-side (@Roles('company_admin') on
// ReportingLinesController).
export function ReportingLinesAdmin() {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({ queryKey: userKeys.all(), queryFn: listUsers });
  const linesQuery = useQuery({ queryKey: workforceKeys.reportingLines(), queryFn: listReportingLines });

  const setManagerMutation = useMutation({
    mutationFn: ({ userId, managerId }: { userId: string; managerId: string }) => setReportingLine(userId, managerId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.reportingLines() }),
  });

  const managerByUserId = new Map((linesQuery.data ?? []).map((line) => [line.userId, line.managerId]));
  const users = usersQuery.data?.data ?? [];

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Reporting lines <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      <p className="text-xs text-ink-500">
        Sets who a manager sees in their Workforce team view: direct reports and, transitively, the people who report to them.
      </p>
      {(usersQuery.isLoading || linesQuery.isLoading) && <p className="text-sm text-ink-500">Loading company users…</p>}
      {setManagerMutation.isError && <p className="field-error">{apiErrorMessage(setManagerMutation.error)}</p>}
      {users.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">User</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Manager</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{user.firstName} {user.lastName}</td>
                  <td className="px-4 py-2 text-ink-500">{roleLabel(user.companyRole)}</td>
                  <td className="px-4 py-2">
                    <Listbox aria-label="Manager"
                      className="field-input !py-2 !text-xs"
                      value={managerByUserId.get(user.id) ?? ''}
                      disabled={setManagerMutation.isPending}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setManagerMutation.mutate({ userId: user.id, managerId: e.target.value });
                      }}
                    >
                      <option value="">No manager set</option>
                      {users.filter((candidate) => candidate.id !== user.id).map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>{candidate.firstName} {candidate.lastName}</option>
                      ))}
                    </Listbox>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
