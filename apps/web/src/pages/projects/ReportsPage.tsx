import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aDownload from 'react-useanimations/lib/download';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DRAWING_UPDATE_STATUS_LABELS } from '@engineeringos/types';
import { PageHeader } from '../../components/layout/PageHeader';
import { BarChart } from '../../components/charts/BarChart';
import {
  BigStat, ColumnBars, DashCanvas, DashCard, DashHero, Glyph, NoirList, RadialGauge, SegmentBar,
} from '../../components/dash/Dash';
import { HelpLink } from '../../components/help/HelpLink';
import { StatTile } from '../../components/ui/StatTile';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { MobileFold } from '../../components/ui/MobileFold';
import { getReportKpis, getReportsBriefing } from '../../lib/api/reports.api';
import { getProject } from '../../lib/api/projects.api';
import { listDocuments, uploadDocumentFile } from '../../lib/api/documents.api';
import { remindRfiDrawingUpdate } from '../../lib/api/rfis.api';
import { getRiskSummary, getTopRisks, getRiskTrend, downloadRiskPdf } from '../../lib/api/risk.api';
import { Sparkline } from '../../components/ui/Sparkline';
import { TrendBadge } from '../../components/ui/TrendBadge';
import { LiveActivityFeed } from '../../components/live/LiveActivityFeed';
import { apiErrorMessage, apiDownload } from '../../lib/api/client';
import { RegisterList, RegisterRow, shortStatusCode } from '../../components/ui/Register';
import { ISSUE_STATUS_TONE } from '../../lib/status-tone';
import { PageTabs, reportTabs } from '../../components/layout/PageTabs';
import {
  STATUS_LABELS, PRIORITY_LABELS, ISSUE_DISCIPLINE_LABELS, formatDateTime,
} from '../../lib/constants/issue-constants';
import { SNAG_STATUS_LABELS, SNAG_PRIORITY_LABELS } from '../../lib/constants/snagging-constants';
import { QAQC_STATUS_LABELS, QAQC_RECORD_TYPE_SHORT_LABELS } from '../../lib/constants/qaqc-constants';
import type { QaqcStatus, QaqcRecordType } from '../../lib/api/qaqc-records.api';
import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import { riskLevelColors, RISK_LEVEL_LABELS } from '../../lib/chart-theme';
import { StatusBadge } from '../../components/ui/Badge';
import {
  buildSignals, deriveOverallStatus, buildConclusion,
  SEVERITY_TONE, SEVERITY_LABEL, STATUS_LABEL, STATUS_TONE,
} from '../../lib/executive-signals';
import { TakePhotoButton } from '../../components/ui/TakePhotoButton';
import { projectKeys } from '../../lib/query-keys';

// One-line lead for each report section, so the reader gets the
// implication before the stat-tile wall and tables below it (Phase 4:
// "lead with implication, not a status table"). Pure prose over numbers
// this page already fetched; no new calculation, no invented thresholds.
function sectionLead(total: number, flags: { label: string; count: number }[], noun: string): string {
  if (total === 0) return `No ${noun} logged on this project yet.`;
  const flagged = flags.filter((f) => f.count > 0);
  if (flagged.length === 0) return `${total} ${noun} tracked, none critical or overdue.`;
  const parts = flagged.map((f) => `${f.count} ${f.label}`);
  return `${parts.join(' and ')} out of ${total} ${noun} need attention.`;
}

// Chart rows for one breakdown. Ordinal breakdowns (status, priority) keep
// their natural order so "Critical" is always first; nominal ones
// (discipline, trade) sort by count, since there's no order to preserve.
function chartRows(counts: Record<string, number>, labels: Record<string, string> | null, order: 'natural' | 'count') {
  const rows = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => ({ key, label: labels?.[key] ?? key, value: Number(count) }));
  if (order === 'count') return rows.sort((a, b) => b.value - a.value);
  const rank = Object.keys(labels ?? {});
  return rows.sort((a, b) => rank.indexOf(a.key) - rank.indexOf(b.key));
}

export default function ReportsPage() {
  const themeColors = useThemeColors();
  const RISK_LEVEL_COLORS = riskLevelColors(themeColors);
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  const kpisQuery = useQuery({
    queryKey: ['report-kpis', projectId],
    queryFn: () => getReportKpis(projectId!),
    enabled: Boolean(projectId),
  });

  const documentsQuery = useQuery({
    queryKey: ['documents', projectId, 'report_attachment'],
    queryFn: () => listDocuments(projectId!, { perPage: 100, docType: 'report_attachment' }),
    enabled: Boolean(projectId),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadDocumentFile(projectId!, file, { docType: 'report_attachment', title: file.name }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['documents', projectId, 'report_attachment'] });
    },
  });

  // Risk Intelligence lives on its own top-level tab (moved out of Reports
  // per an earlier, explicit decision): this just surfaces its headline
  // numbers here too, with a link to the full page and a download button
  // for the SAME PDF export that page already offers, never a second
  // generator for the same data (Phase 22).
  const riskSummaryQuery = useQuery({
    queryKey: ['risk-summary', projectId],
    queryFn: () => getRiskSummary(projectId!),
    enabled: Boolean(projectId),
  });
  // Same cache entry as the Risk page's trend card on its default 30 days.
  const riskTrendQuery = useQuery({
    queryKey: ['risk-trend', projectId, 30],
    queryFn: () => getRiskTrend(projectId!, 30),
    enabled: Boolean(projectId),
  });
  const topRisksQuery = useQuery({
    queryKey: ['risk-top', projectId],
    queryFn: () => getTopRisks(projectId!, 3),
    enabled: Boolean(projectId),
  });

  // AI Report Briefing: on-demand only (never auto-fetched), same pattern
  // as RiskIntelligenceSection's "AI Project Risk Briefing".
  const aiBriefingMutation = useMutation({ mutationFn: () => getReportsBriefing(projectId!) });

  // The "one click" the ticket asked for: clicking the not-applied stat tile
  // expands this list inline, right on the Reports page; following up
  // never requires leaving it. remindedIds tracks which rows already got a
  // reminder this session so the button can say "Sent" instead of silently
  // going back to "Send reminder" after a successful call.
  const [drawingListOpen, setDrawingListOpen] = useState(false);
  const [remindedIds, setRemindedIds] = useState<Set<string>>(new Set());
  const remindMutation = useMutation({
    mutationFn: (rfiId: string) => remindRfiDrawingUpdate(projectId!, rfiId),
    onSuccess: (_data, rfiId) => setRemindedIds((prev) => new Set(prev).add(rfiId)),
  });

  const [xlsError, setXlsError] = useState('');
  const [xlsDownloading, setXlsDownloading] = useState(false);
  async function handleDownloadXls() {
    if (!kpisQuery.data) return;
    setXlsError('');
    setXlsDownloading(true);
    try {
      // exceljs (~1 MB) loads only when the user actually exports.
      const { downloadReportsXls } = await import('../../lib/reports-xls');
      await downloadReportsXls(kpisQuery.data, projectQuery.data?.code ?? projectId!);
    } catch (err) {
      setXlsError(apiErrorMessage(err));
    } finally {
      setXlsDownloading(false);
    }
  }

  const [pdfError, setPdfError] = useState('');
  const [pdfDownloading, setPdfDownloading] = useState(false);
  async function handleDownloadPdf() {
    if (!projectId) return;
    setPdfError('');
    setPdfDownloading(true);
    try {
      await apiDownload(`/projects/${projectId}/reports/pdf`, `${projectQuery.data?.code ?? projectId}-report.pdf`);
    } catch (err) {
      setPdfError(apiErrorMessage(err));
    } finally {
      setPdfDownloading(false);
    }
  }

  const [riskPdfError, setRiskPdfError] = useState('');
  const [riskPdfDownloading, setRiskPdfDownloading] = useState(false);
  async function handleDownloadRiskPdf() {
    if (!projectId) return;
    setRiskPdfError('');
    setRiskPdfDownloading(true);
    try {
      const date = new Date().toISOString().slice(0, 10);
      await downloadRiskPdf(projectId, `${projectQuery.data?.code ?? projectId}-risk-report-${date}.pdf`);
    } catch (err) {
      setRiskPdfError(apiErrorMessage(err));
    } finally {
      setRiskPdfDownloading(false);
    }
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) uploadMutation.mutate(file);
    e.target.value = '';
  }

  if (!projectId) return null;

  const kpis = kpisQuery.data;

  // Every number on this page is already computed live from the database
  // on each fetch -- there's no cached/stale server value a "Refresh" here
  // could recompute, unlike Risk Intelligence's own Refresh (which re-runs
  // an actual AI/graph recalculation pipeline). This just re-fetches the
  // same live queries, for the one real reason it's still worth a button:
  // this page was already open in a tab before a record got deleted or
  // edited elsewhere, and React Query has no way to know that happened.
  const isRefreshing = kpisQuery.isFetching || riskSummaryQuery.isFetching || topRisksQuery.isFetching;
  function handleRefresh() {
    kpisQuery.refetch();
    riskSummaryQuery.refetch();
    topRisksQuery.refetch();
    documentsQuery.refetch();
  }

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reports" tabs={reportTabs(projectId ?? '')} />}
        eyebrow={projectQuery.data?.name ?? 'Project'}
        title="Analytics"
        actions={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <HelpLink slug="understanding-available-kpis" label="Understanding these KPIs" />
            <button onClick={handleRefresh} disabled={isRefreshing} className="btn-secondary">
              {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <AnimatedButton animation={aDownload} onClick={handleDownloadXls} disabled={!kpis || xlsDownloading} className="btn-secondary">
              {xlsDownloading ? 'Preparing…' : 'Export as Excel'}
            </AnimatedButton>
            <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={pdfDownloading} className="btn-primary">
              {pdfDownloading ? 'Preparing…' : 'Export as PDF'}
            </AnimatedButton>
          </div>
        }
      />

      <DashCanvas>
      <div className="space-y-8">
        {(xlsError || pdfError) && (
          <div className="space-y-2">
            {xlsError && <p className="field-error">{xlsError}</p>}
            {pdfError && <p className="field-error">{pdfError}</p>}
          </div>
        )}

        {/* ── Report conclusion (Minto Pyramid: lead with this, the
            charts/tables below are the evidence layer): built from the
            exact same risk summary + KPI data the sections below already
            fetched, never a second calculation. ───────────────────────── */}
        {riskSummaryQuery.data && kpis && (() => {
          const signals = buildSignals(`/projects/${projectId}`, {
            risk: { criticalCount: riskSummaryQuery.data!.criticalCount, overdueCount: riskSummaryQuery.data!.overdueCount },
            issues: { critical: kpis.issues.summary.critical, overdue: kpis.issues.summary.overdue },
            rfis: { overdue: kpis.rfis.summary.overdue },
            qaqc: { critical: kpis.qaqc.summary.critical, overdue: kpis.qaqc.summary.overdue },
            snagging: { overdue: kpis.snagging.summary.overdue },
          });
          const hasActivity = riskSummaryQuery.data!.totalOpenRisks > 0 || kpis.issues.summary.total > 0
            || kpis.rfis.summary.total > 0 || kpis.qaqc.summary.total > 0 || kpis.snagging.summary.total > 0;
          const status = deriveOverallStatus(signals, hasActivity);
          const conclusion = buildConclusion(status, signals, 'on this project');
          const issueRank: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
          const now = Date.now();
          const isLate = (deadline?: string) => Boolean(deadline && new Date(deadline).getTime() < now);
          const openIssues = [...kpis.issues.openList].sort((a, b) =>
            (issueRank[a.priority] ?? 9) - (issueRank[b.priority] ?? 9)
            || Number(isLate(b.deadline)) - Number(isLate(a.deadline)));
          // Number() is a guard only: the API now parses Postgres int8 as numbers (apps/api database.module.ts, int8AsNumber).
          const n = (v: number | string | undefined) => Number(v ?? 0) || 0;
          const snagDone = n(kpis.snagging.summary.fixed) + n(kpis.snagging.summary.verified);
          const snagPct = n(kpis.snagging.summary.total) > 0 ? Math.round((snagDone / n(kpis.snagging.summary.total)) * 100) : 0;
          const risk = riskSummaryQuery.data!;
          return (
            <>
            <DashHero
              eyebrow="Project report"
              title={projectQuery.data?.name ?? 'Project'}
              aside={
                <>
                  <BigStat
                    value={n(kpis.issues.summary.open) + n(kpis.issues.summary.inProgress)} label="Open issues" icon={<Glyph name="flag" />}
                    onClick={() => navigate(`/projects/${projectId}/issues`)} actionLabel="Go to Issues"
                  />
                  <BigStat
                    value={kpis.rfis.summary.open} label="Open RFIs" icon={<Glyph name="doc" />}
                    onClick={() => navigate(`/projects/${projectId}/rfis`)} actionLabel="Go to RFIs"
                  />
                  <BigStat
                    value={kpis.snagging.summary.open} label="Open snags" icon={<Glyph name="check" />}
                    onClick={() => navigate(`/projects/${projectId}/snagging`)} actionLabel="Go to Snagging"
                  />
                </>
              }
            >
              <SegmentBar
                label="Issues by status"
                segments={[
                  { key: 'open', label: 'Open', value: kpis.issues.summary.open, style: 'noir' },
                  { key: 'in_progress', label: 'In progress', value: kpis.issues.summary.inProgress, style: 'sun' },
                  { key: 'resolved', label: 'Resolved', value: kpis.issues.summary.resolved, style: 'stripes' },
                  { key: 'closed', label: 'Closed', value: kpis.issues.summary.closed, style: 'outline' },
                ]}
              />
            </DashHero>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <DashCard title="Risk index" to={`/projects/${projectId}/risk`} openLabel="Open Risk Intelligence" className="beam-card">
                <RadialGauge value={risk.overallScore} label="Project risk index" caption={RISK_LEVEL_LABELS[risk.overallLevel]} />
                <p className="text-xs text-ink-500 text-center mt-4">{risk.totalOpenRisks} open risk{risk.totalOpenRisks === 1 ? '' : 's'}, {risk.criticalCount} critical</p>
                {(riskTrendQuery.data?.length ?? 0) >= 2 && (
                  <div className="mt-4 space-y-2">
                    <Sparkline
                      values={riskTrendQuery.data!.map((p) => Number(p.averageScore) || 0)}
                      label={`Risk index, last 30 days: ${Math.round(Number(riskTrendQuery.data![0].averageScore) * 10) / 10} to ${Math.round(Number(riskTrendQuery.data![riskTrendQuery.data!.length - 1].averageScore) * 10) / 10}`}
                    />
                    {risk.overallScoreTrendPct !== null && (
                      <div className="text-center"><TrendBadge pct={risk.overallScoreTrendPct} goodWhen="down" period="over 7 days" /></div>
                    )}
                  </div>
                )}
              </DashCard>

              <DashCard title="Issues by priority" to={`/projects/${projectId}/issues`} openLabel="Go to Issues" className="beam-card">
                <ColumnBars
                  title="Issues by priority"
                  unit="issues"
                  data={(['critical', 'high', 'medium', 'low'] as const).map((k) => ({ key: k, label: PRIORITY_LABELS[k], short: PRIORITY_LABELS[k].slice(0, 4), value: kpis.issues.byPriority[k] ?? 0 }))}
                  focalKey="critical"
                />
              </DashCard>

              <DashCard
                className="beam-card"
                title="Snag close-out"
                aside={<span className="text-4xl font-display font-bold tabular-nums text-ink-100">{snagPct}%</span>}
              >
                <p className="text-xs text-ink-500 -mt-2">of snag items fixed or verified</p>
                <div className="mt-auto pt-6">
                  <SegmentBar
                    label="Snag items by status"
                    segments={[
                      { key: 'open', label: 'Open', value: kpis.snagging.summary.open, style: 'sun' },
                      { key: 'fixed', label: 'Fixed', value: kpis.snagging.summary.fixed, style: 'noir' },
                      { key: 'verified', label: 'Verified', value: kpis.snagging.summary.verified, style: 'outline' },
                    ]}
                  />
                </div>
              </DashCard>

              <DashCard
                tone="noir"
                title="Still open"
                aside={<span className="text-4xl font-display font-bold tabular-nums text-on-noir">{openIssues.length}</span>}
                className="beam-card xl:row-span-2"
                to={`/projects/${projectId}/issues`}
                openLabel="Go to Issues"
              >
                {/* openList is every issue not yet resolved, closed or
                    voided: the same "open" every other count on this page
                    uses (user test 19 Dec 2026: "Awaiting close-out 2" sat
                    next to "Resolved 100%, 0 open"). */}
                <NoirList
                  empty="No open issues."
                  items={openIssues.slice(0, 7).map((it) => ({
                    key: it.id,
                    title: it.title,
                    meta: `${it.issueNumber ?? ''}${it.issueNumber ? ' · ' : ''}${PRIORITY_LABELS[it.priority as keyof typeof PRIORITY_LABELS] ?? it.priority}${isLate(it.deadline) ? ' · overdue' : ''}`,
                    icon: <Glyph name={it.priority === 'critical' ? 'alert' : 'flag'} />,
                    state: it.priority === 'critical' || isLate(it.deadline) ? 'flag' : 'idle',
                    onClick: () => navigate(`/projects/${projectId}/issues`),
                  }))}
                />
              </DashCard>

              <section className="panel p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <StatusBadge tone={STATUS_TONE[status]} label={STATUS_LABEL[status]} dot />
                  {signals.length > 0 && (
                    <span className="text-xs text-ink-500">
                      {signals.length} item{signals.length === 1 ? '' : 's'} flagged below
                    </span>
                  )}
                </div>
                <p className="text-base text-ink-100 leading-relaxed font-medium">{conclusion}</p>
                {signals.length > 1 && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {signals.slice(0, 4).map((s, i) => (
                      <StatusBadge key={i} tone={SEVERITY_TONE[s.severity]} label={`${SEVERITY_LABEL[s.severity]} · ${s.domain}`} />
                    ))}
                  </div>
                )}
              </section>

              {/* AI Report Briefing: an LLM-polished Conclusion/Drivers/
                  Impact/Action/Evidence structure, generated on demand from
                  the exact same computed data above, never a fresh
                  retrieval. Same pattern as RiskIntelligenceSection's own
                  AI panel: clearly labeled, never auto-fetched, honest
                  unavailable+reason fallback. */}
              <div className="panel p-6 md:col-span-1 xl:col-span-2">
                <div className="!mb-2">
                  <SectionHeader
                    title="AI report briefing"
                    tone="orange"
                    size="sm"
                    actions={
                      <button onClick={() => aiBriefingMutation.mutate()} disabled={aiBriefingMutation.isPending} className="btn-secondary !px-2 !py-2 ">
                        {aiBriefingMutation.isPending ? 'Generating…' : aiBriefingMutation.data ? 'Regenerate' : 'Generate'}
                      </button>
                    }
                  />
                </div>
                {aiBriefingMutation.isError && <p className="field-error">{apiErrorMessage(aiBriefingMutation.error)}</p>}
                {aiBriefingMutation.data && 'unavailable' in aiBriefingMutation.data && (
                  <p className="text-sm text-ink-500 italic">{aiBriefingMutation.data.reason}</p>
                )}
                {aiBriefingMutation.data && 'conclusion' in aiBriefingMutation.data && (
                  <div className="space-y-2 text-sm">
                    <p className="text-ink-100 font-medium">{aiBriefingMutation.data.conclusion}</p>
                    {aiBriefingMutation.data.drivers.length > 0 && (
                      <ul className="list-disc list-inside text-ink-300 space-y-0">
                        {aiBriefingMutation.data.drivers.map((d, i) => <li key={i}>{d}</li>)}
                      </ul>
                    )}
                    {aiBriefingMutation.data.impact && <p className="text-ink-300"><span className="text-ink-500">Impact: </span>{aiBriefingMutation.data.impact}</p>}
                    {aiBriefingMutation.data.action && <p className="text-ink-300"><span className="text-ink-500">Action: </span>{aiBriefingMutation.data.action}</p>}
                    {aiBriefingMutation.data.evidence.length > 0 && (
                      <p className="text-xs text-ink-500">Evidence: {aiBriefingMutation.data.evidence.join(' · ')}</p>
                    )}
                  </div>
                )}
                {!aiBriefingMutation.data && !aiBriefingMutation.isPending && (
                  <p className="text-xs text-ink-500">Generate an AI-polished Conclusion / Drivers / Impact / Action / Evidence briefing from the data above.</p>
                )}
              </div>
            </div>

            {/* What is happening on this project right now, for the
                management daily view (24 Dec 2026). */}
            <LiveActivityFeed projectId={projectId} limit={5} />
            </>
          );
        })()}

        {/* ── Risk ───────────────────────────────────────────────────── */}
        {riskSummaryQuery.data && (
          <MobileFold title="Risk" summary={`${riskSummaryQuery.data.overallScore}/100 · ${riskSummaryQuery.data.totalOpenRisks} open risks`}>
          <section className="space-y-4">
            <SectionHeader
              title="Risk"
              actions={
                <>
                  <Link to={`/projects/${projectId}/risk`} className="btn-secondary !px-4 !py-2 ">
                    View full Risk Intelligence
                  </Link>
                  <AnimatedButton animation={aDownload}
                    onClick={handleDownloadRiskPdf}
                    disabled={riskPdfDownloading || riskSummaryQuery.data.totalOpenRisks === 0}
                    className="btn-secondary !px-4 !py-2 "
                  >
                    {riskPdfDownloading ? 'Preparing…' : 'Download Risk Report'}
                  </AnimatedButton>
                </>
              }
            />
            {riskPdfError && <p className="field-error">{riskPdfError}</p>}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <div className="panel p-4">
                <div className="text-xs text-ink-500 mb-0 font-medium">Project risk index</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-semibold tabular-nums" style={{ color: RISK_LEVEL_COLORS[riskSummaryQuery.data.overallLevel] }}>
                    {riskSummaryQuery.data.overallScore}
                  </span>
                  <span className="text-xs text-ink-500">/ 100 · {riskSummaryQuery.data.overallLevel}</span>
                </div>
              </div>
              <StatTile label="Critical risks" value={riskSummaryQuery.data.criticalCount} tone="danger" />
              <StatTile label="Overdue items" value={riskSummaryQuery.data.overdueCount} tone="danger" />
              <StatTile label="Open discrepancies" value={riskSummaryQuery.data.openDiscrepancyCount} />
              <StatTile label="Total open risks" value={riskSummaryQuery.data.totalOpenRisks} />
            </div>
            {(topRisksQuery.data?.length ?? 0) > 0 && (
              <div className="panel tick-frame divide-y divide-base-700/60">
                {(topRisksQuery.data ?? []).map((r) => (
                  <div key={r.id} className="flex items-center justify-between px-4 py-2 text-sm">
                    <span className="text-ink-100 max-w-measure">{r.title}</span>
                    <span className="tabular-nums" style={{ color: RISK_LEVEL_COLORS[r.level] }}>{r.score}/100</span>
                  </div>
                ))}
              </div>
            )}
          </section>
          </MobileFold>
        )}

        {kpisQuery.isLoading && <p className="text-sm text-ink-500">Loading report data…</p>}
        {kpisQuery.isError && <p className="field-error">{apiErrorMessage(kpisQuery.error)}</p>}

        {kpis && (
          <>
            {/* ── Issues ─────────────────────────────────────────────── */}
            <MobileFold title="Issues" summary={sectionLead(kpis.issues.summary.total, [{ label: 'critical', count: kpis.issues.summary.critical }, { label: 'overdue', count: kpis.issues.summary.overdue }], 'issues')}>
            <section className="space-y-4">
              <SectionHeader title="Issues" />
              <p className="text-sm text-ink-300">
                {sectionLead(kpis.issues.summary.total, [
                  { label: 'critical', count: kpis.issues.summary.critical },
                  { label: 'overdue', count: kpis.issues.summary.overdue },
                ], 'issues')}
              </p>

              <div className="stat-grid">
                <StatTile label="Total" value={kpis.issues.summary.total} />
                <StatTile label="Open" value={kpis.issues.summary.open} />
                <StatTile label="In progress" value={kpis.issues.summary.inProgress} />
                <StatTile label="Resolved" value={kpis.issues.summary.resolved} />
                <StatTile label="Closed" value={kpis.issues.summary.closed} />
                <StatTile label="Critical" value={kpis.issues.summary.critical} tone="danger" />
                <StatTile label="Overdue" value={kpis.issues.summary.overdue} tone="danger" />
              </div>

              {kpis.issues.summary.total === 0 ? (
                <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
                  No issues logged on this project yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <ChartCard title="By status">
                    <BarChart title="Issues by status" unit="issues" data={chartRows(kpis.issues.byStatus, STATUS_LABELS, 'natural')} />
                  </ChartCard>
                  <ChartCard title="By priority">
                    <BarChart title="Issues by priority" unit="issues" data={chartRows(kpis.issues.byPriority, PRIORITY_LABELS, 'natural')} focalKey="critical" focalTone="danger" />
                  </ChartCard>
                  <ChartCard title="By discipline">
                    <BarChart title="Issues by discipline" unit="issues" data={chartRows(kpis.issues.byDiscipline, ISSUE_DISCIPLINE_LABELS, 'count')} />
                  </ChartCard>
                </div>
              )}

              {kpis.issues.openList.length > 0 && (
                <>
                <div className="md:hidden">
                  <RegisterList label="Open issues">
                    {kpis.issues.openList.map((item) => {
                      const label = STATUS_LABELS[item.status as keyof typeof STATUS_LABELS] ?? item.status;
                      return (
                        <RegisterRow
                          key={item.id}
                          code={shortStatusCode(label)} codeLabel={label} tone={ISSUE_STATUS_TONE[item.status as keyof typeof ISSUE_STATUS_TONE] ?? 'neutral'}
                          number={item.issueNumber ?? item.id.slice(0, 8)} title={item.title}
                          meta={{ top: PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority, bottom: item.assignedToName ?? 'Unassigned' }}
                          onOpen={() => navigate(`/projects/${projectId}/issues?issueId=${item.id}`)}
                        />
                      );
                    })}
                  </RegisterList>
                </div>
                <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                        <th className="px-4 py-2 font-medium">Number</th>
                        <th className="px-4 py-2 font-medium">Title</th>
                        <th className="px-4 py-2 font-medium">Status</th>
                        <th className="px-4 py-2 font-medium">Priority</th>
                        <th className="px-4 py-2 font-medium">Assigned to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kpis.issues.openList.map((item) => (
                        <tr key={item.id} className="border-b border-base-700/60 last:border-0">
                          <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.issueNumber ?? item.id.slice(0, 8)}</td>
                          <td className="px-4 py-2">{item.title}</td>
                          <td className="px-4 py-2 text-ink-300">{STATUS_LABELS[item.status as keyof typeof STATUS_LABELS] ?? item.status}</td>
                          <td className="px-4 py-2 text-ink-300">{PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority}</td>
                          <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </section>
            </MobileFold>

            {/* ── Snagging ───────────────────────────────────────────── */}
            <MobileFold title="Snagging" summary={sectionLead(kpis.snagging.summary.total, [{ label: 'overdue', count: kpis.snagging.summary.overdue }], 'snag items')}>
            <section className="space-y-4">
              <SectionHeader title="Snagging" />
              <p className="text-sm text-ink-300">
                {sectionLead(kpis.snagging.summary.total, [
                  { label: 'overdue', count: kpis.snagging.summary.overdue },
                ], 'snag items')}
              </p>

              <div className="stat-grid">
                <StatTile label="Total" value={kpis.snagging.summary.total} />
                <StatTile label="Open" value={kpis.snagging.summary.open} />
                <StatTile label="Fixed" value={kpis.snagging.summary.fixed} />
                <StatTile label="Verified" value={kpis.snagging.summary.verified} />
                <StatTile label="Overdue" value={kpis.snagging.summary.overdue} tone="danger" />
              </div>

              {kpis.snagging.summary.total === 0 ? (
                <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
                  No snag items logged on this project yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <ChartCard title="By status">
                    <BarChart title="Snag items by status" unit="snag items" data={chartRows(kpis.snagging.byStatus, SNAG_STATUS_LABELS, 'natural')} />
                  </ChartCard>
                  <ChartCard title="By priority">
                    <BarChart title="Snag items by priority" unit="snag items" data={chartRows(kpis.snagging.byPriority, SNAG_PRIORITY_LABELS, 'natural')} focalKey="critical" focalTone="danger" />
                  </ChartCard>
                  <ChartCard title="By trade">
                    <BarChart title="Snag items by trade" unit="snag items" data={chartRows(kpis.snagging.byTrade, null, 'count')} />
                  </ChartCard>
                </div>
              )}

              {kpis.snagging.openList.length > 0 && (
                <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                        <th className="px-4 py-2 font-medium">Number</th>
                        <th className="px-4 py-2 font-medium">Title</th>
                        <th className="px-4 py-2 font-medium">Trade</th>
                        <th className="px-4 py-2 font-medium">Status</th>
                        <th className="px-4 py-2 font-medium">Priority</th>
                        <th className="px-4 py-2 font-medium">Assigned to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kpis.snagging.openList.map((item) => (
                        <tr key={item.id} className="border-b border-base-700/60 last:border-0">
                          <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.snagNumber ?? item.id.slice(0, 8)}</td>
                          <td className="px-4 py-2">{item.title}</td>
                          <td className="px-4 py-2 text-ink-300">{item.trade ?? '—'}</td>
                          <td className="px-4 py-2 text-ink-300">{SNAG_STATUS_LABELS[item.status as keyof typeof SNAG_STATUS_LABELS] ?? item.status}</td>
                          <td className="px-4 py-2 text-ink-300">{SNAG_PRIORITY_LABELS[item.priority as keyof typeof SNAG_PRIORITY_LABELS] ?? item.priority}</td>
                          <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            </MobileFold>

            {/* ── RFIs ───────────────────────────────────────────────── */}
            <MobileFold title="RFIs" summary={sectionLead(kpis.rfis.summary.total, [{ label: 'overdue', count: kpis.rfis.summary.overdue }], 'RFIs')}>
            <section className="space-y-4">
              <SectionHeader title="RFIs" />
              <p className="text-sm text-ink-300">
                {sectionLead(kpis.rfis.summary.total, [
                  { label: 'overdue', count: kpis.rfis.summary.overdue },
                ], 'RFIs')}
              </p>

              <div className="stat-grid">
                <StatTile label="Total" value={kpis.rfis.summary.total} />
                <StatTile label="Open" value={kpis.rfis.summary.open} />
                <StatTile label="Overdue" value={kpis.rfis.summary.overdue} tone="danger" />
                {/* The "one click": clicking this tile expands the
                    not-applied list below, right on this page. */}
                <button
                  type="button"
                  onClick={() => setDrawingListOpen((v) => !v)}
                  className="panel p-4 text-left hover:bg-base-700 transition-colors"
                >
                  <div className="text-xs text-ink-500 mb-0 font-medium">Drawing/Model Updated: Applied</div>
                  <div className={`text-xl font-semibold tabular-nums ${kpis.rfis.drawingUpdateStatus.notApplied > 0 ? 'text-warn' : 'text-ink-100'}`}>
                    {kpis.rfis.drawingUpdateStatus.applied} of {kpis.rfis.drawingUpdateStatus.totalRequiringDrawingUpdate}
                  </div>
                </button>
              </div>

              {kpis.rfis.summary.total === 0 ? (
                <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
                  No RFIs logged on this project yet.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <ChartCard title="By drawing/model updated status">
                    <BarChart
                      title="RFIs by drawing/model updated status"
                      unit="RFIs"
                      data={chartRows(kpis.rfis.byDrawingImpact, DRAWING_UPDATE_STATUS_LABELS, 'natural')}
                    />
                  </ChartCard>
                  <div className="panel p-4">
                    <div className="field-label !mb-2">Drawing update follow-up</div>
                    <div className="flex items-center justify-center h-[220px]">
                      <div className="text-center">
                        <div className="text-3xl font-semibold tabular-nums text-ink-100">
                          {kpis.rfis.drawingUpdateStatus.notApplied}
                        </div>
                        <div className="text-xs text-ink-500 mt-2">not yet applied</div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {drawingListOpen && (
                <div className="panel tick-frame overflow-hidden">
                  {kpis.rfis.notAppliedList.length === 0 ? (
                    <div className="p-8 text-center text-sm text-ink-500">
                      Every RFI requiring a drawing update has been applied.
                    </div>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                          <th className="px-4 py-2 font-medium">Number</th>
                          <th className="px-4 py-2 font-medium">Subject</th>
                          <th className="px-4 py-2 font-medium">Owner</th>
                          <th className="px-4 py-2 font-medium">Days flagged</th>
                          <th className="px-4 py-2 font-medium" />
                        </tr>
                      </thead>
                      <tbody>
                        {kpis.rfis.notAppliedList.map((item) => {
                          const daysFlagged = Math.max(0, Math.floor((Date.now() - new Date(item.createdAt).getTime()) / (1000 * 60 * 60 * 24)));
                          const isSending = remindMutation.isPending && remindMutation.variables === item.id;
                          const wasSent = remindedIds.has(item.id);
                          return (
                            <tr key={item.id} className="border-b border-base-700/60 last:border-0">
                              <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.rfiNumber ?? item.id.slice(0, 8)}</td>
                              <td className="px-4 py-2">{item.subject}</td>
                              <td className="px-4 py-2 text-ink-300">{item.drawingUpdateOwnerName ?? 'Unassigned'}</td>
                              <td className="px-4 py-2 text-ink-300">{daysFlagged}</td>
                              <td className="px-4 py-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => remindMutation.mutate(item.id)}
                                  disabled={isSending}
                                  className="btn-secondary !px-2 !py-2 "
                                >
                                  {isSending ? 'Sending…' : wasSent ? 'Sent' : 'Send reminder'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  {remindMutation.isError && <p className="field-error p-4">{apiErrorMessage(remindMutation.error)}</p>}
                </div>
              )}
            </section>
            </MobileFold>

            {/* ── QAQC (NCR/SOR/WIR/MIR) ──────────────────────────────── */}
            <MobileFold title="QAQC" summary={sectionLead(kpis.qaqc.summary.total, [{ label: 'critical', count: kpis.qaqc.summary.critical }, { label: 'overdue', count: kpis.qaqc.summary.overdue }], 'QA/QC records')}>
            <section className="space-y-4">
              <SectionHeader title="QAQC: NCR, SOR, WIR & MIR" />
              <p className="text-sm text-ink-300">
                {sectionLead(kpis.qaqc.summary.total, [
                  { label: 'critical', count: kpis.qaqc.summary.critical },
                  { label: 'overdue', count: kpis.qaqc.summary.overdue },
                ], 'QA/QC records')}
              </p>

              <div className="stat-grid">
                <StatTile label="Pending confirmation" value={kpis.qaqc.summary.pendingConfirmation} />
                <StatTile label="Critical" value={kpis.qaqc.summary.critical} tone="danger" />
                <StatTile label="Overdue" value={kpis.qaqc.summary.overdue} tone="danger" />
                <StatTile label="Total" value={kpis.qaqc.summary.total} />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="panel p-4">
                  <div className="text-xs text-ink-500 mb-0 font-medium">NCR: Open / Total / Closed</div>
                  <div className="text-xl font-semibold tabular-nums text-ink-100">{kpis.qaqc.summary.ncrOpen} / {kpis.qaqc.summary.ncrTotal} / {kpis.qaqc.summary.ncrClosed}</div>
                </div>
                <div className="panel p-4">
                  <div className="text-xs text-ink-500 mb-0 font-medium">SOR: Open / Total / Closed</div>
                  <div className="text-xl font-semibold tabular-nums text-ink-100">{kpis.qaqc.summary.sorOpen} / {kpis.qaqc.summary.sorTotal} / {kpis.qaqc.summary.sorClosed}</div>
                </div>
                <div className="panel p-4">
                  <div className="text-xs text-ink-500 mb-0 font-medium">WIR: Open / Total / Closed</div>
                  <div className="text-xl font-semibold tabular-nums text-ink-100">{kpis.qaqc.summary.wirOpen} / {kpis.qaqc.summary.wirTotal} / {kpis.qaqc.summary.wirClosed}</div>
                </div>
                <div className="panel p-4">
                  <div className="text-xs text-ink-500 mb-0 font-medium">MIR: Open / Total / Closed</div>
                  <div className="text-xl font-semibold tabular-nums text-ink-100">{kpis.qaqc.summary.mirOpen} / {kpis.qaqc.summary.mirTotal} / {kpis.qaqc.summary.mirClosed}</div>
                </div>
              </div>

              {kpis.qaqc.summary.total === 0 ? (
                <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
                  No NCR/SOR/WIR/MIR records logged on this project yet.
                </div>
              ) : kpis.qaqc.openList.length > 0 && (
                <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                        <th className="px-4 py-2 font-medium">Number</th>
                        <th className="px-4 py-2 font-medium">Type</th>
                        <th className="px-4 py-2 font-medium">Subject</th>
                        <th className="px-4 py-2 font-medium">Status</th>
                        <th className="px-4 py-2 font-medium">Priority</th>
                        <th className="px-4 py-2 font-medium">Assigned to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kpis.qaqc.openList.map((item) => (
                        <tr key={item.id} className="border-b border-base-700/60 last:border-0">
                          <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.recordNumber ?? item.id.slice(0, 8)}</td>
                          <td className="px-4 py-2 text-ink-300 font-medium">{QAQC_RECORD_TYPE_SHORT_LABELS[item.recordType as QaqcRecordType] ?? item.recordType}</td>
                          <td className="px-4 py-2">{item.subject}</td>
                          <td className="px-4 py-2 text-ink-300">{QAQC_STATUS_LABELS[item.status as QaqcStatus] ?? item.status}</td>
                          <td className="px-4 py-2 text-ink-300">{PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority}</td>
                          <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            </MobileFold>
          </>
        )}

        {/* ── Uploaded documents ───────────────────────────────────────── */}
        <MobileFold title="Uploaded documents" summary={`${documentsQuery.data?.data.length ?? 0} attachments`}>
        <section className="space-y-4">
          <SectionHeader
            title="Uploaded documents"
            actions={
              <>
                <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileChosen} />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadMutation.isPending}
                  className="btn-secondary !px-4 !py-2 "
                >
                  {uploadMutation.isPending ? 'Uploading…' : '+ Upload attachment'}
                </button>
                <TakePhotoButton
                  className="btn-secondary !px-4 !py-2 "
                  disabled={uploadMutation.isPending}
                  onPhoto={(file) => uploadMutation.mutate(file)}
                />
              </>
            }
          />

          {uploadMutation.isError && <p className="field-error">{apiErrorMessage(uploadMutation.error)}</p>}

          {documentsQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}

          {documentsQuery.data?.data.length === 0 && !documentsQuery.isLoading && (
            <div className="tick-frame panel p-8 text-center text-sm text-ink-500">
              No report attachments uploaded yet.
            </div>
          )}

          {(documentsQuery.data?.data.length ?? 0) > 0 && (
            <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                    <th className="px-4 py-2 font-medium">Title</th>
                    <th className="px-4 py-2 font-medium">Uploaded by</th>
                    <th className="px-4 py-2 font-medium">Uploaded at</th>
                  </tr>
                </thead>
                <tbody>
                  {(documentsQuery.data?.data ?? []).map((d) => (
                    <tr key={d.id} className="border-b border-base-700/60 last:border-0">
                      <td className="px-4 py-2">{d.title}</td>
                      <td className="px-4 py-2 text-ink-500">{d.uploadedByName ?? '—'}</td>
                      <td className="px-4 py-2 text-ink-500">{formatDateTime(d.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        </MobileFold>
      </div>
      </DashCanvas>
    </>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel p-4">
      <div className="text-sm font-semibold text-ink-100 mb-4">{title}</div>
      {children}
    </div>
  );
}
