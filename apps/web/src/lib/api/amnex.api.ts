import type {
  AmnexAction, AmnexAssessment, AmnexAssessmentRevision, AmnexDashboard, AmnexEntity, AmnexEvent, AmnexFile, AmnexHazard,
  AmnexIncident, AmnexInspection, AmnexManHours, AmnexOptions, AmnexProjectSummary, AmnexTemplate,
} from '@engineeringos/types';
import { apiDelete, apiGet, apiPost, apiPut } from './client';
import { presignedUpload } from './storage-upload';

export const amnexKeys = {
  all: (projectId: string) => ['amnex', projectId] as const,
  summaries: ['amnex', 'summaries'] as const,
  options: (projectId: string) => ['amnex', projectId, 'options'] as const,
};

const base = (projectId: string) => `/projects/${projectId}/amnex`;

export const amnexApi = {
  summaries: () => apiGet<AmnexProjectSummary[]>('/amnex/projects-summary'),
  get: <T>(projectId: string, path: string, params?: object) => apiGet<T>(`${base(projectId)}${path}`, { params }),
  post: <T>(projectId: string, path: string, body?: object) => apiPost<T>(`${base(projectId)}${path}`, body ?? {}),
  put: <T>(projectId: string, path: string, body: object) => apiPut<T>(`${base(projectId)}${path}`, body),
  removeFile: (projectId: string, fileId: string) => apiDelete(`${base(projectId)}/files/${fileId}`),
  uploadFile: (projectId: string, entityType: AmnexEntity, entityId: string, file: File) => {
    const target = { entityType, entityId, fileName: file.name };
    return presignedUpload<AmnexFile[]>(file, {
      requestUrl: () => apiPost(`${base(projectId)}/files/upload-url`, target),
      register: (storageKey) => apiPost(`${base(projectId)}/files`, { ...target, storageKey }),
    });
  },
};

export type {
  AmnexAction, AmnexAssessment, AmnexAssessmentRevision, AmnexDashboard, AmnexEvent, AmnexFile, AmnexHazard, AmnexIncident,
  AmnexInspection, AmnexManHours, AmnexOptions, AmnexProjectSummary, AmnexTemplate,
};
