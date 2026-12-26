import { apiDelete, apiGet, apiPatch, apiPost } from './client';
import type { Incident, IncidentImpact, IncidentStatus } from './public-site.api';

// The Platform Owner's Website screens: demo requests from www.m4os.com/demo and the incidents shown on
// www.m4os.com/status. The API answers 404 to anyone else.

export type DemoStatus = 'new' | 'contacted' | 'scheduled' | 'completed' | 'closed';
export interface DemoRequest {
  id: string; name: string; email: string; company: string; jobTitle: string | null; companySize: string | null;
  country: string | null; phone: string | null; interests: string[]; preferredTime: string | null; message: string | null;
  status: DemoStatus; ownerNotes: string | null; createdAt: string; updatedAt: string;
}

export const listDemoRequests = () => apiGet<DemoRequest[]>('/platform/website/demo-requests');
export const updateDemoRequest = (id: string, body: { status?: DemoStatus; ownerNotes?: string }) =>
  apiPatch<DemoRequest>(`/platform/website/demo-requests/${id}`, body);

export interface NewIncident {
  title: string; impact: IncidentImpact; status?: IncidentStatus; components: string[]; message: string; startedAt?: string;
}
export const listIncidents = () => apiGet<Incident[]>('/platform/website/incidents');
export const createIncident = (body: NewIncident) => apiPost<Incident>('/platform/website/incidents', body);
export const addIncidentUpdate = (id: string, body: { status: IncidentStatus; message: string }) =>
  apiPost<Incident>(`/platform/website/incidents/${id}/updates`, body);
export const deleteIncident = (id: string) => apiDelete<{ message: string }>(`/platform/website/incidents/${id}`);
