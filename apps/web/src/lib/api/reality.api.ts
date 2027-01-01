import type { RegistrationPoint, SurveyPoint, SurveyTransform } from '@engineeringos/types';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, type MessageResponse } from './client';

export interface PlanRegistration {
  id: string; modelId: string; drawingId: string; drawingTitle: string; pageNumber: number; pageAspect: number;
  points: RegistrationPoint[]; a: number; b: number; tx: number; tz: number; floorY: number;
  cameraHeightM: number; rmsErrorM: number; updatedAt: string;
}
export interface RealityAlignment { rootModelId: string; registrations: PlanRegistration[]; poses: Array<{ captureId: string; yawOffsetDeg: number }>
  survey?: (SurveyTransform & { points: SurveyPoint[]; rmsErrorM: number }) | null }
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

export const savePlacement = (projectId: string, locationId: string, body: {
  cameraHeightM?: number | null;
  modelPoint?: { modelId: string; x: number; y: number; z: number } | null;
  survey?: { easting: number; northing: number; elevation?: number | null } | null;
}) => apiPut<{ locationId: string }>(`${base(projectId)}/locations/${locationId}/placement`, body);

export const createCameraPoint = (projectId: string, body: { levelId: string; name: string; modelPoint: { modelId: string; x: number; y: number; z: number } }) =>
  apiPost<{ locationId: string }>(`${base(projectId)}/locations`, body);

export const savePlanHeading = (projectId: string, captureId: string, headingDeg: number | null) =>
  apiPut<{ captureId: string; planHeadingDeg: number | null }>(`${base(projectId)}/captures/${captureId}/plan-heading`, { headingDeg });

export const saveSurveyControl = (projectId: string, modelId: string, points: SurveyPoint[]) =>
  apiPut<unknown>(`${base(projectId)}/survey-control`, { modelId, points });

export const deleteSurveyControl = (projectId: string, modelId: string) =>
  apiDelete<MessageResponse>(`${base(projectId)}/survey-control`, { params: { modelId } });

export const getIssueLinks = (projectId: string) => apiGet<RealityIssueLink[]>(`${base(projectId)}/issue-links`);

export const setModelContext = (projectId: string, modelId: string, body: { buildingId: string | null; levelId: string | null }) =>
  apiPatch<unknown>(`/projects/${projectId}/bim/models/${modelId}/context`, body);
