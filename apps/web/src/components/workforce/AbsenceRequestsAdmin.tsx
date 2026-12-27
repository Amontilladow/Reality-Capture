import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { decideAbsence, listCompanyAbsences } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { workforceKeys } from '../../lib/query-keys';

// Company-admin-only: the actionable queue of pending absence requests,
// approve/deny inline. Deliberately shows pending-only (SchedulingService's
// own default) rather than a full history table.
export function AbsenceRequestsAdmin() {
  const queryClient = useQueryClient();
  const absencesQuery = useQuery({ queryKey: workforceKeys.absences('company'), queryFn: () => listCompanyAbsences() });

  const decideMutation = useMutation({
    mutationFn: ({ absenceId, status }: { absenceId: string; status: 'approved' | 'denied' }) => decideAbsence(absenceId, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.absences('company') }),
  });

  const absences = absencesQuery.data ?? [];

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Absence requests <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      {decideMutation.isError && <p className="field-error">{apiErrorMessage(decideMutation.error)}</p>}
      {absences.length === 0 ? (
        <p className="text-sm text-ink-500">No pending absence requests.</p>
      ) : (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Employee</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Dates</th>
                <th className="px-4 py-2 font-medium">Reason</th>
                <th className="px-4 py-2 font-medium">Decision</th>
              </tr>
            </thead>
            <tbody>
              {absences.map((a) => (
                <tr key={a.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{a.firstName} {a.lastName}</td>
                  <td className="px-4 py-2 text-ink-500">{a.absenceType}</td>
                  <td className="px-4 py-2 tabular-nums">{a.startDate} → {a.endDate}</td>
                  <td className="px-4 py-2 text-ink-500">{a.reason ?? '—'}</td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      <button
                        className="btn-secondary !py-2 !px-2 text-ok"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ absenceId: a.id, status: 'approved' })}
                      >
                        Approve
                      </button>
                      <button
                        className="btn-secondary !py-2 !px-2 text-danger"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ absenceId: a.id, status: 'denied' })}
                      >
                        Deny
                      </button>
                    </div>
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
