import { apiGet, apiPost } from './client';
import type { ContractorPartyType, ProjectContractor } from '@engineeringos/types';

// Projects Documents Hub contractor registry (migration 131): the main contractor and subcontractor from project
// settings (linked, named there) plus any extra subcontractors registered here. Ids are stable.
const base = (projectId: string) => `/projects/${projectId}/contractors`;

export const listProjectContractors = (projectId: string, partyType?: ContractorPartyType) =>
  apiGet<ProjectContractor[]>(base(projectId), partyType ? { params: { partyType } } : undefined);

export const createProjectContractor = (projectId: string, partyType: ContractorPartyType, name: string) =>
  apiPost<ProjectContractor>(base(projectId), { partyType, name });
