import type { ProjectCapabilities } from '@engineeringos/types';
import { apiGet } from './client';

/** Which write actions the server will accept from the signed-in user on this project. */
export const getProjectAccess = (projectId: string) => apiGet<ProjectCapabilities>(`/projects/${projectId}/my-access`);
