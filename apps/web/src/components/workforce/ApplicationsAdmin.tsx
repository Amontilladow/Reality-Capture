import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PRODUCTIVITY_CLASSIFICATIONS, type ProductivityClassification } from '@engineeringos/types';
import { listApplications, updateApplicationClassification } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { workforceKeys } from '../../lib/query-keys';

// Company-admin-only screen for classifying each app the desktop agent has
// reported as Productive / Neutral / Unproductive, the equivalent of DeskTime's own
// "Productivity Calculation" screen. New apps appear here already, as
// 'unclassified', the moment the agent first reports them (see
// ActivitiesService.ingest()'s auto-registration), so an admin doesn't have
// to pre-populate the registry before it starts working.
export function ApplicationsAdmin() {
  const queryClient = useQueryClient();
  const appsQuery = useQuery({ queryKey: workforceKeys.applications(), queryFn: listApplications });

  const classifyMutation = useMutation({
    mutationFn: ({ id, classification }: { id: string; classification: ProductivityClassification }) =>
      updateApplicationClassification(id, classification),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.applications() }),
  });

  const apps = [...(appsQuery.data ?? [])].sort((a, b) => {
    if (a.productivityClassification === 'unclassified' && b.productivityClassification !== 'unclassified') return -1;
    if (b.productivityClassification === 'unclassified' && a.productivityClassification !== 'unclassified') return 1;
    return a.name.localeCompare(b.name);
  });
  const unclassifiedCount = apps.filter((a) => a.productivityClassification === 'unclassified').length;

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Application productivity <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      <p className="text-xs text-ink-500">
        Classify each app or executable the agent has reported as productive, neutral, or unproductive for your team’s work. This
        drives the productivity breakdown above. {unclassifiedCount > 0 && `${unclassifiedCount} app(s) still need review.`}
      </p>
      {appsQuery.isLoading && <p className="text-sm text-ink-500">Loading applications…</p>}
      {classifyMutation.isError && <p className="field-error">{apiErrorMessage(classifyMutation.error)}</p>}
      {apps.length === 0 && !appsQuery.isLoading && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">
          No applications reported yet. They appear here automatically once a device is enrolled and reporting.
        </div>
      )}
      {apps.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Application</th>
                <th className="px-4 py-2 font-medium">Match pattern</th>
                <th className="px-4 py-2 font-medium">Classification</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{app.name}</td>
                  <td className="px-4 py-2 text-ink-500 font-mono text-xs">{app.matchPattern}</td>
                  <td className="px-4 py-2">
                    <Listbox aria-label="Productivity classification"
                      className="field-input !py-2 !text-xs"
                      value={app.productivityClassification}
                      disabled={classifyMutation.isPending}
                      onChange={(e) => classifyMutation.mutate({ id: app.id, classification: e.target.value as ProductivityClassification })}
                    >
                      {PRODUCTIVITY_CLASSIFICATIONS.map((c) => (
                        <option key={c} value={c}>{c}</option>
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
