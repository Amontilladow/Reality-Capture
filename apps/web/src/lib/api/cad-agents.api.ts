import { apiGet, apiPatch, apiPost } from './client';
import type { CadAgent, CadAgentPolicy, CadEnrollmentCode, CadJob } from '@engineeringos/types';
export type { CadAgent, CadAgentPolicy, CadEnrollmentCode, CadJob, CadJobStatus, CadQcRow } from '@engineeringos/types';
export { CAD_JOB_STATUS_LABEL, CAD_JOB_OPEN_STATUSES } from '@engineeringos/types';

// The engineer's side: DWG conversion and the official ADM QC for one GIS preparation run.
const jobsBase = (projectId: string, gisJobId: string) => `/projects/${projectId}/gis-prep/jobs/${gisJobId}/cad-jobs`;

export const listCadJobs = (projectId: string, gisJobId: string) => apiGet<CadJob[]>(jobsBase(projectId, gisJobId));
export const getCadJob = (projectId: string, gisJobId: string, cadJobId: string) => apiGet<CadJob>(`${jobsBase(projectId, gisJobId)}/${cadJobId}`);
export const sendToCadWorkstation = (projectId: string, gisJobId: string, outputPaths?: string[]) =>
  apiPost<CadJob[]>(jobsBase(projectId, gisJobId), outputPaths?.length ? { outputPaths } : {});

// Administration of CAD workstations (company administrators; owner-only while engineering tools are private).
export const listCadAgents = () => apiGet<CadAgent[]>('/cad-agents');
export const createEnrollmentCode = (label?: string) => apiPost<CadEnrollmentCode>('/cad-agents/enrollment-codes', label ? { label } : {});
export const updateCadAgent = (id: string, body: { enabled?: boolean; policy?: CadAgentPolicy }) => apiPatch<CadAgent>(`/cad-agents/${id}`, body);
export const revokeCadAgent = (id: string, reason?: string) => apiPost<CadAgent>(`/cad-agents/${id}/revoke`, reason ? { reason } : {});
export const listCadQueue = (view: 'queue' | 'failed' | 'recent') => apiGet<CadJob[]>(`/cad-agents/jobs?view=${view}`);
export const retryCadJob = (id: string) => apiPost<CadJob>(`/cad-agents/jobs/${id}/retry`, {});
export const cancelCadJob = (id: string) => apiPost<CadJob>(`/cad-agents/jobs/${id}/cancel`, {});
