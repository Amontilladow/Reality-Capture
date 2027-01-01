import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aDownload from 'react-useanimations/lib/download';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Modal } from '../../components/ui/Modal';
import { StatTile } from '../../components/ui/StatTile';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { getProject, getHierarchy } from '../../lib/api/projects.api';
import { PageTabs, reportTabs } from '../../components/layout/PageTabs';
import {
  getProgressReport, downloadProgressReportPdf, createProgressReportShare,
  listProgressReportShares, revokeProgressReportShare,
  type ProgressReportFilters, type ProgressReportIssueRow, type ProgressReport,
} from '../../lib/api/progress-reports.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../../components/ui/Listbox';
import { projectKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

// One-line Minto-style lead for the period, so the reader gets the
// implication before the stat tiles and tables below (Phase 4). Built
// purely from fields this report already returns; no new calculation.
function progressConclusion(report: ProgressReport): string {
  const { newIssues, closedIssues, overdueIssues, blockers, captureCount } = report;
  if (blockers.length > 0 || overdueIssues.length > 0) {
    const parts: string[] = [];
    if (blockers.length > 0) parts.push(`${blockers.length} blocker${blockers.length === 1 ? '' : 's'}`);
    if (overdueIssues.length > 0) parts.push(`${overdueIssues.length} overdue issue${overdueIssues.length === 1 ? '' : 's'}`);
    return `${parts.join(' and ')} ${blockers.length + overdueIssues.length === 1 ? 'needs' : 'need'} attention this period.`;
  }
  if (newIssues.length === 0 && closedIssues.length === 0 && captureCount === 0) {
    return 'No activity recorded in this reporting period.';
  }
  const net = closedIssues.length - newIssues.length;
  const netText = net > 0
    ? `closed ${net} more issue${net === 1 ? '' : 's'} than were opened`
    : net < 0
      ? `opened ${-net} more issue${-net === 1 ? '' : 's'} than were closed`
      : 'opened and closed issues at an even rate';
  return `No blockers or overdue issues this period. The team ${netText} (${closedIssues.length} closed, ${newIssues.length} new).`;
}

function ElementProgressSection({ elementProgress }: { elementProgress: ProgressReport['elementProgress'] }) {
  if (!elementProgress || elementProgress.byLevel.length === 0) return null;
  return (
    <div className="space-y-2">
      <SectionHeader title={`Planned vs Actual Progress (${elementProgress.overallCompletionPct ?? 0}% complete)`} />
      <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-500 border-b border-base-600">
              <th className="px-4 py-2 font-medium">Level</th>
              <th className="px-4 py-2 font-medium">Building</th>
              <th className="px-4 py-2 font-medium">Elements</th>
              <th className="px-4 py-2 font-medium">Complete</th>
              <th className="px-4 py-2 font-medium">Zone status</th>
            </tr>
          </thead>
          <tbody>
            {elementProgress.byLevel.map((lvl) => (
              <tr key={lvl.levelId} className="border-b border-base-700/60 last:border-0">
                <td className="px-4 py-2">{lvl.levelName}</td>
                <td className="px-4 py-2 text-ink-500">{lvl.buildingName}</td>
                <td className="px-4 py-2 text-ink-300">{lvl.elementComplete}/{lvl.elementTotal}</td>
                <td className="px-4 py-2 text-ink-300">{lvl.elementCompletionPct ?? 0}%</td>
                <td className="px-4 py-2 text-ink-500">{lvl.zoneStatus ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function IssueSection({ title, items, emptyText }: { title: string; items: ProgressReportIssueRow[]; emptyText: string }) {
  return (
    <div className="space-y-2">
      <SectionHeader title={`${title} (${items.length})`} />
      {items.length === 0 ? (
        <p className="text-sm text-ink-500">{emptyText}</p>
      ) : (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Number</th>
                <th className="px-4 py-2 font-medium">Title</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Priority</th>
                <th className="px-4 py-2 font-medium">Location</th>
                <th className="px-4 py-2 font-medium">Assigned to</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2 text-ink-500">{item.issueNumber}</td>
                  <td className="px-4 py-2">{item.title}</td>
                  <td className="px-4 py-2 text-ink-300">{item.status}</td>
                  <td className="px-4 py-2 text-ink-300">{item.priority}</td>
                  <td className="px-4 py-2 text-ink-500">{item.locationName ?? '—'}</td>
                  <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function ProgressReportPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();

  const [dateFrom, setDateFrom] = useState(isoDateDaysAgo(7));
  const [dateTo, setDateTo] = useState(isoDateDaysAgo(0));
  const [buildingId, setBuildingId] = useState('');
  const [levelId, setLevelId] = useState('');
  const [shareOpen, setShareOpen] = useState(false);

  const projectQuery = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: Boolean(projectId) });
  const hierarchyQuery = useQuery({ queryKey: projectKeys.hierarchy(projectId), queryFn: () => getHierarchy(projectId!), enabled: Boolean(projectId) });

  const filters: ProgressReportFilters = {
    dateFrom: new Date(`${dateFrom}T00:00:00`).toISOString(),
    dateTo: new Date(`${dateTo}T23:59:59`).toISOString(),
    buildingId: buildingId || undefined,
    levelId: levelId || undefined,
  };

  const reportQuery = useQuery({
    queryKey: ['progress-report', projectId, filters.dateFrom, filters.dateTo, filters.buildingId, filters.levelId],
    queryFn: () => getProgressReport(projectId!, filters),
    enabled: Boolean(projectId),
  });

  const [pdfError, setPdfError] = useState('');
  const [pdfDownloading, setPdfDownloading] = useState(false);
  async function handleDownloadPdf() {
    if (!projectId) return;
    setPdfError('');
    setPdfDownloading(true);
    try {
      const date = new Date().toISOString().slice(0, 10);
      await downloadProgressReportPdf(projectId, filters, `${projectQuery.data?.code ?? projectId}-progress-report-${date}.pdf`);
    } catch (err) {
      setPdfError(apiErrorMessage(err));
    } finally {
      setPdfDownloading(false);
    }
  }

  const selectedBuilding = hierarchyQuery.data?.find((b) => b.id === buildingId);
  const levelOptions = selectedBuilding?.levels ?? [];
  const report = reportQuery.data;

  const can = useProjectAccess(projectId);
  if (!projectId) return null;

  // Same rationale as ReportsPage.tsx's own Refresh button: this report is
  // already computed live on every fetch, so there's nothing to
  // recalculate server-side -- just a re-fetch for when this page was
  // already open before a record changed elsewhere.
  const isRefreshing = reportQuery.isFetching || hierarchyQuery.isFetching;
  function handleRefresh() {
    reportQuery.refetch();
    hierarchyQuery.refetch();
  }

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reports" tabs={reportTabs(projectId ?? '')} />}
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="Progress report"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={handleRefresh} disabled={isRefreshing} className="btn-secondary">
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={!report || pdfDownloading} className="btn-secondary">
              {pdfDownloading ? 'Preparing…' : 'Download PDF'}
            </AnimatedButton>
            {can.reportsShare && <button onClick={() => setShareOpen(true)} className="btn-primary">Share</button>}
          </div>
        }
      />

      <div className="p-4 sm:p-6 space-y-6">
        {pdfError && <p className="field-error">{pdfError}</p>}

        <div className="panel p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 items-end">
          <div>
            <label className="field-label" htmlFor="pr-from">From</label>
            <input id="pr-from" type="date" className="field-input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} max={dateTo} />
          </div>
          <div>
            <label className="field-label" htmlFor="pr-to">To</label>
            <input id="pr-to" type="date" className="field-input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} min={dateFrom} max={isoDateDaysAgo(0)} />
          </div>
          <div>
            <label className="field-label" htmlFor="pr-building">Building</label>
            <Listbox
              id="pr-building" className="field-input" value={buildingId}
              onChange={(e) => { setBuildingId(e.target.value); setLevelId(''); }}
            >
              <option value="">All buildings</option>
              {(hierarchyQuery.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="pr-level">Level</label>
            <Listbox id="pr-level" className="field-input" value={levelId} disabled={!buildingId} onChange={(e) => setLevelId(e.target.value)}>
              <option value="">{buildingId ? 'All levels' : 'Any level'}</option>
              {levelOptions.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Listbox>
          </div>
        </div>

        {reportQuery.isLoading && <p className="text-sm text-ink-500">Generating report…</p>}
        {reportQuery.isError && <p className="field-error">{apiErrorMessage(reportQuery.error)}</p>}

        {report && (
          <>
            {/* The live band (24 Dec 2026, Reports as the management daily
                view): the conclusion and the period's figures over the
                moving gold and red light, as on Projects and Analytics. */}
            <section className="live-hero force-dark rounded-card border border-gold/20 bg-base-900 text-ink-100 p-6 sm:p-8 space-y-6" aria-label="Progress summary">
              <div className="live-grid" aria-hidden="true" />
              <div className="flex items-center justify-between gap-4">
                <span className="text-eyebrow font-semibold uppercase tracking-[0.14em] text-gold">Progress report</span>
                <span className="inline-flex items-center gap-2 rounded-full border border-signal/50 bg-signal/15 px-2 py-0 text-caption font-semibold tracking-[0.14em] text-ink-100">
                  <span className="live-dot" aria-hidden="true" /> LIVE
                </span>
              </div>
              <p className="text-xl sm:text-2xl font-display font-bold leading-snug text-ink-100 page-enter">{progressConclusion(report)}</p>
            <div className="stat-grid">
              <StatTile label="Captures" value={report.captureCount} />
              <StatTile label="New issues" value={report.newIssues.length} />
              <StatTile label="Closed issues" value={report.closedIssues.length} />
              <StatTile label="Overdue issues" value={report.overdueIssues.length} tone="danger" />
              <StatTile label="Blockers" value={report.blockers.length} tone="danger" />
            </div>
            </section>

            <div className="space-y-2">
              <SectionHeader title={`Captures ${report.captureCount > report.captures.length ? `(showing ${report.captures.length} of ${report.captureCount})` : `(${report.captures.length})`}`} />
              {report.captures.length === 0 ? (
                <p className="panel border-dashed px-4 py-4 text-sm text-ink-500">No captures in this date range.</p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-4">
                  {report.captures.map((c) => (
                    <div key={c.id} className="space-y-2">
                      {c.thumbnailUrl
                        ? <img src={c.thumbnailUrl} alt="" loading="lazy" className="w-full h-24 object-cover rounded border border-base-600" />
                        : <div className="w-full h-24 rounded bg-base-800 border border-base-600" />}
                      <div className="text-xs text-ink-500 truncate">{c.locationName ?? c.title ?? 'Capture'}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <ElementProgressSection elementProgress={report.elementProgress} />

            <IssueSection title="New issues" items={report.newIssues} emptyText="No new issues in this date range." />
            <IssueSection title="Closed issues" items={report.closedIssues} emptyText="No issues closed in this date range." />
            <IssueSection title="Overdue issues" items={report.overdueIssues} emptyText="No overdue issues." />
            <IssueSection title="Blockers" items={report.blockers} emptyText="No critical/high-priority open issues." />
          </>
        )}
      </div>

      {shareOpen && (
        <ShareModal projectId={projectId} filters={filters} onClose={() => setShareOpen(false)} queryClient={queryClient} />
      )}
    </>
  );
}

// Mirrors the RFI external-access UI pattern (RfiDetailPage.tsx): a form to
// generate a link, a readonly URL + Copy button on success, a WhatsApp
// `wa.me` deep link (no WhatsApp Business API; out of scope per the
// brief), and a list of previously issued links with revoke.
function ShareModal({
  projectId, filters, onClose, queryClient,
}: {
  projectId: string;
  filters: ProgressReportFilters;
  onClose: () => void;
  queryClient: ReturnType<typeof useQueryClient>;
}) {
  const [expiresInDays, setExpiresInDays] = useState(14);
  const [copied, setCopied] = useState(false);

  const sharesQuery = useQuery({ queryKey: ['progress-report-shares', projectId], queryFn: () => listProgressReportShares(projectId) });

  const createMutation = useMutation({
    mutationFn: () => createProgressReportShare(projectId, filters, expiresInDays),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['progress-report-shares', projectId] }),
  });

  const revokeMutation = useMutation({
    mutationFn: (shareId: string) => revokeProgressReportShare(projectId, shareId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['progress-report-shares', projectId] }),
  });

  async function handleCopy(url: string) {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const now = Date.now();

  return (
    <Modal open onClose={onClose} title="Share progress report" wide>
      <div className="space-y-4">
        <p className="text-xs text-ink-500">
          Generates a public link for the report with your current filters (date range{filters.buildingId ? ', building' : ''}{filters.levelId ? ', level' : ''}).
          Anyone with the link can view it, logged out, until it expires or is revoked. No email is sent automatically. Copy the link yourself.
        </p>

        <div className="flex items-end gap-2">
          <div>
            <label className="field-label" htmlFor="share-expiry">Expires in (days)</label>
            <input
              id="share-expiry" type="number" min={1} max={90} className="field-input w-28"
              value={expiresInDays} onChange={(e) => setExpiresInDays(Number(e.target.value))}
            />
          </div>
          <button onClick={() => createMutation.mutate()} disabled={createMutation.isPending} className="btn-primary">
            {createMutation.isPending ? 'Generating…' : 'Generate link'}
          </button>
        </div>
        {createMutation.isError && <p className="field-error">{apiErrorMessage(createMutation.error)}</p>}

        {createMutation.data && (
          <div className="panel p-4 space-y-2">
            <div className="flex items-center gap-2">
              <input readOnly value={createMutation.data.shareUrl} className="field-input flex-1 text-xs" onFocus={(e) => e.target.select()} />
              <button onClick={() => handleCopy(createMutation.data!.shareUrl)} className="btn-secondary !px-4 !py-2 ">
                {copied ? 'Copied!' : 'Copy'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(createMutation.data.shareUrl)}`}
                target="_blank" rel="noopener noreferrer"
                className="btn-secondary !px-4 !py-2 "
              >
                Share on WhatsApp
              </a>
            </div>
          </div>
        )}

        <div>
          <div className="field-label !mb-2">Active and past links</div>
          {(sharesQuery.data?.length ?? 0) === 0 ? (
            <p className="panel border-dashed px-4 py-4 text-sm text-ink-500">No share links generated yet.</p>
          ) : (
            <div className="panel tick-frame divide-y divide-base-700/60">
              {(sharesQuery.data ?? []).map((s) => {
                const expired = new Date(s.expiresAt).getTime() <= now;
                const status = s.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Active';
                return (
                  <div key={s.id} className="flex items-center justify-between px-4 py-2 text-sm">
                    <div>
                      <span className={`badge ${status === 'Active' ? 'bg-ok/15 text-ok' : 'bg-base-700 text-ink-500'}`}>{status}</span>
                      <span className="text-ink-500 ml-2 text-xs">
                        {new Date(s.dateFrom).toLocaleDateString('en-GB')} to {new Date(s.dateTo).toLocaleDateString('en-GB')}, expires {new Date(s.expiresAt).toLocaleDateString('en-GB')}
                      </span>
                    </div>
                    {status === 'Active' && (
                      <button onClick={() => revokeMutation.mutate(s.id)} disabled={revokeMutation.isPending} className="btn-ghost !px-2 !py-2 text-danger">
                        Revoke
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
