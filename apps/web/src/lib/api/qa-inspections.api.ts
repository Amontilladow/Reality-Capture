import type { QaInspection, CreateQaInspectionInput, UpdateQaInspectionInput } from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiDelete } from './client';

export interface QaInspectionListItem extends QaInspection {
  createdByName?: string;
  assignedToName?: string;
}

export interface QaSummary {
  total: number;
  pending: number;
  passed: number;
  failed: number;
}

export interface QaFilters {
  status?: string;
  page?: number;
  perPage?: number;
}

export function listInspections(projectId: string, filters?: QaFilters) {
  return apiGetWithMeta<QaInspectionListItem[]>(`/projects/${projectId}/qa-inspections`, { params: filters });
}

export function getQaSummary(projectId: string) {
  return apiGet<QaSummary>(`/projects/${projectId}/qa-inspections/summary`);
}

export function getInspection(projectId: string, inspectionId: string) {
  return apiGet<QaInspectionListItem>(`/projects/${projectId}/qa-inspections/${inspectionId}`);
}

/** Body of POST /projects/:projectId/qa-inspections; defined once in @engineeringos/types. */
export type CreateInspectionPayload = CreateQaInspectionInput;

export function createInspection(projectId: string, payload: CreateInspectionPayload) {
  return apiPost<QaInspection>(`/projects/${projectId}/qa-inspections`, payload);
}

/** Body of PATCH /projects/:projectId/qa-inspections/:id; defined once in @engineeringos/types. */
export type UpdateInspectionPayload = UpdateQaInspectionInput;

export function updateInspection(projectId: string, inspectionId: string, payload: UpdateInspectionPayload) {
  return apiPatch<QaInspection>(`/projects/${projectId}/qa-inspections/${inspectionId}`, payload);
}

export function deleteInspection(projectId: string, inspectionId: string) {
  return apiDelete<{ message: string }>(`/projects/${projectId}/qa-inspections/${inspectionId}`);
}

export function bulkDeleteInspections(projectId: string, inspectionIds: string[]) {
  return apiPost<{ deleted: number; failed: number }>(`/projects/${projectId}/qa-inspections/bulk-delete`, { ids: inspectionIds });
}
