import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DashCard } from '../dash/Dash';
import { TrendAreaChart } from '../charts/TrendAreaChart';
import { TrendBadge } from '../ui/TrendBadge';
import { getRiskTrend } from '../../lib/api/risk.api';
import { riskKeys } from '../../lib/query-keys';

// The project risk index over the last 7, 30 or 90 days, from the stored
// daily risk snapshots (GET /risk/trend). Lower is better, so a falling
// line is shown as good news.

const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];

export function RiskTrendCard({ projectId, className = '' }: { projectId: string; className?: string }) {
  const [days, setDays] = useState<Range>(30);
  const trendQuery = useQuery({
    queryKey: riskKeys.trend(projectId, days),
    queryFn: () => getRiskTrend(projectId, days),
    placeholderData: (prev) => prev,
  });
  const points = (trendQuery.data ?? []).map((p) => ({ date: p.date, value: Number(p.averageScore) || 0 }));
  const first = points[0]?.value;
  const last = points[points.length - 1]?.value;
  const changePct = points.length >= 2 && first > 0 ? ((last - first) / first) * 100 : null;

  return (
    <DashCard
      title="Risk trend"
      // min-w-0: a grid item otherwise grows to the chart's first measured
      // width and pushes the whole Risk page wider than a phone screen.
      className={`min-w-0 ${className}`}
      aside={
        <div className="flex gap-2" role="group" aria-label="Period">
          {RANGES.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              aria-pressed={days === d}
              className={`btn-secondary !px-2 !py-2 ${days === d ? '!bg-blueprint-muted !text-blueprint !border-blueprint/40' : ''}`}
            >
              {d}d
            </button>
          ))}
        </div>
      }
    >
      {trendQuery.isError ? (
        <p className="text-sm text-danger">Couldn't load the risk trend. The rest of the page still works.</p>
      ) : trendQuery.isLoading ? (
        <div className="h-40 rounded-lg bg-ink-100/5 animate-pulse motion-reduce:animate-none" />
      ) : (
        <>
          {points.length >= 2 && (
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-2xl font-display font-bold tabular-nums text-ink-100">{Math.round(last * 10) / 10}</span>
              <span className="text-xs text-ink-500">today</span>
              <TrendBadge pct={changePct} goodWhen="down" period={`over ${days} days`} />
            </div>
          )}
          <TrendAreaChart key={days} title={`Risk index, last ${days} days`} unit="risk index" points={points} />
        </>
      )}
    </DashCard>
  );
}
