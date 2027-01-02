import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getProgressReportByToken, type ProgressReportIssueRow } from '../../lib/api/progress-reports.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { LogoMark, Wordmark } from '../../components/ui/LogoMark';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

function IssueList({ title, items, emptyText }: { title: string; items: ProgressReportIssueRow[]; emptyText: string }) {
  return (
    <div className="mb-6">
      <h3 className="text-sm font-semibold text-ink-100 mb-2">{title} ({items.length})</h3>
      {items.length === 0 ? (
        <p className="text-sm text-ink-500">{emptyText}</p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-sm panel px-4 py-2">
              <div>
                <span className="text-ink-500 text-xs mr-2">{item.issueNumber}</span>
                <span className="text-ink-100">{item.title}</span>
              </div>
              <span className="text-xs text-ink-500">{item.locationName ?? '—'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// No M4OS account, no session (the opaque token in the URL is the
// only credential. Deliberately outside ProtectedRoute/AppShell, same as
// RfiExternalPage) nothing else in the app is reachable from here.
export default function ProgressReportExternalPage() {
  const { token } = useParams<{ token: string }>();

  const reportQuery = useQuery({
    queryKey: ['progress-report-external', token],
    queryFn: () => getProgressReportByToken(token!),
    enabled: Boolean(token),
    retry: false,
  });

  const report = reportQuery.data;

  useDocumentTitle(report ? `Progress Report: ${report.project.name}` : undefined);

  return (
    <main className="min-h-screen flex flex-col items-center px-4 py-10">
      <div className="fixed top-4 right-4 z-10">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-3xl">
        <div className="flex items-center gap-2 mb-8 justify-center">
          <LogoMark className="w-9 h-9" />
          <Wordmark className="text-lg text-ink-100" />
        </div>

        {reportQuery.isLoading && (
          <div className="panel tick-frame p-8 text-center text-sm text-ink-500">Loading…</div>
        )}

        {reportQuery.isError && (
          <><h1 className="sr-only">This link does not work</h1><div className="panel tick-frame p-8 text-center text-sm text-danger">{apiErrorMessage(reportQuery.error)}</div></>
        )}

        {report && (
          <div className="panel tick-frame p-6">
            <div className="mb-6">
              <div className="text-xs text-ink-500 font-medium">
                {report.project.code ? `${report.project.name} · ${report.project.code}` : report.project.name}
                {report.building ? ` · ${report.building.name}` : ''}
                {report.level ? ` · ${report.level.name}` : ''}
              </div>
              <h1 className="text-xl font-semibold text-ink-100 mt-2">Progress report</h1>
              <div className="text-xs text-ink-500 mt-2">
                {new Date(report.dateFrom).toLocaleDateString('en-GB')} to {new Date(report.dateTo).toLocaleDateString('en-GB')}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-6">
              {[
                { label: 'Captures', value: report.captureCount },
                { label: 'New issues', value: report.newIssues.length },
                { label: 'Closed issues', value: report.closedIssues.length },
                { label: 'Overdue', value: report.overdueIssues.length },
                { label: 'Blockers', value: report.blockers.length },
              ].map((t) => (
                <div key={t.label} className="panel p-4 text-center">
                  <div className="text-lg font-semibold text-ink-100 tabular-nums">{t.value}</div>
                  <div className="text-xs text-ink-500 font-medium">{t.label}</div>
                </div>
              ))}
            </div>

            {report.captures.length > 0 && (
              <div className="mb-6">
                <h3 className="text-sm font-semibold text-ink-100 mb-2">Captures</h3>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {report.captures.map((c, i) => (
                    <img key={c.id} src={c.thumbnailUrl} alt={`Site capture ${i + 1} of ${report.captures.length}`} loading="lazy" className="w-full h-20 object-cover rounded border border-base-600" />
                  ))}
                </div>
              </div>
            )}

            {report.elementProgress && report.elementProgress.byLevel.length > 0 && (
              <div className="mb-6">
                <h3 className="text-sm font-semibold text-ink-100 mb-2">
                  Planned vs Actual Progress ({report.elementProgress.overallCompletionPct ?? 0}% complete)
                </h3>
                <div className="space-y-2">
                  {report.elementProgress.byLevel.map((lvl) => (
                    <div key={lvl.levelId} className="flex items-center justify-between text-sm panel px-4 py-2">
                      <span className="text-ink-100">{lvl.levelName} <span className="text-ink-500 text-xs">· {lvl.buildingName}</span></span>
                      <span className="text-xs text-ink-500">{lvl.elementComplete}/{lvl.elementTotal} ({lvl.elementCompletionPct ?? 0}%)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <IssueList title="New issues" items={report.newIssues} emptyText="No new issues in this date range." />
            <IssueList title="Closed issues" items={report.closedIssues} emptyText="No issues closed in this date range." />
            <IssueList title="Overdue issues" items={report.overdueIssues} emptyText="No overdue issues." />
            <IssueList title="Blockers" items={report.blockers} emptyText="No critical/high-priority open issues." />
          </div>
        )}
      </div>
    </main>
  );
}
