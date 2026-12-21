import type { Project, Building, Level, Location, PaginationQuery, ProjectHierarchy } from '@engineeringos/types';
import { apiGet, apiGetWithMeta } from './api';

export function listProjects(query?: PaginationQuery) {
  return apiGetWithMeta<Project[]>('/projects', { params: query });
}

export function getProject(id: string) {
  return apiGet<Project>(`/projects/${id}`);
}

export type { ProjectHierarchy } from '@engineeringos/types';

export function getHierarchy(projectId: string) {
  return apiGet<ProjectHierarchy[]>(`/projects/${projectId}/hierarchy`);
}
