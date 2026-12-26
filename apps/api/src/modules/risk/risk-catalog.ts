import type { RiskLevel, RiskStatus, RiskDiscipline, RiskMatrixLevel, RiskDriver } from '@engineeringos/types';
import type { GraphNodeRow } from './risk-graph.service';

// The risk engine's fixed catalogue: which records can carry a risk, how each
// kind is titled and categorised, the recommended action per signal, and the
// shape of a risk row. Split out of risk.service.ts so the service holds only
// the pipeline and queries.

// Only NCR is risk-worthy among the four QAQC record types; SOR/WIR/MIR
// are deliberately excluded (see qaqc.service.ts's own comment on the
// NCR/SOR vs WIR/MIR role split: NCR is the non-conformance record this
// feature is meant to surface risk for; SOR/WIR/MIR don't feed the Risk
// Engine).
export const RISK_WORTHY_NODE_TYPES = ['rfi', 'issue', 'snag_item', 'drawing', 'qa_inspection', 'submittal', 'ncr'] as const;

/** Open means not yet RESOLVED or CLOSED: the set every Reports-tab count and the matrix views read. */
export function isOpenRiskStatus(status: RiskStatus): boolean {
  return status !== 'RESOLVED' && status !== 'CLOSED';
}

export const CATEGORY_BY_NODE_TYPE: Record<string, string> = {
  rfi: 'Design / RFI',
  issue: 'Coordination / Issue',
  snag_item: 'Quality / Snagging',
  qa_inspection: 'Quality / Inspection',
  drawing: 'Design / Drawing',
  submittal: 'Procurement / Submittal',
  ncr: 'Quality / Non-Conformance',
};

export const TITLE_PREFIX_BY_NODE_TYPE: Record<string, string> = {
  rfi: 'Unresolved RFI',
  issue: 'Unresolved Issue',
  snag_item: 'Open Snag',
  qa_inspection: 'Failed QA Inspection',
  drawing: 'Repeated Drawing Revisions',
  submittal: 'Submittal Pending Review',
  ncr: 'Open NCR',
};

// Ordered by how directly actionable/severe the recommendation is; the
// first matching signal in a risk's evidence picks the recommended action.
export const RECOMMENDED_ACTION_BY_SIGNAL: [string, string][] = [
  ['RFI_OVERDUE', 'Escalate this RFI for an immediate response — it is already overdue.'],
  ['ISSUE_OVERDUE', 'Escalate this issue past its deadline for immediate resolution.'],
  ['SNAG_OVERDUE', 'Escalate this snag item — it has passed its due date.'],
  ['SUBMITTAL_OVERDUE', 'Escalate this submittal for review — it is already overdue.'],
  ['RFI_DRAWING_UPDATE_NOT_APPLIED', 'Apply the drawing update this RFI requires before dependent work proceeds.'],
  ['QA_FAILED_INSPECTION', 'Re-inspect and remediate the failed scope before covering or proceeding past it.'],
  ['SUBMITTAL_REJECTED', 'Coordinate a prompt resubmission with the responsible party to avoid a procurement delay.'],
  ['ISSUE_RECURRING_LOCATION', 'Investigate the root cause at this location — multiple issues have recurred here.'],
  ['SNAG_RECURRING_LOCATION', 'Investigate the root cause at this location — multiple snags have recurred here.'],
  ['DRAWING_REPEATED_REVISIONS', 'Confirm the latest revision has been communicated to all affected disciplines.'],
  ['RFI_APPROACHING_DUE', 'Ensure a response is issued before the due date to avoid this becoming overdue.'],
  ['SUBMITTAL_APPROACHING_DUE', 'Ensure this submittal is reviewed before its due date to avoid becoming overdue.'],
  ['RFI_MULTIPLE_RELATED_ISSUES', 'Coordinate the related issues together with this RFI\'s resolution.'],
  ['ISSUE_MULTIPLE_RELATED_RFIS', 'Coordinate the related RFIs together with this issue\'s resolution.'],
  ['ISSUE_REOPENED', 'Confirm the underlying cause was actually addressed, not just the symptom.'],
  ['RFI_COST_IMPACT', 'Route this RFI\'s cost impact through the appropriate commercial review.'],
  ['RFI_TIME_IMPACT', 'Assess this RFI\'s programme impact with the project schedule owner.'],
  ['RFI_HIGH_PRIORITY', 'Confirm ownership and a response timeline given this RFI\'s priority.'],
  ['SUBMITTAL_HIGH_PRIORITY', 'Confirm ownership and a review timeline given this submittal\'s priority.'],
  ['ISSUE_HIGH_SEVERITY', 'Confirm ownership and a resolution timeline given this issue\'s severity.'],
  ['QAQC_OVERDUE', 'Escalate this NCR for an immediate response — it is already overdue.'],
  ['QAQC_APPROACHING_DUE', 'Ensure a response is issued before the due date to avoid this becoming overdue.'],
  ['QAQC_HIGH_PRIORITY', 'Confirm ownership and a response timeline given this NCR\'s priority.'],
];

export interface RiskRow {
  id: string; companyId: string; projectId: string; rootNodeId: string;
  title: string; category: string; discipline: RiskDiscipline | null;
  locationNodeId: string | null; locationLabel: string | null;
  automatedScore: number; automatedLevel: RiskLevel;
  overrideScore: number | null; overrideLevel: RiskLevel | null; overrideBy: string | null; overrideAt: string | null; overrideReason: string | null;
  score: number; level: RiskLevel;
  probability: number; impact: number; exposure: number; dependency: number; urgency: number; recurrence: number;
  confidenceLevel: 'HIGH' | 'MODERATE' | 'LOW'; confidenceReason: string | null;
  // ── Risk Matrix (Probability x Impact, 1-25); see packages/types'
  // risk.types.ts comment block for how this relates to automatedScore/
  // score above (a separate, parallel scoring system, not a replacement).
  humanProbability: number | null; humanImpact: number | null;
  humanScore: number | null; humanLevel: RiskMatrixLevel | null;
  primaryDriver: RiskDriver | null; secondaryDriver: RiskDriver | null;
  humanAssessedBy: string | null; humanAssessedAt: string | null;
  aiScore: number | null; aiLevel: RiskMatrixLevel | null; aiConfidence: number | null;
  finalScore: number | null; finalLevel: RiskMatrixLevel | null;
  matrixOverrideBy: string | null; matrixOverrideAt: string | null; matrixOverrideReason: string | null;
  trend: 'NEW' | 'INCREASING' | 'STABLE' | 'DECREASING';
  status: RiskStatus;
  ownerId: string | null; dueDate: string | null;
  explanation: string | null; recommendedAction: string | null;
  firstDetectedAt: string; lastCalculatedAt: string; resolvedAt: string | null; closedAt: string | null;
  createdAt: string; updatedAt: string;
}

/** RiskAnalyticsService.getExecutiveSummary()'s result, also the AI briefing's grounding (risk-calculations.ts). */
export interface RiskExecutiveSummary {
  overallScore: number; overallLevel: RiskLevel; overallScoreTrendPct: number | null;
  criticalCount: number; highCount: number; increasingCount: number; overdueCount: number;
  openDiscrepancyCount: number; totalOpenRisks: number;
}

/** One risk_evidence row with its graph node (RiskService.getEvidenceWithNodes()). */
export interface RiskEvidenceWithNode { id: string; nodeId: string; role: string; node: GraphNodeRow | null }
