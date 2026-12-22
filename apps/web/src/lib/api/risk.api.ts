import { apiGet, apiPatch, apiDelete, apiPost, apiDownloadPost } from './client';
import type {
  Risk, RiskChain, RiskGraphNode, RiskGraphEdge, RiskSnapshot, RiskAssessmentHistoryEntry, RiskMatrixLevel, RiskLevel,
  RiskDriver, RiskStatus,
} from '@engineeringos/types';
// The risk records themselves are the shared contract in packages/types
// (the API sends whole rows); this file only adds the shapes of its own
// summary and roll-up reads.
export {
  RISK_DRIVERS, RISK_DRIVER_LABELS,
  type Risk, type RiskChain, type RiskChainStep, type RiskGraphNode, type RiskGraphEdge, type RiskSnapshot,
  type RiskAssessmentHistoryEntry,
  type RiskMatrixLevel, type RiskDriver, type RiskLevel, type RiskConfidenceLevel, type RiskTrend, type RiskStatus,
} from '@engineeringos/types';

export interface RiskExecutiveSummary {
  overallScore: number;
  overallLevel: RiskLevel;
  overallScoreTrendPct: number | null;
  criticalCount: number;
  highCount: number;
  increasingCount: number;
  overdueCount: number;
  openDiscrepancyCount: number;
  totalOpenRisks: number;
}

export interface RiskByGroup {
  discipline?: string;
  location?: string;
  count: number;
  averageScore: number;
}

export interface RiskCluster {
  location: string;
  connectedRiskCount: number;
  averageScore: number;
}

export interface RiskTrendPoint {
  date: string;
  averageScore: number;
}

// Risk Movement during a period (brief Phase 3): emerged/worsened/improved/
// resolved/unresolved, from GET /risk/movement; see RiskService.
// getRiskMovement()'s own comment for exactly how each bucket is derived
// (real risk_snapshots history, not the live per-risk trend field, which
// reflects "since last recalculation" rather than "during this window").
export interface RiskMovementItem {
  risk: Risk;
  deltaScore: number;
}

export interface RiskMovement {
  windowDays: 7 | 14 | 30;
  emerged: Risk[];
  worsened: RiskMovementItem[];
  improved: RiskMovementItem[];
  resolvedDuringPeriod: Risk[];
  unresolved: Risk[];
}

export interface RiskDataAvailability {
  rfisAvailable: number;
  issuesAvailable: number;
  snagItemsAvailable: number;
  qaInspectionsAvailable: number;
  qaqcRecordsAvailable: number;
  drawingsAvailable: number;
  submittalsAvailable: number;
  bimElementRelationships: string;
  programmeData: string;
  procurementData: string;
}



export interface RiskGraphNodeDetail {
  node: RiskGraphNode;
  risk: Risk | null;
  related: {
    node: RiskGraphNode;
    relationshipType: string;
    direction: 'outgoing' | 'incoming';
    source: string;
    confidence: number;
  }[];
}

export interface RiskEvidenceItem {
  id: string;
  nodeId: string;
  role: string;
  node?: RiskGraphNode;
}

const base = (projectId: string) => `/projects/${projectId}/risk`;

export const recalculateRisk = (projectId: string) => apiPost<{ recalculated: boolean }>(`${base(projectId)}/recalculate`);
export const getRiskSummary = (projectId: string) => apiGet<RiskExecutiveSummary>(`${base(projectId)}/summary`);
export const getTopRisks = (projectId: string, limit = 10) => apiGet<Risk[]>(`${base(projectId)}/top`, { params: { limit } });
export const getEmergingRisks = (projectId: string, limit = 10) => apiGet<Risk[]>(`${base(projectId)}/emerging`, { params: { limit } });
export const getRiskByDiscipline = (projectId: string) => apiGet<RiskByGroup[]>(`${base(projectId)}/by-discipline`);
export const getRiskByLocation = (projectId: string) => apiGet<RiskByGroup[]>(`${base(projectId)}/by-location`);
export const getRiskClusters = (projectId: string) => apiGet<RiskCluster[]>(`${base(projectId)}/clusters`);
export const getRiskTrend = (projectId: string, days: 7 | 14 | 30 | 90) => apiGet<RiskTrendPoint[]>(`${base(projectId)}/trend`, { params: { days } });
export const getRiskMovement = (projectId: string, days: 7 | 14 | 30 = 7) => apiGet<RiskMovement>(`${base(projectId)}/movement`, { params: { days } });
export const getRiskDataAvailability = (projectId: string) => apiGet<RiskDataAvailability>(`${base(projectId)}/data-availability`);
export const listRisks = (projectId: string) => apiGet<Risk[]>(base(projectId));
export interface RiskMatrixDiscrepancy {
  hasDiscrepancy: boolean;
  levelGap: number;
  scoreDelta: number;
  reviewed: boolean;
}
export const getRisk = (projectId: string, riskId: string) => apiGet<Risk & { discrepancy: RiskMatrixDiscrepancy | null }>(`${base(projectId)}/${riskId}`);
export const getMatrixDiscrepancies = (projectId: string) =>
  apiGet<{ risk: Risk; discrepancy: RiskMatrixDiscrepancy }[]>(`${base(projectId)}/discrepancies`);

export interface RiskHeatmapCell {
  probability: number;
  impact: number;
  score: number;
  level: RiskMatrixLevel;
  count: number;
  riskIds: string[];
}
export const getRiskHeatmap = (projectId: string) => apiGet<RiskHeatmapCell[]>(`${base(projectId)}/heatmap`);
export const getRiskChain = (projectId: string, riskId: string) => apiGet<RiskChain>(`${base(projectId)}/${riskId}/chain`);
export const getRiskEvidence = (projectId: string, riskId: string) => apiGet<RiskEvidenceItem[]>(`${base(projectId)}/${riskId}/evidence`);
export const getRiskHistory = (projectId: string, riskId: string) => apiGet<RiskSnapshot[]>(`${base(projectId)}/${riskId}/history`);

export const getRiskAssessmentHistory = (projectId: string, riskId: string) =>
  apiGet<RiskAssessmentHistoryEntry[]>(`${base(projectId)}/${riskId}/assessment-history`);

// probability/impact are 1-5 each; the server computes the 1-25 score and
// matrix level; never computed client-side and sent, so the UI can never
// disagree with what's actually persisted.
export const setHumanAssessment = (projectId: string, riskId: string, dto: { probability: number; impact: number; primaryDriver: RiskDriver; secondaryDriver?: RiskDriver | null }) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/human-assessment`, dto);

// Resolves an issue/RFI/snag's own entity ID to its Risk (if any has been
// detected/assessed yet): for the inline Human Risk Assessment widget on
// those forms. Never creates anything; null means "nothing to show yet".
export const getRiskByEntity = (projectId: string, nodeType: string, entityId: string) =>
  apiGet<(Risk & { discrepancy: RiskMatrixDiscrepancy | null }) | null>(`${base(projectId)}/by-entity`, { params: { nodeType, entityId } });

// Same validation/scoring as setHumanAssessment, but bootstraps a Risk row
// first if the automated engine hasn't flagged this item yet.
export const setHumanAssessmentByEntity = (projectId: string, nodeType: string, entityId: string, dto: { probability: number; impact: number; primaryDriver: RiskDriver; secondaryDriver?: RiskDriver | null }) =>
  apiPatch<Risk>(`${base(projectId)}/by-entity/human-assessment`, dto, { params: { nodeType, entityId } });

// Resolves a Human-vs-AI Risk Matrix discrepancy. "Update Assessment" is not
// included here; it's just a fresh setHumanAssessment() call.
export const setMatrixOverride = (projectId: string, riskId: string, dto: { decision: 'ACCEPT_AI' | 'KEEP_HUMAN' | 'CUSTOM'; score?: number; level?: RiskMatrixLevel; reason?: string }) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/matrix-override`, dto);
export const clearMatrixOverride = (projectId: string, riskId: string) =>
  apiDelete<Risk>(`${base(projectId)}/${riskId}/matrix-override`);
export const getRiskGraph = (projectId: string, opts: { rootNodeId?: string; maxDepth?: number; nodeTypes?: string[]; discipline?: string } = {}) =>
  apiGet<{ nodes: RiskGraphNode[]; edges: RiskGraphEdge[] }>(`${base(projectId)}/graph`, {
    params: { rootNodeId: opts.rootNodeId, maxDepth: opts.maxDepth, nodeTypes: opts.nodeTypes?.join(','), discipline: opts.discipline },
  });
export const getGraphNodeDetail = (projectId: string, nodeId: string) =>
  apiGet<RiskGraphNodeDetail>(`${base(projectId)}/graph/nodes/${nodeId}`);

export const overrideRisk = (projectId: string, riskId: string, dto: { score?: number; level?: RiskLevel; reason: string }) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/override`, dto);
export const clearRiskOverride = (projectId: string, riskId: string) => apiDelete<Risk>(`${base(projectId)}/${riskId}/override`);
export const deleteRisk = (projectId: string, riskId: string) => apiDelete<{ message: string }>(`${base(projectId)}/${riskId}`);
export const bulkDeleteRisks = (projectId: string, riskIds: string[]) =>
  apiPost<{ deleted: number; failed: number }>(`${base(projectId)}/bulk-delete`, { ids: riskIds });
export const setRiskStatus = (projectId: string, riskId: string, status: RiskStatus, reason?: string) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/status`, { status, reason });
export const assignRiskOwner = (projectId: string, riskId: string, ownerId: string | null) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/owner`, { ownerId });
export const setRiskDueDate = (projectId: string, riskId: string, dueDate: string | null) =>
  apiPatch<Risk>(`${base(projectId)}/${riskId}/due-date`, { dueDate });

export type AiNarrativeResult = { narrative: string } | { unavailable: true; reason: string };
export const getAiBriefing = (projectId: string) => apiGet<AiNarrativeResult>(`${base(projectId)}/briefing`);
export const getAiExplanation = (projectId: string, riskId: string) => apiGet<AiNarrativeResult>(`${base(projectId)}/${riskId}/ai-explanation`);

// aiBriefing (optional) is the exact narrative text already shown on screen
// (from getAiBriefing() above): passed through verbatim so the PDF never
// shows a different narrative than what the user already read, and never
// triggers a fresh (possibly slow, possibly unavailable) AI call of its own.
export const downloadRiskPdf = (projectId: string, filename: string, aiBriefing?: string) =>
  apiDownloadPost(`${base(projectId)}/pdf`, { aiBriefing }, filename);
