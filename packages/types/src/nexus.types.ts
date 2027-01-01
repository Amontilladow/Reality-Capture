// M4OS NEXUS: the shapes the API sends to the web app (planning, BIM mapping, QS and cost).

export interface NexusScheduleRevision {
  id: string;
  revisionNo: number;
  source: 'p6_xer' | 'p6_xml' | 'msp_xml';
  name: string;
  fileName: string;
  dataDate: string | null;
  projectFinish: string | null;
  warnings: string[];
  isBaseline: boolean;
  baselineApprovedAt: string | null;
  importedByName: string | null;
  createdAt: string;
  activityCount: number;
}

export interface NexusActivity {
  extId: string;
  code: string;
  name: string;
  wbsExtId: string | null;
  type: 'task' | 'start_milestone' | 'finish_milestone' | 'loe' | 'wbs_summary';
  originalDurationD: number;
  remainingDurationD: number;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  earlyStart: string | null;
  earlyFinish: string | null;
  totalFloatD: number | null;
  freeFloatD: number | null;
  importedTotalFloatD: number | null;
  isCritical: boolean;
  isNearCritical: boolean;
  pct: number;
  baselineStart: string | null;
  baselineFinish: string | null;
  linkedElements: number;
}

export interface NexusWbs { extId: string; parentExtId: string | null; code: string; name: string }
export interface NexusRelationship { predExtId: string; succExtId: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lagD: number }
export interface NexusHealthCheck { key: string; label: string; count: number; total: number; percent: number; limit: number; passed: boolean; examples: string[] }

export interface NexusSchedule {
  revision: NexusScheduleRevision;
  wbs: NexusWbs[];
  activities: NexusActivity[];
  relationships: NexusRelationship[];
  health: NexusHealthCheck[];
  /** Activities whose calculated criticality differs from the float in the imported file. */
  criticalDifferences: string[];
  /** Model links whose Activity ID no longer exists in this revision. */
  orphanedLinkCodes: string[];
}

export interface NexusRevisionDiff {
  added: string[];
  removed: string[];
  changed: Array<{ code: string; name: string; fields: string[]; finishFrom: string | null; finishTo: string | null }>;
}

export interface NexusOverview {
  contractStart: string | null;
  contractFinish: string | null;
  latest: NexusScheduleRevision | null;
  baseline: NexusScheduleRevision | null;
  plannedPercent: number | null;
  actualPercent: number | null;
  /** Calendar days the current finish is later than the baseline finish. */
  finishVarianceDays: number | null;
  criticalCount: number;
  delayed: Array<{ code: string; name: string; daysLate: number; linkedElements: number }>;
  milestones: Array<{ code: string; name: string; date: string | null; done: boolean }>;
  curve: Array<{ date: string; planned: number }>;
  actuals: Array<{ date: string; actual: number; revisionNo: number }>;
  latestModelAt: string | null;
}

export interface NexusModel {
  id: string;
  name: string;
  version: number;
  seriesId: string;
  isCurrent: boolean;
  elementCount: number;
  fragmentsReady: boolean;
  createdAt: string;
  buildingId: string | null;
  discipline: NexusDiscipline | null;
}

export interface NexusElement {
  ifcGuid: string;
  ifcType: string;
  name: string | null;
  storey: string | null;
  materials: string[];
  quantities: Array<{ set: string | null; name: string; value: number | null; unit: string | null }>;
  boqLinks: Array<{ linkId: string; itemNo: string; quantityName: string }>;
  activityLinks: Array<{ linkId: string; activityCode: string }>;
}

export interface NexusElementPage { elements: NexusElement[]; total: number; ifcTypes: string[]; storeys: string[] }

export interface NexusModelDiff { added: string[]; removed: string[]; modified: string[]; unchanged: number }

export interface NexusBoqRevision {
  id: string;
  revisionNo: number;
  fileName: string;
  currency: string;
  status: 'draft' | 'approved';
  warnings: string[];
  createdAt: string;
  itemCount: number;
  total: number;
}

export interface NexusCostLine {
  itemNo: string;
  description: string;
  unit: string;
  section: string | null;
  trade: string | null;
  contractQty: number;
  rate: number;
  contractValue: number;
  modelQty: number | null;
  modelValue: number | null;
  executedQty: number;
  executedValue: number;
  quantityVariance: number | null;
  costVariance: number | null;
  remainingValue: number;
  elementCount: number;
  /** Elements needing attention: removed from the model, without the quantity, or with a stale adjustment. */
  exceptions: number;
  pendingAdjustments: number;
  unitWarning: string | null;
  /** Set when the item is measured from more than one model, where the same work may be drawn twice. */
  modelsWarning: string | null;
  rule: { quantityName: string; factor: number; deduction: number; addition: number; note: string | null; stage: string | null } | null;
  /** Part of executedQty earned by verified stage marks on the model. */
  stageQty: number;
}

export interface NexusCostSummary {
  stageValueBySeries: Record<string, number>;
  boq: NexusBoqRevision | null;
  lines: NexusCostLine[];
  totals: { contractValue: number; modelValue: number; executedValue: number; costVariance: number; remainingValue: number };
  trades: Array<{ trade: string; contractValue: number; modelValue: number; executedValue: number }>;
  monthly: Array<{ month: string; value: number; cumulative: number }>;
}

export interface NexusAdjustment {
  id: string; itemNo: string; ifcGuid: string; quantityName: string; originalQty: number; adjustedQty: number; reason: string;
  status: 'pending' | 'approved' | 'rejected'; createdByName: string | null; createdAt: string; reviewedByName: string | null; reviewedAt: string | null;
}

export interface NexusExecuted {
  id: string; itemNo: string; period: string; quantity: number; note: string | null;
  status: 'pending' | 'verified' | 'rejected'; createdByName: string | null; reviewedByName: string | null;
}

export interface NexusSimulationActivity {
  code: string; name: string; plannedStart: string | null; plannedFinish: string | null;
  actualStart: string | null; actualFinish: string | null; pct: number; guids: string[];
}

export interface NexusSimulation { dataDate: string | null; activities: NexusSimulationActivity[] }

/** What a model holds; it decides which stage lists its elements are offered. */
export const NEXUS_DISCIPLINES = ['structural', 'architectural', 'mep', 'interior'] as const;
export type NexusDiscipline = (typeof NEXUS_DISCIPLINES)[number];
export interface NexusStageDef { key: string; label: string; share: number }
export interface NexusStageGroup { key: string; label: string; disciplines: NexusDiscipline[]; stages: NexusStageDef[] }
export interface NexusElementGroups { discipline: NexusDiscipline; elements: Array<[guid: string, group: string]> }

export interface NexusStageMark { ifcGuid: string; stage: string; groupKey: string; doneOn: string; partPct: number; verified: boolean }
export interface NexusStageActivity { code: string; name: string; elements: number; marked: number; pct: number; startedOn: string | null; lastOn: string | null }
export interface NexusStages { marks: NexusStageMark[]; activities: NexusStageActivity[] }

export interface NexusBuildingProgress { buildingId: string | null; name: string; seriesIds: string[]; elements: number; plannedPct: number | null; actualPct: number | null }
export interface NexusCopyResult {
  activityLinks: number; boqLinks: number;
  /** Elements of this model with nothing to copy. */
  unmatchedElements: number;
  /** Element types left out because the source model links them in more than one way. */
  mixedTypes: number;
  /** Activity IDs or BOQ items that do not exist after renaming. */
  missing: string[]; applied: boolean;
}
