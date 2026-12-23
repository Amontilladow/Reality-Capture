import type { getIssueSummary } from '../../lib/api/issues.api';
import type { View } from './useIssueFilters';

// The row of quick views (Open, My issues, Overdue...) with their counts.
export function IssueViewChips({ s, activeView, selectView }: {
  s: Awaited<ReturnType<typeof getIssueSummary>> | undefined;
  activeView: View | null;
  selectView: (view: View) => void;
}) {
  const views: { key: View; label: string; count?: number }[] = [
    { key: 'open', label: 'Open', count: s?.active },
    { key: 'mine', label: 'My issues' },
    { key: 'overdue', label: 'Overdue', count: s?.overdue },
    { key: 'critical', label: 'Critical', count: s?.critical },
    { key: 'resolved', label: 'Resolved', count: s?.resolved },
    { key: 'closed', label: 'Closed', count: s?.closed },
    { key: 'all', label: 'All', count: s?.total },
  ];

  return (
    <div role="group" aria-label="Issue views" className="chip-row items-center">
      {views.map((v) => (
        <button
          key={v.key}
          type="button"
          aria-pressed={activeView === v.key}
          onClick={() => selectView(v.key)}
          className={`h-10 px-4 rounded-xl text-sm inline-flex items-center gap-2 transition-colors ${
            activeView === v.key ? 'bg-ink-100 text-base-950 font-semibold' : 'text-ink-300 hover:bg-ink-100/5 hover:text-ink-100'
          }`}
        >
          {v.label}
          {v.count !== undefined && (
            <span className={`text-xs tabular-nums ${activeView === v.key ? 'text-base-950/60' : 'text-ink-500'}`}>{v.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}
