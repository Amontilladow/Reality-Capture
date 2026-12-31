import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { CommandCenterSummary } from '../../lib/api/workspace.api';
import { STATUS_LABEL, type OverallStatus } from '../../lib/executive-signals';
import { useInViewOnce } from '../../lib/hooks/use-count-up';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import type { ProjectBriefing } from '../overview/useProjectBriefing';

// The top of the Overview: where the project stands, in one sentence, with
// the four figures behind it. Every figure is counted by the server from
// live records and says how it is counted.

const STATUS_TEXT: Record<OverallStatus, string> = { critical: 'text-danger', at_risk: 'text-high', stable: 'text-ok', no_data: 'text-ink-300' };
const STATUS_DOT: Record<OverallStatus, string> = { critical: 'bg-danger', at_risk: 'bg-high', stable: 'bg-ok', no_data: 'bg-ink-500' };
const RISK_LABEL: Record<string, string> = { LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', CRITICAL: 'Critical' };
const RISK_TEXT: Record<string, string> = { LOW: 'text-ok', MODERATE: 'text-warn', HIGH: 'text-high', CRITICAL: 'text-danger' };

export function ProjectSummary({ projectId, brief, data, isLoading, isError, onShowOverdue }: {
  projectId: string;
  brief: ProjectBriefing;
  data?: CommandCenterSummary;
  isLoading: boolean;
  isError: boolean;
  onShowOverdue: () => void;
}) {
  const k = data?.kpis;
  const base = `/projects/${projectId}`;
  const risk = brief.risk;
  const overdue = k?.overdueItems ?? 0;
  const compliance = k?.documentCompliance ?? null;
  return (
    <section className="panel overflow-hidden" aria-label="Project summary">
      <div className="px-6 py-4 sm:py-6">
        {brief.isLoading ? (
          <span className="block shimmer h-12 w-full max-w-md rounded" />
        ) : (
          <>
            <p className={`flex items-center gap-2 text-sm font-semibold ${STATUS_TEXT[brief.status]}`}>
              <span aria-hidden="true" className={`w-2 h-2 rounded-full ${STATUS_DOT[brief.status]}`} />
              {STATUS_LABEL[brief.status]}
            </p>
            <p className="mt-2 font-display text-lg md:text-xl font-bold tracking-tight text-ink-100">{brief.conclusion}</p>
          </>
        )}
      </div>
      {isError ? (
        <p className="px-6 pb-6 text-sm text-danger">Couldn't load the project figures. Reload the page to try again.</p>
      ) : (
        // One hairline between cells: the grid's own background shows through a 1px gap.
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px border-t border-ink-100/10 bg-ink-100/10">
          <Figure label="Overdue" value={k?.overdueItems} loading={isLoading} tone={overdue > 0 ? 'text-danger' : undefined}
            wideNote={overdue > 0 ? 'Past their due date' : 'Nothing past its due date'} onClick={overdue > 0 ? onShowOverdue : undefined} />
          <Figure label="Open items" value={k?.pendingActions} loading={isLoading} wideNote="Not closed yet" />
          {compliance === null ? (
            <Figure label="Drawings" value={k?.totalDrawings} loading={isLoading} to={`${base}/site-drawings`}
              note={k ? `${k.drawingsUnderReview} under review` : undefined} />
          ) : (
            <Figure label="Drawings approved" value={compliance} suffix="%" loading={isLoading} to={`${base}/site-drawings`}
              note={`${k!.complianceBasis.approved} of ${k!.complianceBasis.known}, ${k!.drawingsUnderReview} under review`} />
          )}
          <Figure label="Risk index" value={risk ? Math.round(risk.overallScore) : undefined} loading={brief.isLoading} to={`${base}/risk`}
            tone={risk ? RISK_TEXT[risk.overallLevel] : undefined}
            note={risk ? `${RISK_LABEL[risk.overallLevel] ?? risk.overallLevel}, ${risk.totalOpenRisks} open` : 'No risk data yet'} />
        </div>
      )}
    </section>
  );
}

function Figure({ label, value, suffix, note, wideNote, loading, tone = 'text-ink-100', to, onClick }: {
  label: string; value?: number; suffix?: string; note?: string;
  /** A note that only restates the label: left out on a phone, where it pushes the list below the screen. */
  wideNote?: string;
  loading: boolean; tone?: string; to?: string; onClick?: () => void;
}) {
  const [ref, seen] = useInViewOnce<HTMLSpanElement>();
  const body: ReactNode = (
    <>
      <span className="block text-sm text-ink-300">{label}</span>
      <span ref={ref} className={`block font-display text-2xl font-bold tabular-nums tracking-tight ${tone}`}>
        {loading ? <span className="block shimmer h-8 w-12 rounded" />
          : value === undefined ? '–' : <AnimatedNumber value={seen ? value : 0} suffix={suffix} />}
      </span>
      {note && !loading && <span className="block text-xs text-ink-500">{note}</span>}
      {wideNote && !loading && <span className="hidden sm:block text-xs text-ink-500">{wideNote}</span>}
    </>
  );
  const cls = 'flex flex-col justify-start w-full min-w-0 bg-base-800 px-6 py-2 sm:py-4 text-left';
  const live = `${cls} transition-colors hover:bg-base-700 focus-visible:relative focus-visible:z-10`;
  if (to) return <Link to={to} className={live}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={live}>{body}</button>;
  return <div className={cls}>{body}</div>;
}
