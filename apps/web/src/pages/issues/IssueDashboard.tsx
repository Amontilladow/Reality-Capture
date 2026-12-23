import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { warnUser, type IssueDashboard as IssueDashboardData } from '../../lib/api/issues.api';
import { STATUS_LABELS, PRIORITY_LABELS } from '../../lib/constants/issue-constants';
import { StatTile } from '../../components/ui/StatTile';
import { issueKeys } from '../../lib/issue-queries';

// ── Manager-only dashboard ────────────────────────────────────────────────
export function IssueDashboard({
  projectId,
  summary,
  dashboard,
  isLoading,
}: {
  projectId: string;
  summary?: { total: number; open: number; inProgress: number; resolved: number; closed: number; critical: number; overdue: number };
  dashboard: IssueDashboardData | undefined;
  isLoading: boolean;
}) {
  const queryClient = useQueryClient();
  const kpis = dashboard?.people ?? [];
  // Verified (resolved) and signed-off (closed) issues are both finished work
  // (user test 19 Dec 2026: "Completion 0%" with 2 of 2 issues resolved).
  // Number(): counts used to arrive as strings, so "2" + "0" read as 20 and
  // showed "Completion 1000%" (user test 19 Dec 2026). Capped at 100.
  const num = (v: unknown) => Number(v ?? 0) || 0;
  const completion = summary && num(summary.total) > 0
    ? Math.min(100, Math.round(((num(summary.resolved) + num(summary.closed)) / num(summary.total)) * 100))
    : 0;

  const [warnedUserId, setWarnedUserId] = useState<string | null>(null);
  const warnMutation = useMutation({
    mutationFn: (userId: string) => warnUser(projectId, userId),
    onSuccess: (_result, userId) => {
      setWarnedUserId(userId);
      queryClient.invalidateQueries({ queryKey: issueKeys.dashboard(projectId) });
    },
  });

  const statusCounts = dashboard?.byStatus ?? {};
  const priorityCounts = dashboard?.byPriority ?? {};

  const renderWarn = (k: { userId: string; overdue: number }) =>
    warnedUserId === k.userId && warnMutation.isSuccess ? (
      <span className="text-xs text-ink-500">
        {warnMutation.data?.warned ? `Warned (${warnMutation.data.warned})` : 'No overdue issues'}
      </span>
    ) : (
      <button
        onClick={() => warnMutation.mutate(k.userId)}
        className="btn-secondary !py-2 !px-2 "
        disabled={k.overdue === 0 || (warnMutation.isPending && warnedUserId === k.userId)}
        title={k.overdue === 0 ? 'No overdue issues to warn about' : undefined}
      >
        {warnMutation.isPending && warnedUserId === k.userId ? 'Warning…' : 'Warn'}
      </button>
    );

  const maxStatusCount = Math.max(1, ...Object.values(statusCounts));
  const maxPriorityCount = Math.max(1, ...Object.values(priorityCounts));

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Stat tiles */}
      {summary && (
        // Six counts in an even grid (3 across on a phone, 6 on a wide screen)
        // and Completion as one full-width bar, so no tile sits alone and no
        // label wraps (user test 19 Dec 2026).
        <div className="space-y-2">
          <div className="stat-grid">
            <StatTile size="compact" label="Critical" value={summary.critical} tone="danger" />
            <StatTile size="compact" label="Open" value={summary.open} />
            <StatTile size="compact" label="In progress" value={summary.inProgress} />
            <StatTile size="compact" label="Overdue" value={summary.overdue} tone="danger" />
            <StatTile size="compact" label="Resolved" value={summary.resolved} />
            <StatTile size="compact" label="Closed" value={summary.closed} />
          </div>
          <div className="panel px-4 py-2 flex items-center gap-4" data-testid="completion">
            <span className="text-xs font-medium text-ink-500 whitespace-nowrap">Completion</span>
            <div className="flex-1 h-2 rounded-full bg-base-700 overflow-hidden" role="progressbar" aria-label="Completion" aria-valuenow={completion} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-ok rounded-full grow-x" style={{ width: `${completion}%` }} />
            </div>
            <span className="text-sm font-semibold tabular-nums text-ink-100">{completion}%</span>
          </div>
        </div>
      )}

      {isLoading && <p className="text-sm text-ink-500">Loading dashboard data…</p>}

      {/* Per-user KPI table */}
      <div>
        <div className="field-label">Per-user workload</div>
        <div className="panel overflow-x-auto hidden sm:block" tabIndex={0}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-ink-500 border-b border-base-600">
                <th className="p-2">User</th>
                <th className="p-2 text-right">Raised</th>
                <th className="p-2 text-right">Open</th>
                <th className="p-2 text-right">In progress</th>
                <th className="p-2 text-right">Resolved</th>
                <th className="p-2 text-right">Closed</th>
                <th className="p-2 text-right">Overdue</th>
                <th className="p-2 text-right">Avg close time</th>
                <th className="p-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {kpis.map((k) => (
                <tr key={k.userId} className="border-b border-base-700 last:border-0">
                  <td className="p-2 text-ink-100 font-medium">{k.name}</td>
                  <td className="p-2 text-right tabular-nums">{k.raised}</td>
                  <td className="p-2 text-right tabular-nums">{k.open}</td>
                  <td className="p-2 text-right tabular-nums">{k.inProgress}</td>
                  <td className="p-2 text-right tabular-nums">{k.resolved}</td>
                  <td className="p-2 text-right tabular-nums">{k.closed}</td>
                  <td className={`p-2 text-right tabular-nums ${k.overdue > 0 ? 'text-danger' : ''}`}>{k.overdue}</td>
                  <td className="p-2 text-right tabular-nums">{k.avgCloseDays != null ? `${k.avgCloseDays.toFixed(1)}d` : '—'}</td>
                  <td className="p-2 text-right">
                    {renderWarn(k)}
                  </td>
                </tr>
              ))}
              {kpis.length === 0 && !isLoading && (
                <tr><td colSpan={9} className="p-4 text-center text-ink-500">No data yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {/* Phones: one card per person; a nine-column table cannot be read at this width. */}
        <div className="sm:hidden space-y-2">
          {kpis.map((k) => (
            <div key={k.userId} className="panel p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink-100 min-w-0 break-words">{k.name}</span>
                <div className="shrink-0">{renderWarn(k)}</div>
              </div>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                {[
                  ['Raised', k.raised], ['Open', k.open], ['In progress', k.inProgress],
                  ['Resolved', k.resolved], ['Closed', k.closed], ['Overdue', k.overdue],
                ].map(([label, value]) => (
                  <div key={label as string} className="min-w-0">
                    <dt className="text-ink-500">{label}</dt>
                    <dd className={`tabular-nums text-sm ${label === 'Overdue' && (value as number) > 0 ? 'text-danger' : 'text-ink-100'}`}>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 text-xs text-ink-500">
                Avg close time <span className="tabular-nums text-ink-100">{k.avgCloseDays != null ? `${k.avgCloseDays.toFixed(1)}d` : '—'}</span>
              </div>
            </div>
          ))}
          {kpis.length === 0 && !isLoading && <div className="panel p-4 text-center text-xs text-ink-500">No data yet.</div>}
        </div>
      </div>

      {/* Status / priority breakdown: plain CSS bars (no charting library
          in this repo's dependency tree; see ReportsPage.tsx / package.json,
          confirmed before implementing; a new charting dependency was
          intentionally not added). */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <div>
          <div className="field-label">By status</div>
          <div className="panel p-4 space-y-2">
            {Object.entries(statusCounts).map(([st, count]) => (
              <BarRow key={st} label={STATUS_LABELS[st as keyof typeof STATUS_LABELS] ?? st} value={count} max={maxStatusCount} />
            ))}
            {Object.keys(statusCounts).length === 0 && <p className="text-xs text-ink-500">No data yet.</p>}
          </div>
        </div>
        <div>
          <div className="field-label">By priority</div>
          <div className="panel p-4 space-y-2">
            {Object.entries(priorityCounts).map(([pr, count]) => (
              <BarRow key={pr} label={PRIORITY_LABELS[pr as keyof typeof PRIORITY_LABELS] ?? pr} value={count} max={maxPriorityCount} />
            ))}
            {Object.keys(priorityCounts).length === 0 && <p className="text-xs text-ink-500">No data yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function BarRow({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = Math.round((value / max) * 100);
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-24 sm:w-32 shrink-0 text-ink-300 truncate">{label}</span>
      <div className="flex-1 h-2 rounded-full bg-base-700 overflow-hidden">
        <div className="h-full bg-signal rounded-full grow-x" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-6 text-right tabular-nums text-ink-500">{value}</span>
    </div>
  );
}
