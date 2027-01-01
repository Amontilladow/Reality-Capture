import { apiDelete, apiDownload, apiGet, apiPost, apiPut } from './client';
import { presignedUpload, type PresignedTarget } from './storage-upload';
import type {
  NexusAdjustment, NexusBoqRevision, NexusCostSummary, NexusElement, NexusElementPage, NexusExecuted, NexusModel, NexusModelDiff,
  NexusOverview, NexusRevisionDiff, NexusSchedule, NexusScheduleRevision, NexusSimulation, NexusBuildingProgress, NexusCopyResult, NexusDiscipline, NexusElementGroups, NexusStageGroup, NexusStages,
} from '@engineeringos/types';

const base = (pid: string) => `/projects/${pid}/nexus`;
const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString() ? `?${q}` : '';
};

const upload = <T,>(pid: string, file: File, register: (storageKey: string) => Promise<T>) =>
  presignedUpload<T>(file, {
    requestUrl: () => apiPost<PresignedTarget>(`${base(pid)}/upload-url`, { fileName: file.name }),
    register,
  }, { contentType: 'application/octet-stream' });

export const nexus = {
  overview: (pid: string) => apiGet<NexusOverview>(`${base(pid)}/overview`),

  revisions: (pid: string) => apiGet<NexusScheduleRevision[]>(`${base(pid)}/schedules`),
  schedule: (pid: string, id: string) => apiGet<NexusSchedule>(`${base(pid)}/schedules/${id}`),
  importSchedule: (pid: string, file: File) =>
    upload(pid, file, (storageKey) => apiPost<{ id: string; revisionNo: number; activities: number; warnings: string[] }>(`${base(pid)}/schedules`, { storageKey, fileName: file.name })),
  approveBaseline: (pid: string, id: string) => apiPost(`${base(pid)}/schedules/${id}/baseline`),
  compare: (pid: string, from: string, to: string) => apiGet<NexusRevisionDiff>(`${base(pid)}/schedules/compare${query({ from, to })}`),
  addProgress: (pid: string, body: { activityCode: string; asOf: string; pct: number; actualStart?: string; actualFinish?: string }) => apiPost(`${base(pid)}/progress`, body),

  models: (pid: string) => apiGet<NexusModel[]>(`${base(pid)}/models`),
  compareModels: (pid: string, from: string, to: string) => apiGet<NexusModelDiff>(`${base(pid)}/models/compare${query({ from, to })}`),
  setSeries: (pid: string, modelId: string, previousModelId: string) => apiPut(`${base(pid)}/models/${modelId}/series`, { previousModelId }),
  elements: (pid: string, modelId: string, params: Record<string, string | number | undefined>) => apiGet<NexusElementPage>(`${base(pid)}/models/${modelId}/elements${query(params)}`),
  element: (pid: string, modelId: string, guid: string) => apiGet<NexusElement>(`${base(pid)}/models/${modelId}/elements/${encodeURIComponent(guid)}`),
  matchingGuids: (pid: string, modelId: string, params: Record<string, string | undefined>) => apiGet<{ guids: string[] }>(`${base(pid)}/models/${modelId}/guids${query(params)}`),
  simulation: (pid: string, seriesId: string) => apiGet<NexusSimulation>(`${base(pid)}/simulation/${seriesId}`),

  stages: (pid: string, modelId: string) => apiGet<NexusStages>(`${base(pid)}/models/${modelId}/stages`),
  markStage: (pid: string, body: { modelId: string; guids: string[]; stage: string; groupKey: string; doneOn: string; partPct: number; remove: boolean }) =>
    apiPost<{ marked: number; removed: number }>(`${base(pid)}/stages`, body),
  verifyStages: (pid: string, modelId: string) => apiPost<{ verified: number; leftForSomeoneElse: number }>(`${base(pid)}/stages/verify`, { modelId }),
  elementGroups: (pid: string, modelId: string) => apiGet<NexusElementGroups>(`${base(pid)}/models/${modelId}/stage-groups`),
  setDiscipline: (pid: string, modelId: string, discipline: NexusDiscipline) => apiPut(`${base(pid)}/models/${modelId}/discipline`, { discipline }),
  stageGroups: (pid: string) => apiGet<NexusStageGroup[]>(`${base(pid)}/stage-shares`),
  setStageGroup: (pid: string, group: string, stages: Array<{ key?: string; label: string; share: number }>) => apiPut(`${base(pid)}/stage-shares`, { group, stages }),

  buildingProgress: (pid: string) => apiGet<NexusBuildingProgress[]>(`${base(pid)}/buildings/progress`),
  setBuilding: (pid: string, modelId: string, buildingId: string | null) => apiPut(`${base(pid)}/models/${modelId}/building`, { buildingId }),
  copyLinks: (pid: string, modelId: string, body: { fromModelId: string; find?: string; replace?: string; preview?: boolean }) =>
    apiPost<NexusCopyResult>(`${base(pid)}/models/${modelId}/copy-links`, body),

  linkBoq: (pid: string, body: { modelId: string; guids: string[]; itemNo: string; quantityName: string }) =>
    apiPost<{ linked: number; alreadyMeasured: Array<{ ifcGuid: string; itemNo: string }> }>(`${base(pid)}/links/boq`, body),
  linkActivity: (pid: string, body: { modelId: string; guids: string[]; activityCode: string }) => apiPost<{ linked: number }>(`${base(pid)}/links/activity`, body),
  unlink: (pid: string, kind: 'boq' | 'activity', linkId: string) => apiDelete(`${base(pid)}/links/${kind}/${linkId}`),

  boqRevisions: (pid: string) => apiGet<NexusBoqRevision[]>(`${base(pid)}/boq`),
  importBoq: (pid: string, file: File, currency: string) =>
    upload(pid, file, (storageKey) => apiPost<{ revisionNo: number; items: number; warnings: string[] }>(`${base(pid)}/boq`, { storageKey, fileName: file.name, currency })),
  approveBoq: (pid: string, id: string) => apiPost(`${base(pid)}/boq/${id}/approve`),

  cost: (pid: string) => apiGet<NexusCostSummary>(`${base(pid)}/cost`),
  exportCost: (pid: string) => apiDownload(`${base(pid)}/cost/export`, 'nexus-measurement.xlsx'),
  itemElements: (pid: string, itemNo: string) =>
    apiGet<Array<{ linkId: string; ifcGuid: string; ifcType: string | null; storey: string | null; modelName: string; quantityName: string; value: number | null; unit: string | null; measured: number; state: string }>>(
      `${base(pid)}/items/elements${query({ itemNo })}`),
  setRule: (pid: string, body: { itemNo: string; quantityName: string; factor: number; deduction: number; addition: number; stage?: string }) => apiPut<{ saved: boolean; remapped: number }>(`${base(pid)}/rules`, body),
  adjustments: (pid: string) => apiGet<NexusAdjustment[]>(`${base(pid)}/adjustments`),
  addAdjustment: (pid: string, body: { itemNo: string; linkId: string; adjustedQty: number; reason: string }) => apiPost(`${base(pid)}/adjustments`, body),
  review: (pid: string, kind: 'adjustments' | 'executed', id: string, approve: boolean) => apiPost(`${base(pid)}/${kind}/${id}/review`, { approve }),
  executed: (pid: string) => apiGet<NexusExecuted[]>(`${base(pid)}/executed`),
  addExecuted: (pid: string, body: { itemNo: string; period: string; quantity: number; note?: string }) => apiPost(`${base(pid)}/executed`, body),
};

export const nexusKeys = {
  all: (pid: string) => ['nexus', pid] as const,
  of: (pid: string, ...parts: Array<string | number | undefined>) => ['nexus', pid, ...parts] as const,
};
