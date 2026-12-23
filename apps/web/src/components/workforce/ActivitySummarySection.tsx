import { StatTile } from '../ui/StatTile';
import { formatHm, pct } from './workforce-format';
import { ChartCard, CountBarChart, ProductivityBar, StatusPieChart } from './WorkforceCharts';
import type { WorkforceActivity } from './useWorkforceActivity';

// "Last 7 days" on the Activity tab: tracked time, the explainable score and
// its factors, the productive/neutral/unproductive split, the two charts and
// the per-project table for whoever the page is showing.
export function ActivitySummarySection({ summary, score, scoreValue, isCompanyAdmin }: {
  summary: NonNullable<WorkforceActivity['summary']>;
  score: WorkforceActivity['score'];
  scoreValue: WorkforceActivity['scoreValue'];
  isCompanyAdmin: boolean;
}) {
  const factors = score?.factors;
  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Last 7 days</h2>

      {summary.totalSeconds === 0 ? (
        <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
          No activity recorded yet. Activity appears here once a device is enrolled and reporting.
        </div>
      ) : (
        <>
          <div className="stat-grid">
            <StatTile label="Tracked time" value={formatHm(summary.totalSeconds)} />
            <StatTile label="Productivity score" value={scoreValue !== undefined ? scoreValue.toFixed(2) : '—'} tone="blueprint" />
            {factors && <StatTile label="Utilization" value={pct(factors.utilization)} />}
            {factors && <StatTile label="Engineering share" value={pct(factors.engineeringShare)} />}
          </div>

          {factors && (
            <p className="text-xs text-ink-500">
              Score factors (model {score?.modelVersion}): utilization {pct(factors.utilization)}, engineering share{' '}
              {pct(factors.engineeringShare)}, from {formatHm(factors.totalActiveSeconds)} of active time. This is one explainable
              v1 formula, not a ranking. See the factors, not just the number.
            </p>
          )}

          {factors?.productivityRatio !== undefined && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-ink-500">
                <span>Productive time (by app classification)</span>
                <span className="text-ink-300 tabular-nums">{pct(factors.productivityRatio)} productive</span>
              </div>
              <ProductivityBar factors={factors} />
              <div className="stat-grid">
                <StatTile label="Productive" value={formatHm(factors.productiveSeconds)} tone="ok" />
                <StatTile label="Neutral" value={formatHm(factors.neutralSeconds)} />
                <StatTile label="Unproductive" value={formatHm(factors.unproductiveSeconds)} tone="danger" />
                <StatTile label="Unclassified" value={formatHm(factors.unclassifiedSeconds)} tone="warn" />
              </div>
              {(factors.unclassifiedSeconds ?? 0) > 0 && isCompanyAdmin && (
                <p className="text-xs text-ink-500">
                  Some time is in apps nobody has classified yet. See “Application productivity” under Apps &amp; reports.
                </p>
              )}
              {(factors.privateSeconds ?? 0) > 0 && (
                <p className="text-xs text-ink-500">
                  Private time: <span className="text-ink-300 tabular-nums">{formatHm(factors.privateSeconds)}</span>, counted as
                  tracked time, but app/window details were never captured while Private Time was on.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ChartCard title="By application">
              <CountBarChart data={summary.byApplication.slice(0, 8).map((d) => ({ key: d.label, name: d.label, value: Math.round(d.seconds / 60) }))} />
            </ChartCard>
            <ChartCard title="By activity type">
              <StatusPieChart data={summary.byActivityType.map((d) => ({ key: d.label, name: d.label, value: Math.round(d.seconds / 60) }))} />
            </ChartCard>
          </div>
        </>
      )}

      {summary.byProject.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Project</th>
                <th className="px-4 py-2 font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {summary.byProject.map((p) => (
                <tr key={p.label} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{p.label}</td>
                  <td className="px-4 py-2 text-ink-300 tabular-nums">{formatHm(p.seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
