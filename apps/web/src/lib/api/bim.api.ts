import { apiGet, apiGetWithMeta, apiPatch, apiPost, apiDelete } from './client';
import type { BimModel, BimModelProgress, IfcEditOperation } from '@engineeringos/types';
import { asPercent, DEFAULT_CONTENT_TYPE, presignedUpload } from './storage-upload';

export type { BimModel, BimModelProgress };

export interface BimModelViewerData {
  status: string;
  fragmentsUrl: string | null;
  processingError: string | null;
}

export interface BimSpatialNode {
  id: string;
  parentId: string | null;
  ifcGuid: string;
  ifcType: string;
  name: string | null;
  elevation: number | null;
  elementCount: number;
}

export interface BimElementQuantity {
  quantitySet: string | null;
  name: string;
  quantityType: string | null;
  value: number | null;
  unit: string | null;
}

export interface BimElementMaterial {
  name: string;
  category: string | null;
}

export interface BimElementClassification {
  system: string;
  code: string | null;
  name: string | null;
}

export interface BimElementDetail {
  id: string;
  ifcGuid: string;
  ifcType: string;
  ifcName: string | null;
  ifcDescription: string | null;
  modelName?: string;
  spatialNodeName?: string | null;
  spatialNodeType?: string | null;
  constructionStatus: string | null;
  completionPct: number | null;
  properties: Record<string, unknown>;
  quantities: BimElementQuantity[];
  materials: BimElementMaterial[];
  classifications: BimElementClassification[];
  linkedPin: { locationId: string; name: string; drawingId: string; linkedRecord: { type: 'issue' | 'snag'; id: string } | null } | null;
}

export function listBimModels(projectId: string) {
  return apiGet<BimModel[]>(`/projects/${projectId}/bim/models`);
}

export function deleteBimModel(projectId: string, modelId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/bim/models/${modelId}`);
}

export function bulkDeleteBimModels(projectId: string, modelIds: string[]) {
  return apiPost<{ deleted: number; failed: number; failures?: { id: string; reason: string }[] }>(`/projects/${projectId}/bim/models/bulk-delete`, { ids: modelIds });
}

export function getModelUploadUrl(projectId: string, filename: string) {
  return apiPost<{ uploadUrl: string; storageKey: string }>(
    `/projects/${projectId}/bim/models/upload-url`,
    { filename },
  );
}

export function registerBimModel(projectId: string, dto: { name: string; storageKey: string; format?: string; originalFilename?: string }) {
  return apiPost<BimModel>(`/projects/${projectId}/bim/models`, dto);
}

export async function uploadBimModel(
  projectId: string,
  file: File,
  name: string,
  onProgress?: (pct: number) => void,
): Promise<BimModel> {
  return presignedUpload(file, {
    requestUrl: () => getModelUploadUrl(projectId, file.name),
    register: (storageKey) => registerBimModel(projectId, { name, storageKey, format: 'IFC', originalFilename: file.name }),
  }, { contentType: DEFAULT_CONTENT_TYPE, onProgress: asPercent(onProgress) });
}

export function getModelStatus(projectId: string, modelId: string) {
  return apiGet<BimModelProgress>(`/projects/${projectId}/bim/models/${modelId}/status`);
}

export function reprocessModel(projectId: string, modelId: string) {
  return apiPost<BimModelProgress>(`/projects/${projectId}/bim/models/${modelId}/reprocess`);
}

export function getModelViewerData(projectId: string, modelId: string) {
  return apiGet<BimModelViewerData>(`/projects/${projectId}/bim/models/${modelId}/viewer-data`);
}

export function getModelHierarchy(projectId: string, modelId: string) {
  return apiGet<BimSpatialNode[]>(`/projects/${projectId}/bim/models/${modelId}/hierarchy`);
}

export function getElement(projectId: string, elementId: string) {
  return apiGet<BimElementDetail>(`/projects/${projectId}/bim/elements/${elementId}`);
}

export function getElementByGuid(projectId: string, modelId: string, guid: string) {
  return apiGet<BimElementDetail>(`/projects/${projectId}/bim/models/${modelId}/elements/by-guid/${guid}`);
}

export function listElements(
  projectId: string,
  query?: { page?: number; perPage?: number; modelId?: string; ifcType?: string; search?: string },
) {
  return apiGetWithMeta<BimElementDetail[]>(`/projects/${projectId}/bim/elements`, { params: query });
}

export const CONSTRUCTION_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'complete', label: 'Complete' },
  { value: 'defective', label: 'Defective' },
];

export const CONSTRUCTION_STATUS_COLORS: Record<string, string> = {
  not_started: '#9CA3AF',
  in_progress: '#6F6257', // warm taupe from the palette: distinct from the grey not_started; 3D material colour, not a CSS token
  complete: '#22C55E',
  defective: '#EF4444',
};

export interface UpdateProgressStatusDto {
  status: string;
  completionPct?: number;
  captureId?: string;
}

export function updateElementStatus(projectId: string, elementId: string, dto: UpdateProgressStatusDto) {
  return apiPatch<BimElementDetail>(`/projects/${projectId}/bim/elements/${elementId}/status`, dto);
}

export interface ElementStatusHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  completionPct: number | null;
  captureId: string | null;
  performedByName: string;
  createdAt: string;
  captureType?: string;
  captureTitle?: string;
}

export function getElementStatusHistory(projectId: string, elementId: string) {
  return apiGet<ElementStatusHistoryEntry[]>(`/projects/${projectId}/bim/elements/${elementId}/status-history`);
}

export interface BimElementStatusMapRow {
  ifcType?: string;
  ifcGuid: string;
  constructionStatus: string | null;
  completionPct: number | null;
}

export function getElementStatusMap(projectId: string, modelId: string) {
  return apiGet<BimElementStatusMapRow[]>(`/projects/${projectId}/bim/models/${modelId}/elements/status-map`);
}

export interface BimLevelProgress {
  levelId: string;
  levelName: string;
  levelOrder: number;
  buildingId: string;
  buildingName: string;
  elementTotal: number;
  elementComplete: number;
  elementInProgress: number;
  elementDefective: number;
  elementNotStarted: number;
  elementCompletionPct: number | null;
  zoneStatus: string | null;
  zoneCompletionPct: number | null;
  zoneUpdatedAt: string | null;
}

export function getLevelProgressSummary(projectId: string) {
  return apiGet<BimLevelProgress[]>(`/projects/${projectId}/bim/progress/levels`);
}

export function upsertZoneProgress(projectId: string, levelId: string, dto: UpdateProgressStatusDto) {
  return apiPatch<{ id: string; status: string; completionPct: number | null }>(
    `/projects/${projectId}/bim/zones/${levelId}/progress`, dto,
  );
}

export function getZoneProgressHistory(projectId: string, levelId: string) {
  return apiGet<ElementStatusHistoryEntry[]>(`/projects/${projectId}/bim/zones/${levelId}/progress-history`);
}

export interface ElementCapture {
  id: string;
  captureType: string;
  capturedAt: string;
  phase: string | null;
  title: string | null;
  status: string;
  linkType: string | null;
  capturedByName?: string;
}

export function getCapturesForElement(projectId: string, elementId: string) {
  return apiGet<ElementCapture[]>(`/projects/${projectId}/bim/elements/${elementId}/captures`);
}

export interface ElementIssue {
  id: string;
  issueNumber: string;
  title: string;
  status: string;
  priority: string;
  assignedToName?: string;
}

export function getIssuesForElement(elementId: string) {
  return apiGet<ElementIssue[]>(`/elements/${elementId}/issues`);
}

export function createPinForElement(projectId: string, elementId: string, name: string) {
  return apiPost<{ id: string; name: string; elementId: string }>(
    `/projects/${projectId}/bim/elements/${elementId}/pins`,
    { name },
  );
}

// ── Editing (saved as a new model version) ──────────────────────────────────
export type { IfcEditOperation, IfcEditReport, IfcEditOutcome } from '@engineeringos/types';

export function saveModelEdits(projectId: string, modelId: string, edits: IfcEditOperation[], note?: string) {
  return apiPost<BimModel>(`/projects/${projectId}/bim/models/${modelId}/edits`, { edits, note });
}

export function getIfcDownloadUrl(projectId: string, modelId: string) {
  return apiGet<{ url: string; filename: string }>(`/projects/${projectId}/bim/models/${modelId}/ifc-download-url`);
}

export interface BimTypeOption {
  guid: string;
  name: string | null;
  elementCount: number;
}

export function getModelTypes(projectId: string, modelId: string, ifcType?: string) {
  return apiGet<BimTypeOption[]>(`/projects/${projectId}/bim/models/${modelId}/types`, { params: ifcType ? { ifcType } : undefined });
}
