import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { formatHm } from './workforce-format';
import type { WorkforceActivity } from './useWorkforceActivity';

// Your own activities with no confident project yet, each with a project
// picker; a manual pick is recorded at 100% confidence.
export function UnattributedActivityPanel({ activity }: { activity: WorkforceActivity }) {
  const { unattributed, attributingId, setAttributingId, attributeMutation, projectsQuery } = activity;
  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Unattributed activity</h2>
      <p className="text-xs text-ink-500">
        These activities have no confident project attribution yet. Assign one manually. A manual selection is always recorded at 100%
        confidence, since only you can say for certain.
      </p>
      <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-500 border-b border-base-600">
              <th className="px-4 py-2 font-medium">Application</th>
              <th className="px-4 py-2 font-medium">Duration</th>
              <th className="px-4 py-2 font-medium">Project</th>
            </tr>
          </thead>
          <tbody>
            {unattributed.map((activity) => (
              <tr key={activity.id} className="border-b border-base-700/60 last:border-0">
                <td className="px-4 py-2">
                  {activity.applicationName ?? activity.applicationNameRaw}
                  {activity.windowTitle && (
                    <span className="block text-xs text-ink-500 truncate max-w-xs" title={activity.windowTitle}>
                      {activity.windowTitle}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-ink-500 tabular-nums">{formatHm(activity.durationSeconds)}</td>
                <td className="px-4 py-2">
                  <Listbox aria-label="Role"
                    className="field-input !py-2 !text-xs"
                    value=""
                    disabled={attributingId === activity.id && attributeMutation.isPending}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      setAttributingId(activity.id);
                      attributeMutation.mutate({ activityId: activity.id, projectId: e.target.value });
                    }}
                  >
                    <option value="">Assign to project…</option>
                    {(projectsQuery.data?.data ?? []).map((project) => (
                      <option key={project.id} value={project.id}>{project.name}</option>
                    ))}
                  </Listbox>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {attributeMutation.isError && <p className="field-error">{apiErrorMessage(attributeMutation.error)}</p>}
    </section>
  );
}
