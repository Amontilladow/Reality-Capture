// M4OS Automated AutoCAD Agent (CAD Agent): approved workstations convert a prepared DXF to an AutoCAD
// 2018 (AC1032) DWG with AutoCAD Core Console and run the official ADM/DRM QC tool on it.
// The original .err report is kept unchanged; M4OS shows a parsed copy.

import { COMPANY_ROLE_WEIGHT, type CompanyRole } from './user.types';
import { canUseToolboxByRole } from './site-drawing-access';

/**
 * Who may manage CAD workstations (enrollment codes, the workstation list, policy, revocation, the job queue):
 * company administrators and above, and (Moe, 23 Dec 2026) the technical and BIM team that uses the Toolbox:
 * Technical Manager, Technical Coordinator, BIM Coordinator, BIM Lead, BIM Manager and (24 Dec 2026) the
 * Architectural and Civil BIM Coordinators. Shared by the API (which
 * enforces it) and the web app (which decides whether to draw the CAD workstations link).
 */
export function canManageCadWorkstations(role: CompanyRole | string | null | undefined): boolean {
  const weight = COMPANY_ROLE_WEIGHT[role as CompanyRole] ?? 0;
  return weight >= COMPANY_ROLE_WEIGHT.company_admin || canUseToolboxByRole(role);
}

export type CadJobStatus =
  | 'WAITING' | 'CLAIMED' | 'CONVERTING' | 'RUNNING_QC' | 'UPLOADING'
  | 'COMPLETED' | 'REVIEW_REQUIRED' | 'FAILED' | 'CANCELLED';

export const CAD_JOB_ACTIVE_STATUSES: readonly CadJobStatus[] = ['CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING'];
export const CAD_JOB_OPEN_STATUSES: readonly CadJobStatus[] = ['WAITING', 'CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING'];

/** Engineer-facing wording. The scheduling mechanism stays out of sight. */
export const CAD_JOB_STATUS_LABEL: Record<CadJobStatus, string> = {
  WAITING: 'Waiting for CAD Workstation',
  CLAIMED: 'Waiting for CAD Workstation',
  CONVERTING: 'Converting to DWG',
  RUNNING_QC: 'Running Official ADM QC',
  UPLOADING: 'Uploading Results',
  COMPLETED: 'QC Completed',
  REVIEW_REQUIRED: 'Requires Engineering Review',
  FAILED: 'QC Failed',
  CANCELLED: 'Cancelled',
};

export type CadAgentAvailability = 'AVAILABLE' | 'BUSY' | 'UNAVAILABLE' | 'UNHEALTHY';

/** Coarse reasons only. Never an application name, window title or activity detail. */
export type CadAvailabilityReason =
  | 'OUTSIDE_HOURS' | 'LOW_MEMORY' | 'HIGH_CPU' | 'AUTOCAD_NOT_FOUND' | 'QC_TOOL_MISSING' | 'QC_TOOL_HASH_MISMATCH'
  | 'PAUSED_LOCALLY' | 'RUNNING_JOB' | 'OK';

export type CadOutputKind = 'dwg' | 'err' | 'log' | 'metadata' | 'package';

export interface CadJobOutput {
  kind: CadOutputKind;
  name: string;
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  url?: string;
}

/** One row of the official QC report, parsed for display. The .err file itself is the record. */
export interface CadQcRow {
  sno: number;
  category: 'General' | 'Logical' | 'Attribute' | 'Other';
  description: string;
  count: number;
  layer: string;
}

export interface CadQcParseResult {
  parsed: boolean;
  toolName?: string;
  toolVersion?: string;
  drawingName?: string;
  totalErrors: number | null;
  warnings: number | null;
  rows: CadQcRow[];
  /** Sum of row counts; must equal totalErrors when both exist. */
  rowsTotal: number;
  problems: string[];
}

export interface CadJobEvent {
  id: number;
  eventType: string;
  fromStatus?: CadJobStatus;
  toStatus?: CadJobStatus;
  attempt?: number;
  agentName?: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface CadJob {
  id: string;
  projectId: string;
  gisPrepJobId?: string;
  sourceOutputPath: string;
  sourceFilename: string;
  sourceSha256?: string;
  status: CadJobStatus;
  statusLabel: string;
  attempt: number;
  maxAttempts: number;
  agentId?: string;
  agentName?: string;
  autocadVersion?: string;
  dwgVersion?: string;
  qcToolSha256?: string;
  qcErrorCount?: number;
  qcWarningCount?: number;
  qcReportParsed?: boolean;
  qcRows?: CadQcRow[];
  outputs: CadJobOutput[];
  packageUrl?: string;
  errorMessage?: string;
  claimedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  createdAt: string;
  events?: CadJobEvent[];
}

export interface CadAgentPolicy {
  /** Local working hours window, 24 h "HH:mm". Empty = any time. */
  workingHoursStart?: string;
  workingHoursEnd?: string;
  /** Days the agent may take jobs, 0 = Sunday. Empty = every day. */
  workingDays?: number[];
  /** Minutes without keyboard/mouse input before the workstation counts as idle (computed on the workstation, never sent). */
  idleMinutes?: number;
  /** A busy workstation only takes jobs that have already waited this long. */
  preferIdleGraceSeconds?: number;
  minFreeMemoryMb?: number;
  maxCpuLoadPct?: number;
}

export const CAD_AGENT_DEFAULT_POLICY: Required<CadAgentPolicy> = {
  workingHoursStart: '',
  workingHoursEnd: '',
  workingDays: [],
  idleMinutes: 5,
  preferIdleGraceSeconds: 120,
  minFreeMemoryMb: 2048,
  maxCpuLoadPct: 85,
};

export interface CadAgent {
  id: string;
  name: string;
  agentVersion?: string;
  osVersion?: string;
  autocadProduct?: string;
  autocadVersion?: string;
  accoreconsoleFound: boolean;
  qcToolSha256?: string;
  availability: CadAgentAvailability;
  availabilityReason?: string;
  online: boolean;
  cpuLoadPct?: number;
  memoryAvailableMb?: number;
  lastHeartbeatAt?: string;
  currentJobId?: string;
  currentJobFilename?: string;
  policy: CadAgentPolicy;
  enabled: boolean;
  revokedAt?: string;
  revokedReason?: string;
  createdAt: string;
}

export interface CadEnrollmentCode {
  id: string;
  /** Shown once, at creation. */
  code?: string;
  label?: string;
  expiresAt: string;
  usedAt?: string;
}
