import { apiGet, apiPost, apiPut, apiDelete } from './client';

export interface ApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  // 'legacy_all' = created before project scopes existed (company-wide, transitional); 'scoped' = limited to projectIds.
  projectAccess: 'legacy_all' | 'scoped';
  projectIds: string[];
  lastUsedAt?: string;
  revokedAt?: string;
  createdBy: string;
  createdAt: string;
}

export function listApiKeys() {
  return apiGet<ApiKey[]>('/api-keys');
}

export function createApiKey(name: string, projectIds: string[]) {
  return apiPost<ApiKey & { apiKey: string }>('/api-keys', { name, projectIds });
}

export function setApiKeyProjects(keyId: string, projectIds: string[]) {
  return apiPut<{ id: string; projectAccess: 'scoped'; projectIds: string[] }>(`/api-keys/${keyId}/projects`, { projectIds });
}

export function revokeApiKey(keyId: string) {
  return apiDelete<{ message: string }>(`/api-keys/${keyId}`);
}
