import { AnimatedButton } from '../ui/AnimatedIcon';
import aDownload from 'react-useanimations/lib/download';
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { MobileFold } from '../ui/MobileFold';
import { RiskGraphView } from './RiskGraphView';
import { RiskMovementSection } from './RiskMovementSection';
import { DEFAULT_REGISTER_FILTERS, type RegisterFilters } from './riskDisplay';
import { apiErrorMessage } from '../../lib/api/client';
import { recalculateRisk, getAiBriefing, downloadRiskPdf, bulkDeleteRisks } from '../../lib/api/risk.api';
import { useRiskIntelligenceData } from './useRiskIntelligenceData';
import { RiskKpiHero } from './RiskKpiHero';
import { RiskDataSources } from './RiskDataSources';
import { RiskIndexCard } from './RiskIndexCard';
import { RiskTrendCard } from './RiskTrendCard';
import { RiskDisciplineCard } from './RiskDisciplineCard';
import { RiskMitigationCard } from './RiskMitigationCard';
import { RiskAttentionCard } from './RiskAttentionCard';
import { RiskNarrativePanel } from './RiskNarrativePanel';
import { MatrixDiscrepancyCard } from './MatrixDiscrepancyCard';
import { RiskHeatmapPanel } from './RiskHeatmapPanel';
import { EmergingRisks, RiskClusters, TopManagementRisks } from './RiskHighlightLists';
import { RiskRegisterPanel } from './RiskRegisterPanel';
import { RiskDetailDrawer } from './RiskDetailDrawer';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Re-exported so existing imports from this module keep working.
export { HumanAssessmentPanel, InlineRiskAssessment } from './HumanAssessmentPanel';

// The Risk dashboard. This section owns what its panels share (the register
// filters and selection, the open risk, the graph view and the movement
// window) and the page-level actions; each panel lives in its own file.
export function RiskIntelligenceSection({ projectId }: { projectId: string }) {
  const [detailRiskId, setDetailRiskId] = useState<string | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState<string | undefined>(undefined);
  const [filters, setFilters] = useState<RegisterFilters>(DEFAULT_REGISTER_FILTERS);
  const [movementDays, setMovementDays] = useState<7 | 14 | 30>(7);
  const [selectedRiskIds, setSelectedRiskIds] = useState<Set<string>>(new Set());
  const registerRef = useRef<HTMLDivElement>(null);

  const {
    invalidateAll,
    topQuery, emergingQuery, byDisciplineQuery, clustersQuery, dataAvailabilityQuery, discrepanciesQuery, heatmapQuery,
    movementQuery, projectQuery,
    summary, availability, hasAnyData,
    members, ownerNames, allRisks, openRisks, unassignedCount, mitigationRatePct, lastUpdated,
  } = useRiskIntelligenceData(projectId, movementDays);

  const can = useProjectAccess(projectId);
  const bulkDeleteRisksMutation = useMutation({
    mutationFn: () => bulkDeleteRisks(projectId, [...selectedRiskIds]),
    onSuccess: () => { invalidateAll(); setSelectedRiskIds(new Set()); },
  });

  const recalcMutation = useMutation({
    mutationFn: () => recalculateRisk(projectId),
    onSuccess: invalidateAll,
  });

  const aiBriefingMutation = useMutation({ mutationFn: () => getAiBriefing(projectId) });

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
        {can.riskExport && (
          <AnimatedButton animation={aDownload} onClick={handleDownloadPdf} disabled={pdfDownloading || !hasAnyData} className="btn-secondary !rounded-full">
            {pdfDownloading ? 'Preparing…' : 'Export report'}
          </AnimatedButton>
        )}
        {can.riskManage && (
          <button onClick={() => recalcMutation.mutate()} disabled={recalcMutation.isPending} className="btn-primary !rounded-full">
            {recalcMutation.isPending ? 'Analyzing…' : 'Refresh'}
          </button>
        )}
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

      {summary && hasAnyData && (
        <>
          <RiskKpiHero
            summary={summary}
            openRisks={openRisks}
            unassignedCount={unassignedCount}
            lastUpdated={lastUpdated}
            projectName={projectQuery.data?.name}
            onFilter={applyFiltersAndScroll}
          />

          {availability && <RiskDataSources availability={availability} />}

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <RiskIndexCard summary={summary} onOpenGraph={() => setGraphOpen(true)} />

            <RiskDisciplineCard byDiscipline={byDisciplineQuery.data} onFilter={applyFiltersAndScroll} />

            <RiskMitigationCard allRisks={allRisks} mitigationRatePct={mitigationRatePct} onFilter={applyFiltersAndScroll} />

            <RiskAttentionCard openRisks={openRisks} ownerNames={ownerNames} onSelectRisk={openRisk} />

            <div className="space-y-4">
              <RiskNarrativePanel
                summary={summary}
                topRisks={topQuery.data}
                clusters={clustersQuery.data}
                aiBriefingMutation={aiBriefingMutation}
              />

              {(discrepanciesQuery.data?.length ?? 0) > 0 && (
                <MatrixDiscrepancyCard discrepancies={discrepanciesQuery.data!} onSelectRisk={openRisk} />
              )}
            </div>

            <RiskHeatmapPanel cells={heatmapQuery.data} allRisks={allRisks} onSelectRisk={openRisk} onFilter={applyFiltersAndScroll} />

            <RiskTrendCard projectId={projectId} className="md:col-span-2" />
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
      )}

      {summary && hasAnyData && (
        <>
          {/* Top Management Risks */}
          {(topQuery.data?.length ?? 0) > 0 && <TopManagementRisks items={topQuery.data!} onSelectRisk={openRisk} />}

          {/* Emerging Risks */}
          {(emergingQuery.data?.length ?? 0) > 0 && <EmergingRisks items={emergingQuery.data!} onSelectRisk={openRisk} />}

          {/* Risk Clusters */}
          {(clustersQuery.data?.length ?? 0) > 0 && <RiskClusters items={clustersQuery.data!} />}

          {/* Risk Register: the primary working area (brief section 4E) */}
          <div ref={registerRef}>
            <RiskRegisterPanel canDelete={can.riskManage}
              allRisks={allRisks}
              members={members}
              ownerNames={ownerNames}
              filters={filters}
              setFilters={setFilters}
              openRisk={openRisk}
              selectedRiskIds={selectedRiskIds}
              setSelectedRiskIds={setSelectedRiskIds}
              bulkDeleteRisksMutation={bulkDeleteRisksMutation}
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
