import { AnimatedButton } from './ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import aDownload from 'react-useanimations/lib/download';
import { confirmDialog } from '../store/confirm.store';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { Modal } from './ui/Modal';
import { SectionHeader } from './ui/SectionHeader';
import { MobileFold } from './ui/MobileFold';
import { splitRiskTitle } from '../lib/risk-title';
import { RiskGraphView } from './RiskGraphView';
import { RiskMovementSection } from './risk/RiskMovementSection';
import { RiskHeatmap } from './risk/RiskHeatmap';
import { BigStat, ColumnBars, DashCard, DashHero, Glyph, NoirList, RadialGauge, SegmentBar } from './dash/Dash';
import { RiskRegisterTable } from './risk/RiskRegisterTable';
import {
  DEFAULT_REGISTER_FILTERS, attentionRank, disciplineLabel, dueDateTone, formatDueDate, isOpenRiskStatus, isOverdue, ownerNameMap, riskRef,
  type RegisterFilters,
} from './risk/riskDisplay';
import { apiErrorMessage } from '../lib/api';
import { getProject, getMembers, type ProjectMember } from '../lib/projects.api';
import { useThemeColors, type ThemeColors } from '../lib/useThemeColors';
import {
  recalculateRisk, getRiskSummary, getTopRisks, getEmergingRisks, getRiskByDiscipline,
  getRiskClusters, getRiskDataAvailability, listRisks, getRisk, getRiskChain, getRiskEvidence, getRiskHistory,
  overrideRisk, clearRiskOverride, setRiskStatus, getAiBriefing, getAiExplanation, downloadRiskPdf,
  setHumanAssessment, setHumanAssessmentByEntity, setMatrixOverride, getRiskByEntity, assignRiskOwner, setRiskDueDate,
  getMatrixDiscrepancies, getRiskHeatmap, getRiskMovement, RISK_DRIVERS, RISK_DRIVER_LABELS, deleteRisk, bulkDeleteRisks,
  type Risk, type RiskLevel, type RiskStatus, type RiskMatrixLevel, type RiskDriver, type RiskMatrixDiscrepancy,
} from '../lib/risk.api';
import { Listbox } from './ui/Listbox';

// Risk levels map onto the theme's status ladder: ok (low), warn
// (moderate/medium), high (rust, for High and Very High) and danger
// (critical): all tokens, so they follow the brown palette and dark mode.
// Every other color below comes from useThemeColors() (resolves the same
// --rc-* custom properties every Tailwind utility class in the app
// resolves): built as functions of the resolved colors, called once per
// component via useThemeColors(), rather than module-level constants, so
// every chart and badge here re-renders with the right colors when the
// theme changes.
// The API reports a missing data source as "Not available" / "Not
// connected; ..." (RiskService.getDataAvailability).
const connected = (status: string) => !/^not (available|connected)/i.test(status);

function levelColors(colors: ThemeColors): Record<RiskLevel, string> {
  return { LOW: colors.ok, MODERATE: colors.warn, HIGH: colors.high, CRITICAL: colors.danger };
}

const LEVEL_LABELS: Record<RiskLevel, string> = {
  LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', CRITICAL: 'Critical',
};

const STATUS_LABELS: Record<RiskStatus, string> = {
  DETECTED: 'Detected', ACTIVE: 'Active', MITIGATION_IN_PROGRESS: 'Mitigation in progress',
  MONITORING: 'Monitoring', ACCEPTED: 'Accepted', ESCALATED: 'Escalated',
  RESOLVED: 'Resolved', CLOSED: 'Closed',
};

// Risk Matrix (1-25, 5-level): deliberately a different palette/label set
// from levelColors()/LEVEL_LABELS above, which belong to the 0-100/4-level
// deterministic engine score. Never mix the two scales in one place.
function matrixLevelColors(colors: ThemeColors): Record<RiskMatrixLevel, string> {
  return { LOW: colors.ok, MEDIUM: colors.warn, HIGH: colors.high, VERY_HIGH: colors.high, CRITICAL: colors.danger };
}
const MATRIX_LEVEL_LABELS: Record<RiskMatrixLevel, string> = {
  LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', VERY_HIGH: 'Very High', CRITICAL: 'Critical',
};
const PROBABILITY_LABELS: Record<number, string> = {
  1: '1 - Rare', 2: '2 - Unlikely', 3: '3 - Possible', 4: '4 - Likely', 5: '5 - Almost Certain',
};
const IMPACT_LABELS: Record<number, string> = {
  1: '1 - Negligible', 2: '2 - Minor', 3: '3 - Moderate', 4: '4 - Major', 5: '5 - Severe',
};

function tooltipStyle(colors: ThemeColors) {
  return { background: colors['base-800'], border: `1px solid ${colors['base-700']}`, borderRadius: 4, fontSize: 12, color: colors['ink-100'] };
}

function timeAgo(iso?: string): string {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function LevelBadge({ level }: { level: RiskLevel }) {
  const color = levelColors(useThemeColors())[level];
  return (
    <span
      className="inline-flex items-center gap-2 px-2 py-0 rounded text-xs font-semibold"
      style={{ color, backgroundColor: `${color}22` }}
    >
      {LEVEL_LABELS[level]}
    </span>
  );
}

function TrendIndicator({ trend }: { trend: Risk['trend'] }) {
  if (trend === 'INCREASING') return <span className="text-danger text-xs">↑ Increasing</span>;
  if (trend === 'DECREASING') return <span className="text-ok text-xs">↓ Decreasing</span>;
  if (trend === 'NEW') return <span className="text-ink-500 text-xs">● New</span>;
  return <span className="text-ink-500 text-xs">→ Stable</span>;
}

export function RiskIntelligenceSection({ projectId }: { projectId: string }) {
  const themeColors = useThemeColors();
  const MATRIX_LEVEL_COLORS = matrixLevelColors(themeColors);
  const queryClient = useQueryClient();
  const [detailRiskId, setDetailRiskId] = useState<string | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState<string | undefined>(undefined);
  const [filters, setFilters] = useState<RegisterFilters>(DEFAULT_REGISTER_FILTERS);
  const [movementDays, setMovementDays] = useState<7 | 14 | 30>(7);
  const [selectedRiskIds, setSelectedRiskIds] = useState<Set<string>>(new Set());
  const registerRef = useRef<HTMLDivElement>(null);

  const invalidateAll = () => {
    ['risk-summary', 'risk-top', 'risk-emerging', 'risk-by-discipline', 'risk-clusters', 'risk-data-availability', 'risk-register', 'risk-discrepancies', 'risk-heatmap', 'risk-movement']
      .forEach((key) => queryClient.invalidateQueries({ queryKey: [key, projectId] }));
  };

  const bulkDeleteRisksMutation = useMutation({
    mutationFn: () => bulkDeleteRisks(projectId, [...selectedRiskIds]),
    onSuccess: () => { invalidateAll(); setSelectedRiskIds(new Set()); },
  });

  const summaryQuery = useQuery({ queryKey: ['risk-summary', projectId], queryFn: () => getRiskSummary(projectId) });
  const topQuery = useQuery({ queryKey: ['risk-top', projectId], queryFn: () => getTopRisks(projectId, 5) });
  const emergingQuery = useQuery({ queryKey: ['risk-emerging', projectId], queryFn: () => getEmergingRisks(projectId, 5) });
  const byDisciplineQuery = useQuery({ queryKey: ['risk-by-discipline', projectId], queryFn: () => getRiskByDiscipline(projectId) });
  const clustersQuery = useQuery({ queryKey: ['risk-clusters', projectId], queryFn: () => getRiskClusters(projectId) });
  const dataAvailabilityQuery = useQuery({ queryKey: ['risk-data-availability', projectId], queryFn: () => getRiskDataAvailability(projectId) });
  const registerQuery = useQuery({ queryKey: ['risk-register', projectId], queryFn: () => listRisks(projectId) });
  const discrepanciesQuery = useQuery({ queryKey: ['risk-discrepancies', projectId], queryFn: () => getMatrixDiscrepancies(projectId) });
  const heatmapQuery = useQuery({ queryKey: ['risk-heatmap', projectId], queryFn: () => getRiskHeatmap(projectId) });
  const movementQuery = useQuery({ queryKey: ['risk-movement', projectId, movementDays], queryFn: () => getRiskMovement(projectId, movementDays) });
  const membersQuery = useQuery({ queryKey: ['members', projectId], queryFn: () => getMembers(projectId) });

  const recalcMutation = useMutation({
    mutationFn: () => recalculateRisk(projectId),
    onSuccess: invalidateAll,
  });

  const aiBriefingMutation = useMutation({ mutationFn: () => getAiBriefing(projectId) });

  const projectQuery = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(projectId) });

  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  async function handleDownloadPdf() {
    setPdfError('');
    setPdfDownloading(true);
    try {
      // If the user already generated an AI briefing on this page, it's
      // passed through verbatim; the PDF never triggers its own AI call
      // and can never show a different narrative than what's on screen.
      const briefingText = aiBriefingMutation.data && 'narrative' in aiBriefingMutation.data
        ? aiBriefingMutation.data.narrative
        : undefined;
      const date = new Date().toISOString().slice(0, 10);
      const filename = `${projectQuery.data?.code ?? projectId}-risk-report-${date}.pdf`;
      await downloadRiskPdf(projectId, filename, briefingText);
    } catch (err) {
      setPdfError(apiErrorMessage(err));
    } finally {
      setPdfDownloading(false);
    }
  }

  const summary = summaryQuery.data;
  const availability = dataAvailabilityQuery.data;
  const hasAnyData = availability && (
    availability.rfisAvailable + availability.issuesAvailable + availability.snagItemsAvailable + availability.qaInspectionsAvailable
    + availability.qaqcRecordsAvailable + availability.drawingsAvailable + availability.submittalsAvailable
  ) > 0;

  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const ownerNames = useMemo(() => ownerNameMap(members), [members]);

  const allRisks = useMemo(() => registerQuery.data ?? [], [registerQuery.data]);
  const openRisks = useMemo(() => allRisks.filter((r) => isOpenRiskStatus(r.status)), [allRisks]);
  const unassignedCount = useMemo(() => openRisks.filter((r) => !r.ownerId).length, [openRisks]);
  const mitigatedCount = useMemo(() => allRisks.filter((r) => r.status === 'RESOLVED' || r.status === 'CLOSED').length, [allRisks]);
  const mitigationRatePct = allRisks.length > 0 ? Math.round((mitigatedCount / allRisks.length) * 100) : null;

  const lastUpdated = allRisks.reduce<string | undefined>((latest, r) => (
    !latest || new Date(r.lastCalculatedAt) > new Date(latest) ? r.lastCalculatedAt : latest
  ), undefined);

  function openRisk(riskId: string) {
    setDetailRiskId(riskId);
  }

  function applyFiltersAndScroll(next: RegisterFilters) {
    setFilters(next);
    requestAnimationFrame(() => registerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  return (
    <section className="space-y-6">
      {/* Page actions as quiet pills above the hero, the way the reference
          dashboard parks its controls in the top bar. */}
      <div className="flex items-center justify-end flex-wrap gap-2">
        <button onClick={() => setGraphOpen(true)} className="btn-secondary !rounded-full">View risk graph</button>
        <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={pdfDownloading || !hasAnyData} className="btn-secondary !rounded-full">
          {pdfDownloading ? 'Preparing…' : 'Export report'}
        </AnimatedButton>
        <button onClick={() => recalcMutation.mutate()} disabled={recalcMutation.isPending} className="btn-primary !rounded-full">
          {recalcMutation.isPending ? 'Analyzing…' : 'Refresh'}
        </button>
      </div>

      {recalcMutation.isError && <p className="field-error">{apiErrorMessage(recalcMutation.error)}</p>}
      {pdfError && <p className="field-error">{pdfError}</p>}

      {!hasAnyData && !dataAvailabilityQuery.isLoading && (
        <div className="panel p-8 text-center space-y-2">
          <p className="text-sm text-ink-300">Risk intelligence is building.</p>
          <p className="text-xs text-ink-500">
            No RFIs, Issues, Snag items, QA inspections, NCRs, Drawings, or Submittals were found yet on this project. Connect project data to begin generating risk intelligence.
          </p>
        </div>
      )}

      {summary && hasAnyData && (() => {
        const bySeverity = (level: RiskLevel) => openRisks.filter((r) => r.level === level).length;
        const statusGroup = (statuses: RiskStatus[]) => allRisks.filter((r) => statuses.includes(r.status)).length;
        const disciplineRows = [...(byDisciplineQuery.data ?? [])]
          .sort((a, b) => b.count - a.count)
          .slice(0, 8)
          .map((d) => {
            const label = disciplineLabel(d.discipline);
            return { key: d.discipline ?? 'UNSPECIFIED', label, short: label.length > 5 ? label.slice(0, 3) : label, value: d.count };
          });
        const attention = openRisks
          .filter((r) => r.status !== 'ACCEPTED')
          .map((r) => ({ r, rank: attentionRank(r) }))
          .filter((x) => x.rank <= 4)
          .sort((a, b) => a.rank - b.rank || b.r.score - a.r.score)
          .map((x) => x.r);
        const glyphFor = (level: RiskLevel) => (level === 'CRITICAL' ? 'alert' : level === 'HIGH' ? 'flag' : 'shield') as 'alert' | 'flag' | 'shield';

        return (
          <>
            <DashHero
              eyebrow={<>Risk intelligence · updated {timeAgo(lastUpdated)}</>}
              title={projectQuery.data?.name ?? 'Project risk'}
              aside={
                <>
                  <BigStat
                    value={openRisks.length} label="Open risks" icon={<Glyph name="stack" />}
                    onClick={() => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, activeOnly: true })} actionLabel="Show in the register"
                  />
                  <BigStat
                    value={Number(summary.criticalCount) + Number(summary.highCount)} label="Critical or high" icon={<Glyph name="alert" />}
                    onClick={() => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, levels: ['CRITICAL', 'HIGH'] })} actionLabel="Show in the register"
                  />
                  <BigStat
                    value={summary.overdueCount} label="Overdue" icon={<Glyph name="clock" />}
                    onClick={() => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, overdueOnly: true })} actionLabel="Show in the register"
                  />
                  <BigStat
                    value={unassignedCount} label="Without owner" icon={<Glyph name="user" />}
                    onClick={() => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, owner: 'UNASSIGNED' })} actionLabel="Show in the register"
                  />
                </>
              }
            >
              <SegmentBar
                label="Open risks by severity"
                segments={[
                  { key: 'CRITICAL', label: 'Critical', value: bySeverity('CRITICAL'), style: 'noir' },
                  { key: 'HIGH', label: 'High', value: bySeverity('HIGH'), style: 'sun' },
                  { key: 'MODERATE', label: 'Moderate', value: bySeverity('MODERATE'), style: 'stripes' },
                  { key: 'LOW', label: 'Low', value: bySeverity('LOW'), style: 'outline' },
                ]}
              />
            </DashHero>

            {availability && (
              <p className="text-xs text-ink-500 flex flex-wrap gap-x-6 gap-y-2">
                <span>RFIs {availability.rfisAvailable}</span>
                <span>Issues {availability.issuesAvailable}</span>
                <span>Snag items {availability.snagItemsAvailable}</span>
                <span>QA inspections {availability.qaInspectionsAvailable}</span>
                <span>NCRs {availability.qaqcRecordsAvailable}</span>
                <span>Drawings {availability.drawingsAvailable}</span>
                <span>Submittals {availability.submittalsAvailable}</span>
                {/* Data sources that aren't connected say nothing a reader
                    can act on, so only connected ones are listed. */}
                {connected(availability.bimElementRelationships) && <span>BIM relationships: {availability.bimElementRelationships}</span>}
                {connected(availability.programmeData) && <span className="max-w-measure">Programme data: {availability.programmeData}</span>}
                {connected(availability.procurementData) && <span className="max-w-measure">Procurement data: {availability.procurementData}</span>}
              </p>
            )}

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <DashCard title="Risk index" onOpen={() => setGraphOpen(true)} openLabel="Open the risk graph">
                <RadialGauge value={summary.overallScore} label="Project risk index" caption={LEVEL_LABELS[summary.overallLevel]} />
                <p className="text-xs text-ink-500 text-center mt-4">
                  {summary.overallScoreTrendPct === null
                    ? 'No trend yet'
                    : `${summary.overallScoreTrendPct > 0 ? 'Up' : 'Down'} ${Math.abs(summary.overallScoreTrendPct)}% over 7 days`}
                </p>
              </DashCard>

              <DashCard title="By discipline">
                <ColumnBars
                  title="Open risks by discipline"
                  unit="open risks"
                  data={disciplineRows}
                  focalKey={disciplineRows[0]?.key}
                  onSelect={(d) => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, discipline: d, activeOnly: true })}
                  selectLabel="Filter the register to"
                />
              </DashCard>

              <DashCard
                title="Mitigation"
                aside={<span className="text-4xl font-display font-bold tabular-nums text-ink-100">{mitigationRatePct ?? 0}%</span>}
              >
                <p className="text-xs text-ink-500 -mt-2">of all risks resolved or closed</p>
                <div className="mt-auto pt-6 space-y-6">
                  <SegmentBar
                    label="All risks by status"
                    segments={[
                      { key: 'open', label: 'Open', value: statusGroup(['DETECTED', 'ACTIVE', 'ESCALATED']), style: 'sun' },
                      { key: 'mitigating', label: 'Mitigating', value: statusGroup(['MITIGATION_IN_PROGRESS', 'MONITORING', 'ACCEPTED']), style: 'noir' },
                      { key: 'resolved', label: 'Resolved', value: statusGroup(['RESOLVED', 'CLOSED']), style: 'outline' },
                    ]}
                  />
                  <button
                    onClick={() => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, statuses: ['RESOLVED', 'CLOSED'] })}
                    className="text-xs text-ink-300 hover:text-ink-100 underline underline-offset-2"
                  >
                    Show resolved risks
                  </button>
                </div>
              </DashCard>

              <DashCard
                tone="noir"
                title="Requires attention"
                aside={<span className="text-4xl font-display font-bold tabular-nums text-on-noir">{attention.length}/{openRisks.length}</span>}
                className="xl:row-span-2"
              >
                <NoirList
                  empty="Nothing needs attention right now."
                  items={attention.slice(0, 7).map((r) => {
                    const { subject, source } = splitRiskTitle(r.title);
                    return {
                    key: r.id,
                    title: subject,
                    meta: `${source ?? riskRef(r)} · ${isOverdue(r) ? `overdue, ${formatDueDate(r.dueDate)}` : r.ownerId ? (ownerNames.get(r.ownerId) ?? 'Owned') : 'No owner'}`,
                    icon: <Glyph name={glyphFor(r.level)} />,
                    state: isOverdue(r) || r.level === 'CRITICAL' ? 'flag' : 'idle',
                    onClick: () => openRisk(r.id),
                    };
                  })}
                />
              </DashCard>

              <div className="space-y-4">
                {summary.totalOpenRisks > 0 && (
                  <DashCard title="Summary">
                    <p className="text-sm text-ink-300 leading-relaxed">
                      {buildBriefing(summary, topQuery.data ?? [], clustersQuery.data ?? [])}
                    </p>
                  </DashCard>
                )}

                {summary.totalOpenRisks > 0 && (
                  <DashCard
                    title="AI briefing"
                    aside={
                      <button onClick={() => aiBriefingMutation.mutate()} disabled={aiBriefingMutation.isPending} className="btn-secondary">
                        {aiBriefingMutation.isPending ? 'Generating…' : aiBriefingMutation.data ? 'Regenerate' : 'Generate'}
                      </button>
                    }
                  >
                    {aiBriefingMutation.isError && <p className="field-error">{apiErrorMessage(aiBriefingMutation.error)}</p>}
                    {aiBriefingMutation.data && 'unavailable' in aiBriefingMutation.data && (
                      <p className="text-sm text-ink-500 italic">{aiBriefingMutation.data.reason}</p>
                    )}
                    {aiBriefingMutation.data && 'narrative' in aiBriefingMutation.data && (
                      <p className="text-sm text-ink-300 leading-relaxed">{aiBriefingMutation.data.narrative}</p>
                    )}
                    {!aiBriefingMutation.data && !aiBriefingMutation.isPending && (
                      <p className="text-xs text-ink-500">An AI-written narrative of the summary, generated on request.</p>
                    )}
                  </DashCard>
                )}

                {(discrepanciesQuery.data?.length ?? 0) > 0 && (
                  <DashCard title={`Discrepancies (${discrepanciesQuery.data!.length})`}>
                    <div className="divide-y divide-base-700/60 -mx-2">
                      {(discrepanciesQuery.data ?? []).map(({ risk: r, discrepancy }) => (
                        <button key={r.id} onClick={() => openRisk(r.id)} className="w-full text-left px-2 py-2 rounded-xl hover:bg-base-700/60 transition-colors">
                          <span className="block text-sm text-ink-100">{r.title}</span>
                          <span className="block text-xs text-ink-500">
                            Human <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[r.humanLevel!] }}>{MATRIX_LEVEL_LABELS[r.humanLevel!]}</span>
                            {' '}vs AI <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[r.aiLevel!] }}>{MATRIX_LEVEL_LABELS[r.aiLevel!]}</span>
                            {' '}({discrepancy.levelGap} apart)
                          </span>
                        </button>
                      ))}
                    </div>
                  </DashCard>
                )}
              </div>

              <div className="md:col-span-2 xl:col-span-2">
                {heatmapQuery.data?.some((c) => c.count > 0) ? (
                  <RiskHeatmap
                    cells={heatmapQuery.data!}
                    risks={allRisks}
                    onSelectRisk={openRisk}
                    onFilterCell={(riskIds, label) => applyFiltersAndScroll({ ...DEFAULT_REGISTER_FILTERS, cellRiskIds: riskIds, cellLabel: label })}
                  />
                ) : (
                  <div className="panel p-6 h-full text-sm text-ink-500">No open risks have a probability and impact assessment yet.</div>
                )}
              </div>
            </div>

            {/* Risk Movement (brief Phase 3): emerged/worsened/improved/
                unresolved during a selectable window, from real snapshot
                history. */}
            <MobileFold
              title="Risk movement"
              summary={movementQuery.data ? `Last ${movementDays} days: ${movementQuery.data.emerged.length} new, ${movementQuery.data.worsened.length} worse` : undefined}
            >
              <RiskMovementSection
                movement={movementQuery.data}
                isLoading={movementQuery.isLoading}
                days={movementDays}
                onDaysChange={setMovementDays}
                onSelectRisk={openRisk}
              />
            </MobileFold>
          </>
        );
      })()}

      {summary && hasAnyData && (
        <>
          {/* Top Management Risks */}
          {(topQuery.data?.length ?? 0) > 0 && (
            <MobileFold title="Top management risks" summary={`${topQuery.data!.length} risks to raise with management`}>
            <div className="space-y-2">
              <SectionHeader title="Top management risks" size="sm" />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(topQuery.data ?? []).map((r) => (
                  <button key={r.id} onClick={() => openRisk(r.id)} className="panel tick-frame p-4 text-left hover:bg-base-700 transition-colors space-y-2">
                    <div className="flex items-center justify-between">
                      <LevelBadge level={r.level} />
                      <span className="text-lg font-semibold tabular-nums text-ink-100">{r.score}</span>
                    </div>
                    <div className="text-sm text-ink-100 font-medium max-w-measure">{r.title}</div>
                    <TrendIndicator trend={r.trend} />
                    {r.recommendedAction && (
                      <p className="text-xs text-ink-500">Recommended: {r.recommendedAction}</p>
                    )}
                  </button>
                ))}
              </div>
            </div>
            </MobileFold>
          )}

          {/* Emerging Risks */}
          {(emergingQuery.data?.length ?? 0) > 0 && (
            <MobileFold title="Emerging risks" summary={`${emergingQuery.data!.length} new or rising`}>
            <div className="space-y-2">
              <SectionHeader title="Emerging risks" size="sm" />
              <div className="panel tick-frame divide-y divide-base-700/60">
                {(emergingQuery.data ?? []).map((r) => (
                  <button key={r.id} onClick={() => openRisk(r.id)} className="w-full flex items-center justify-between px-4 py-4 text-left hover:bg-base-700 transition-colors">
                    <div>
                      <div className="text-sm text-ink-100">{r.title}</div>
                      <div className="text-xs text-ink-500 mt-0">{r.explanation}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-4">
                      <span className="text-sm tabular-nums text-ink-300">{r.score}</span>
                      <TrendIndicator trend={r.trend} />
                    </div>
                  </button>
                ))}
              </div>
            </div>
            </MobileFold>
          )}

          {/* Risk Clusters */}
          {(clustersQuery.data?.length ?? 0) > 0 && (
            <MobileFold title="Risk by location" summary={`${clustersQuery.data!.length} locations`}>
            <div className="space-y-2">
              <SectionHeader title="Risk concentration by location" size="sm" />
              <div className="panel tick-frame divide-y divide-base-700/60">
                {(clustersQuery.data ?? []).map((c) => (
                  <div key={c.location} className="flex items-center justify-between px-4 py-2 text-sm">
                    <span className="text-ink-100">{c.location}</span>
                    <span className="text-ink-500">{c.connectedRiskCount} connected risk(s) · avg score {c.averageScore}</span>
                  </div>
                ))}
              </div>
            </div>
            </MobileFold>
          )}

          {/* Risk Register: the primary working area (brief section 4E) */}
          <div ref={registerRef}>
            {selectedRiskIds.size > 0 && (
              <div className="flex items-center gap-2 tick-frame panel px-4 py-2 mb-4">
                <span className="text-sm font-medium">{selectedRiskIds.size} selected</span>
                <AnimatedButton animation={aTrash} interaction="hover"
                  onClick={async () => { if (await confirmDialog(`Delete ${selectedRiskIds.size} risk(s) and their entire graph/evidence trails? This cannot be undone.`)) bulkDeleteRisksMutation.mutate(); }}
                  disabled={bulkDeleteRisksMutation.isPending}
                  className="btn-danger !px-4 !py-2 text-sm ml-auto"
                >
                  {bulkDeleteRisksMutation.isPending ? 'Deleting…' : 'Delete selected'}
                </AnimatedButton>
                {bulkDeleteRisksMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteRisksMutation.error)}</span>}
              </div>
            )}
            <RiskRegisterTable
              risks={allRisks}
              members={members}
              ownerNames={ownerNames}
              filters={filters}
              onFiltersChange={setFilters}
              onSelectRisk={openRisk}
              selectedIds={selectedRiskIds}
              onToggleSelect={(id) => setSelectedRiskIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id); else next.add(id);
                return next;
              })}
              onToggleSelectAll={(ids) => setSelectedRiskIds((prev) => {
                const allIn = ids.every((id) => prev.has(id));
                if (allIn) return new Set([...prev].filter((id) => !ids.includes(id)));
                return new Set([...prev, ...ids]);
              })}
            />
          </div>
        </>
      )}

      {detailRiskId && (
        <RiskDetailDrawer
          projectId={projectId}
          riskId={detailRiskId}
          members={members}
          onClose={() => setDetailRiskId(null)}
          onChanged={invalidateAll}
          onViewGraph={(rootNodeId) => { setGraphFocusNodeId(rootNodeId); setGraphOpen(true); setDetailRiskId(null); }}
        />
      )}

      {graphOpen && (
        <RiskGraphView projectId={projectId} initialRootNodeId={graphFocusNodeId} onClose={() => { setGraphOpen(false); setGraphFocusNodeId(undefined); }} />
      )}
    </section>
  );
}

function buildBriefing(summary: ReturnType<typeof getRiskSummary> extends Promise<infer T> ? T : never, topRisks: Risk[], clusters: { location: string; connectedRiskCount: number }[]): string {
  const parts: string[] = [];
  parts.push(`Overall project risk is currently ${summary.overallScore}/100 (${LEVEL_LABELS[summary.overallLevel].toLowerCase()}).`);
  if (summary.overallScoreTrendPct !== null) {
    parts.push(`This is ${summary.overallScoreTrendPct > 0 ? 'up' : 'down'} ${Math.abs(summary.overallScoreTrendPct)}% over the last 7 days.`);
  }
  if (summary.criticalCount > 0) {
    parts.push(`${summary.criticalCount} critical risk${summary.criticalCount === 1 ? '' : 's'} require${summary.criticalCount === 1 ? 's' : ''} management attention.`);
  }
  if (topRisks[0]) {
    parts.push(`The highest-scoring risk is "${topRisks[0].title}" (${topRisks[0].score}/100).`);
  }
  if (clusters[0]) {
    parts.push(`The highest concentration of connected risk is currently at ${clusters[0].location} (${clusters[0].connectedRiskCount} connected items).`);
  }
  if (summary.overdueCount > 0) {
    parts.push(`${summary.overdueCount} risk-linked item${summary.overdueCount === 1 ? ' is' : 's are'} already overdue.`);
  }
  return parts.join(' ');
}

function RiskDetailDrawer({ projectId, riskId, members, onClose, onChanged, onViewGraph }: {
  projectId: string; riskId: string; members: ProjectMember[];
  onClose: () => void; onChanged: () => void; onViewGraph: (rootNodeId: string) => void;
}) {
  const themeColors = useThemeColors();
  const LEVEL_COLORS = levelColors(themeColors);
  const TOOLTIP_STYLE = tooltipStyle(themeColors);
  const queryClient = useQueryClient();
  const riskQuery = useQuery({ queryKey: ['risk-detail', projectId, riskId], queryFn: () => getRisk(projectId, riskId) });
  const chainQuery = useQuery({ queryKey: ['risk-chain', riskId], queryFn: () => getRiskChain(projectId, riskId) });
  const evidenceQuery = useQuery({ queryKey: ['risk-evidence', riskId], queryFn: () => getRiskEvidence(projectId, riskId) });
  const historyQuery = useQuery({ queryKey: ['risk-history', riskId], queryFn: () => getRiskHistory(projectId, riskId) });

  const [overrideScore, setOverrideScore] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['risk-detail', projectId, riskId] });
    onChanged();
  };

  const overrideMutation = useMutation({
    mutationFn: () => overrideRisk(projectId, riskId, { score: overrideScore ? Number(overrideScore) : undefined, reason: overrideReason }),
    onSuccess: () => { invalidate(); setOverrideScore(''); setOverrideReason(''); },
  });
  const clearOverrideMutation = useMutation({ mutationFn: () => clearRiskOverride(projectId, riskId), onSuccess: invalidate });
  const statusMutation = useMutation({ mutationFn: (status: RiskStatus) => setRiskStatus(projectId, riskId, status), onSuccess: invalidate });
  const aiExplanationMutation = useMutation({ mutationFn: () => getAiExplanation(projectId, riskId) });
  const ownerMutation = useMutation({ mutationFn: (ownerId: string | null) => assignRiskOwner(projectId, riskId, ownerId), onSuccess: invalidate });
  const dueDateMutation = useMutation({ mutationFn: (dueDate: string | null) => setRiskDueDate(projectId, riskId, dueDate), onSuccess: invalidate });
  const deleteMutation = useMutation({
    mutationFn: () => deleteRisk(projectId, riskId),
    onSuccess: () => { onChanged(); onClose(); },
  });

  const risk = riskQuery.data;
  const tone = risk ? dueDateTone(risk) : 'none';

  return (
    <Modal open onClose={onClose} title={risk?.title ?? 'Risk detail'} wide>
      {!risk ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-4 flex-wrap">
            <div>
              <div className="text-3xl font-semibold tabular-nums" style={{ color: LEVEL_COLORS[risk.level] }}>{risk.score}</div>
              <div className="text-xs text-ink-500">out of 100</div>
            </div>
            <LevelBadge level={risk.level} />
            <TrendIndicator trend={risk.trend} />
            <span className="text-xs text-ink-500">Confidence: {risk.confidenceLevel}</span>
            {risk.overrideScore !== undefined && risk.overrideScore !== null && (
              <span className="text-xs text-warn">User override active (automated: {risk.automatedScore})</span>
            )}
          </div>

          {risk.confidenceReason && (
            <p className="text-xs text-ink-500">Data-driven project risk assessment. Confidence reason: {risk.confidenceReason}</p>
          )}

          {/* Owner & due date: the two fields the KPI strip, Attention
              panel and Register all read; editable right here so assigning
              an owner or a deadline doesn't require a separate screen. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="panel p-4">
              <div className="field-label !mb-2">Owner</div>
              <Listbox aria-label="Risk owner"
                value={risk.ownerId ?? ''}
                onChange={(e) => ownerMutation.mutate(e.target.value || null)}
                disabled={ownerMutation.isPending}
                className="field-input !py-2 text-xs"
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                ))}
              </Listbox>
            </div>
            <div className="panel p-4">
              <div className="flex items-center justify-between !mb-2">
                <div className="field-label !mb-0">Due date</div>
                {tone === 'overdue' && <span className="text-xs font-semibold text-danger">Overdue</span>}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dueDateInput || (risk.dueDate ? risk.dueDate.slice(0, 10) : '')}
                  onChange={(e) => setDueDateInput(e.target.value)}
                  className="field-input !py-2 text-xs flex-1"
                />
                <button
                  onClick={() => dueDateMutation.mutate(dueDateInput ? new Date(dueDateInput).toISOString() : null)}
                  disabled={dueDateMutation.isPending}
                  className="btn-secondary !px-2 !py-2 shrink-0"
                >
                  Save
                </button>
                {risk.dueDate && (
                  <button onClick={() => { setDueDateInput(''); dueDateMutation.mutate(null); }} disabled={dueDateMutation.isPending} className="btn-ghost !px-2 !py-2 shrink-0">
                    Clear
                  </button>
                )}
              </div>
              {risk.dueDate && <p className="text-xs text-ink-500 mt-2">Currently {formatDueDate(risk.dueDate)}</p>}
            </div>
          </div>

          {risk.explanation && (
            <div>
              <div className="field-label !mb-2">Why is this a risk?</div>
              <p className="text-sm text-ink-300">{risk.explanation}</p>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between !mb-2">
              <div className="field-label !mb-0">AI explanation</div>
              <button onClick={() => aiExplanationMutation.mutate()} disabled={aiExplanationMutation.isPending} className="btn-secondary !px-2 !py-2 ">
                {aiExplanationMutation.isPending ? 'Generating…' : aiExplanationMutation.data ? 'Regenerate' : 'Generate'}
              </button>
            </div>
            {aiExplanationMutation.isError && <p className="field-error">{apiErrorMessage(aiExplanationMutation.error)}</p>}
            {aiExplanationMutation.data && 'unavailable' in aiExplanationMutation.data && (
              <p className="text-sm text-ink-500 italic">{aiExplanationMutation.data.reason}</p>
            )}
            {aiExplanationMutation.data && 'narrative' in aiExplanationMutation.data && (
              <p className="text-sm text-ink-300">{aiExplanationMutation.data.narrative}</p>
            )}
            {!aiExplanationMutation.data && !aiExplanationMutation.isPending && (
              <p className="text-xs text-ink-500">Generate an AI-polished explanation, grounded in the same factors and evidence shown here.</p>
            )}
          </div>

          <div>
            <div className="field-label !mb-2">Risk factors</div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(['probability', 'impact', 'exposure', 'dependency', 'urgency', 'recurrence'] as const).map((factor) => (
                <div key={factor} className="panel p-2 text-center">
                  <div className="text-xs text-ink-500 font-medium">{factor}</div>
                  <div className="text-sm font-semibold text-ink-100 tabular-nums">{risk[factor]}</div>
                </div>
              ))}
            </div>
          </div>

          {risk.recommendedAction && (
            <div>
              <div className="field-label !mb-2">Recommended action</div>
              <p className="text-sm text-ink-300">{risk.recommendedAction}</p>
            </div>
          )}

          <HumanAssessmentPanel projectId={projectId} risk={risk} onChanged={invalidate} />

          <button onClick={() => onViewGraph(risk.rootNodeId)} className="btn-secondary !px-2 !py-2 ">
            View in Risk Graph
          </button>

          {(chainQuery.data?.steps.length ?? 0) > 1 && (
            <div>
              <div className="field-label !mb-2">Risk chain</div>
              <div className="space-y-2">
                {(chainQuery.data?.steps ?? []).map((step, i) => (
                  <div key={step.nodeId} className="flex items-center gap-2 text-sm">
                    {i > 0 && <span className="text-ink-500">↓ {step.relationshipFromPrevious}{step.confidence !== null && step.confidence < 1 ? ` (inferred, ${Math.round((step.confidence ?? 0) * 100)}%)` : ''}</span>}
                    {i === 0 && <span className="text-ink-500 w-4" />}
                    <span className="text-ink-100">{step.label} <span className="text-ink-500 text-xs">({step.nodeType})</span></span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(evidenceQuery.data?.length ?? 0) > 0 && (
            <div>
              <div className="field-label !mb-2">Evidence</div>
              <ul className="space-y-2">
                {(evidenceQuery.data ?? []).map((e) => (
                  <li key={e.id} className="text-sm">
                    <EvidenceLink projectId={projectId} node={e.node} role={e.role} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="field-label !mb-2">Status</div>
            <div className="flex items-center gap-2 flex-wrap">
              {(Object.keys(STATUS_LABELS) as RiskStatus[]).map((s) => (
                <button
                  key={s} onClick={() => statusMutation.mutate(s)} disabled={statusMutation.isPending}
                  className={`btn-secondary !px-2 !py-2 ${risk.status === s ? '!bg-blueprint/20 !text-blueprint' : ''}`}
                >
                  {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label !mb-2">Override</div>
            {risk.overrideScore !== undefined && risk.overrideScore !== null ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-500">Override reason: {risk.overrideReason}</span>
                <button onClick={() => clearOverrideMutation.mutate()} className="btn-secondary !px-2 !py-2 ">Clear override</button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <input type="number" min={0} max={100} placeholder="Score" value={overrideScore} onChange={(e) => setOverrideScore(e.target.value)} className="field-input w-24 !py-2 text-xs" />
                <input type="text" placeholder="Reason (required)" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className="field-input flex-1 !py-2 text-xs" />
                <button
                  onClick={() => overrideMutation.mutate()}
                  disabled={overrideMutation.isPending || overrideReason.length < 3}
                  className="btn-secondary !px-2 !py-2 "
                >
                  Apply override
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="field-label !mb-2 !text-danger">Danger zone</div>
            <AnimatedButton animation={aTrash} interaction="hover"
              onClick={async () => { if (await confirmDialog('Delete this risk and its entire graph/evidence trail? This cannot be undone.')) deleteMutation.mutate(); }}
              disabled={deleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm"
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete risk'}
            </AnimatedButton>
            {deleteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(deleteMutation.error)}</p>}
          </div>

          {(historyQuery.data?.length ?? 0) > 1 && (
            <div>
              <div className="field-label !mb-2">History</div>
              <div style={{ width: '100%', height: 120 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={historyQuery.data}>
                    <XAxis dataKey="snapshotAt" tick={{ fill: themeColors['ink-500'], fontSize: 9 }} tickFormatter={(v) => new Date(v).toLocaleDateString()} />
                    <YAxis tick={{ fill: themeColors['ink-500'], fontSize: 10 }} domain={[0, 100]} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="score" fill={themeColors.blueprint} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// Progressive-disclosure Human Risk Assessment: Probability x Impact (brief
// sections 3-6, 42-43). A separate component (not inline in its callers)
// purely so its form state initializes from `risk`'s already-loaded values
// via plain useState lazy init; no useEffect sync needed, since the
// RiskDetailDrawer usage never mounts this before `risk` exists (see its
// own !risk guard). `risk` is nullable here specifically for the inline
// Issue/RFI/Snag widget (InlineRiskAssessment below): an item the automated
// engine hasn't flagged yet has no Risk row at all, but a human must still
// be able to record an assessment; nodeType/entityId are required in
// that case so the mutation can bootstrap one (setHumanAssessmentByEntity).
export function HumanAssessmentPanel({ projectId, risk, nodeType, entityId, onChanged }: {
  projectId: string;
  risk: (Risk & { discrepancy: RiskMatrixDiscrepancy | null }) | null;
  nodeType?: string; entityId?: string;
  onChanged: () => void;
}) {
  const MATRIX_LEVEL_COLORS = matrixLevelColors(useThemeColors());
  const [probability, setProbability] = useState(String(risk?.humanProbability ?? ''));
  const [impact, setImpact] = useState(String(risk?.humanImpact ?? ''));
  const [primaryDriver, setPrimaryDriver] = useState<RiskDriver | ''>(risk?.primaryDriver ?? '');
  const [secondaryDriver, setSecondaryDriver] = useState<RiskDriver | ''>(risk?.secondaryDriver ?? '');
  const [expanded, setExpanded] = useState(risk?.humanScore == null);

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        probability: Number(probability), impact: Number(impact),
        primaryDriver: primaryDriver as RiskDriver, secondaryDriver: secondaryDriver || null,
      };
      return risk
        ? setHumanAssessment(projectId, risk.id, input)
        : setHumanAssessmentByEntity(projectId, nodeType!, entityId!, input);
    },
    onSuccess: () => { onChanged(); setExpanded(false); },
  });

  const acceptAiMutation = useMutation({
    mutationFn: () => setMatrixOverride(projectId, risk!.id, { decision: 'ACCEPT_AI' }),
    onSuccess: onChanged,
  });
  const keepHumanMutation = useMutation({
    mutationFn: () => setMatrixOverride(projectId, risk!.id, { decision: 'KEEP_HUMAN' }),
    onSuccess: onChanged,
  });

  const showDiscrepancyBanner = Boolean(risk?.discrepancy?.hasDiscrepancy && !risk.discrepancy.reviewed);

  // Client-side preview only, purely for immediate feedback while picking
  // values; the actually-persisted score/level always comes back from
  // the server response (see risk.humanScore/humanLevel above), never
  // computed here and trusted as the real answer.
  const previewScore = probability && impact ? Number(probability) * Number(impact) : null;
  const canSave = Boolean(probability && impact && primaryDriver);

  return (
    <div>
      <div className="flex items-center justify-between !mb-2">
        <div className="field-label !mb-0">Human Risk Assessment (Probability × Impact)</div>
        {risk?.humanScore != null && (
          <button onClick={() => setExpanded((v) => !v)} className="text-xs text-blueprint hover:underline">
            {expanded ? 'Collapse' : 'Edit'}
          </button>
        )}
      </div>

      {showDiscrepancyBanner && risk && (
        <div className="panel p-4 mb-2 border border-warn/40 bg-warn/5 space-y-2">
          <p className="text-xs text-ink-100">
            <span className="font-semibold">Human and AI disagree:</span> human assessment is{' '}
            <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!] }}>{MATRIX_LEVEL_LABELS[risk.humanLevel!]}</span>, AI score is{' '}
            <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.aiLevel!] }}>{MATRIX_LEVEL_LABELS[risk.aiLevel!]}</span>
            {' '}({risk.discrepancy!.levelGap} level{risk.discrepancy!.levelGap === 1 ? '' : 's'} apart).
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => keepHumanMutation.mutate()} disabled={keepHumanMutation.isPending} className="btn-secondary !px-2 !py-2 ">
              Keep Human Assessment
            </button>
            <button onClick={() => acceptAiMutation.mutate()} disabled={acceptAiMutation.isPending} className="btn-secondary !px-2 !py-2 ">
              Accept AI Assessment
            </button>
            <button onClick={() => setExpanded(true)} className="btn-secondary !px-2 !py-2 ">
              Update Assessment
            </button>
          </div>
          {(acceptAiMutation.isError || keepHumanMutation.isError) && (
            <p className="field-error">{apiErrorMessage(acceptAiMutation.error ?? keepHumanMutation.error)}</p>
          )}
        </div>
      )}

      {risk?.matrixOverrideBy && risk.discrepancy?.hasDiscrepancy && (
        <p className="text-xs text-ink-500 mb-2">Discrepancy reviewed: {risk.matrixOverrideReason}</p>
      )}

      {risk?.humanScore != null && !expanded ? (
        <div className="flex items-center gap-4 flex-wrap text-sm">
          <span className="text-2xl font-semibold tabular-nums" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!] }}>{risk.humanScore}</span>
          <span className="text-xs text-ink-500">/ 25</span>
          <span className="px-2 py-0 rounded text-xs font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!], backgroundColor: `${MATRIX_LEVEL_COLORS[risk.humanLevel!]}22` }}>
            {MATRIX_LEVEL_LABELS[risk.humanLevel!]}
          </span>
          {risk.primaryDriver && <span className="text-xs text-ink-500">Driver: {RISK_DRIVER_LABELS[risk.primaryDriver]}{risk.secondaryDriver ? ` / ${RISK_DRIVER_LABELS[risk.secondaryDriver]}` : ''}</span>}
        </div>
      ) : (
        <div className="panel p-4 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Listbox aria-label="Probability" value={probability} onChange={(e) => setProbability(e.target.value)} className="field-input !py-2 text-xs">
              <option value="">Probability…</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{PROBABILITY_LABELS[n]}</option>)}
            </Listbox>
            <Listbox aria-label="Impact" value={impact} onChange={(e) => setImpact(e.target.value)} className="field-input !py-2 text-xs">
              <option value="">Impact…</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{IMPACT_LABELS[n]}</option>)}
            </Listbox>
            <Listbox aria-label="Primary driver" value={primaryDriver} onChange={(e) => setPrimaryDriver(e.target.value as RiskDriver)} className="field-input !py-2 text-xs">
              <option value="">Primary driver…</option>
              {RISK_DRIVERS.map((d) => <option key={d} value={d}>{RISK_DRIVER_LABELS[d]}</option>)}
            </Listbox>
            <Listbox aria-label="Secondary driver" value={secondaryDriver} onChange={(e) => setSecondaryDriver(e.target.value as RiskDriver)} className="field-input !py-2 text-xs">
              <option value="">Secondary driver (optional)…</option>
              {RISK_DRIVERS.map((d) => <option key={d} value={d}>{RISK_DRIVER_LABELS[d]}</option>)}
            </Listbox>
          </div>
          <div className="flex items-center gap-4">
            {previewScore !== null ? (
              <span className="text-sm text-ink-300">
                Risk Score <span className="font-semibold tabular-nums">{previewScore}</span> / 25
              </span>
            ) : (
              <span className="text-xs text-ink-500">Select probability and impact to see the score.</span>
            )}
            <button onClick={() => mutation.mutate()} disabled={!canSave || mutation.isPending} className="btn-primary !px-2 !py-2 ml-auto">
              {mutation.isPending ? 'Saving…' : 'Save assessment'}
            </button>
          </div>
          {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}
        </div>
      )}

      {risk?.aiScore != null ? (
        <p className="text-xs text-ink-500 mt-2">
          AI score: <span className="font-semibold">{risk.aiScore}/25</span> ({risk.aiLevel ? MATRIX_LEVEL_LABELS[risk.aiLevel] : '—'})
          {risk.aiConfidence != null && ` · Confidence: ${risk.aiConfidence}%`}
        </p>
      ) : !risk && (
        <p className="text-xs text-ink-500 mt-2">No automated risk signals detected for this item yet. Your assessment will still be recorded.</p>
      )}
    </div>
  );
}

/**
 * Wires HumanAssessmentPanel into an Issue/RFI/Snag detail view (brief
 * sections 42-43): looks up the Risk for this entity (if any exists yet)
 * and lets the panel itself handle both the "already has a Risk" case and
 * the "nothing detected yet, bootstrap on save" case.
 */
export function InlineRiskAssessment({ projectId, nodeType, entityId }: { projectId: string; nodeType: 'issue' | 'rfi' | 'snag_item' | 'submittal' | 'ncr'; entityId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ['risk-by-entity', projectId, nodeType, entityId];
  const riskQuery = useQuery({ queryKey, queryFn: () => getRiskByEntity(projectId, nodeType, entityId) });

  if (riskQuery.isLoading) return null;

  return (
    <HumanAssessmentPanel
      projectId={projectId}
      risk={riskQuery.data ?? null}
      nodeType={nodeType}
      entityId={entityId}
      onChanged={() => queryClient.invalidateQueries({ queryKey })}
    />
  );
}

const EVIDENCE_LINK_ROUTE: Record<string, (projectId: string) => string> = {
  rfi: (pid) => `/projects/${pid}/rfis`,
  issue: (pid) => `/projects/${pid}/issues`,
  snag_item: (pid) => `/projects/${pid}/snagging`,
  qa_inspection: (pid) => `/projects/${pid}/reports`,
  drawing: (pid) => `/projects/${pid}/drawings`,
  bim_element: (pid) => `/projects/${pid}/bim`,
  submittal: (pid) => `/projects/${pid}/submittals`,
  ncr: (pid) => `/projects/${pid}/qaqc/ncr`,
};

function EvidenceLink({ projectId, node, role }: { projectId: string; node?: { nodeType: string; label: string }; role: string }) {
  if (!node) return null;
  const route = EVIDENCE_LINK_ROUTE[node.nodeType];
  const roleLabel = role.replace(/_/g, ' ').toLowerCase();
  if (!route) {
    return <span className="text-ink-300">{node.label} <span className="text-ink-500 text-xs">({roleLabel})</span></span>;
  }
  return (
    <Link to={route(projectId)} className="text-blueprint hover:underline">
      {node.label} <span className="text-ink-500 text-xs">({roleLabel})</span>
    </Link>
  );
}
