import type { RegistrationPoint } from '@engineeringos/types';
import { apiDelete, apiGet, apiPatch, apiPut, type MessageResponse } from './client';

export interface PlanRegistration {
  id: string; modelId: string; drawingId: string; drawingTitle: string; pageNumber: number; pageAspect: number;
  points: RegistrationPoint[]; a: number; b: number; tx: number; tz: number; floorY: number;
  cameraHeightM: number; rmsErrorM: number; updatedAt: string;
}
export interface RealityAlignment { rootModelId: string; registrations: PlanRegistration[]; poses: Array<{ captureId: string; yawOffsetDeg: number }> }
export interface RealityIssueLink {
  id: string; issueNumber: string | null; title: string; status: string; priority: string | null;
  locationId: string | null; elementGuid: string | null; elementModelId: string | null; captureIds: string[];
}

const base = (projectId: string) => `/projects/${projectId}/reality`;

export const getAlignment = (projectId: string, modelId: string) =>
  apiGet<RealityAlignment>(`${base(projectId)}/alignment`, { params: { modelId } });

export const saveRegistration = (projectId: string, body: {
  modelId: string; drawingId: string; pageNumber: number; pageAspect: number; cameraHeightM: number; points: RegistrationPoint[]; floorY?: number;
}) => apiPut<PlanRegistration>(`${base(projectId)}/registrations`, body);

export const deleteRegistration = (projectId: string, id: string) => apiDelete<MessageResponse>(`${base(projectId)}/registrations/${id}`);

export const savePose = (projectId: string, captureId: string, modelId: string, yawOffsetDeg: number) =>
  apiPut<{ captureId: string; yawOffsetDeg: number }>(`${base(projectId)}/captures/${captureId}/pose`, { modelId, yawOffsetDeg });

export const getIssueLinks = (projectId: string) => apiGet<RealityIssueLink[]>(`${base(projectId)}/issue-links`);

export const setModelContext = (projectId: string, modelId: string, body: { buildingId: string | null; levelId: string | null }) =>
  apiPatch<unknown>(`/projects/${projectId}/bim/models/${modelId}/context`, body);
