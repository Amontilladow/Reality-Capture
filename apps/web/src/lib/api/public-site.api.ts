// Calls made by the public marketing pages (/status, /demo). Plain fetch on purpose: no session, no token refresh,
// and none of the app's API client, so a signed-out visitor's page stays light.

const API_BASE: string = import.meta.env.VITE_API_BASE ?? '/api/v1';

export type ComponentState = 'major_outage' | 'partial_outage' | 'degraded' | 'maintenance' | 'operational' | 'unknown';
export type DayLevel = 'none' | 'ok' | 'minor' | 'major' | 'critical' | 'maintenance';
export type IncidentImpact = 'minor' | 'major' | 'critical' | 'maintenance';
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved' | 'scheduled' | 'in_progress' | 'completed';

export interface StatusDay { date: string; uptime: number | null; level: DayLevel; incidents: string[] }
export interface StatusComponent {
  key: string; name: string; description: string; state: ComponentState; uptime90: number | null;
  lastCheckedAt: string | null; days: StatusDay[];
}
export interface IncidentUpdate { id: string; status: IncidentStatus; message: string; createdAt: string }
export interface Incident {
  id: string; title: string; impact: IncidentImpact; status: IncidentStatus; components: string[];
  startedAt: string; resolvedAt: string | null; updatedAt: string; updates: IncidentUpdate[];
}
export interface StatusSummary {
  overall: ComponentState; generatedAt: string; monitoringSince: string | null; intervalMinutes: number;
  components: StatusComponent[]; activeIncidents: Incident[]; pastIncidents: Incident[];
}

export const STATUS_API_URL = `${API_BASE}/status`;

export async function fetchStatus(signal?: AbortSignal): Promise<StatusSummary> {
  const res = await fetch(STATUS_API_URL, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Status request failed (${res.status})`);
  const body = (await res.json()) as { data: StatusSummary };
  return body.data;
}

export interface DemoRequestPayload {
  name: string; email: string; company: string; jobTitle?: string; companySize?: string; country?: string;
  phone?: string; interests?: string[]; preferredTime?: string; message?: string; website?: string; elapsedMs: number;
}

export class DemoRequestError extends Error {}

export async function sendDemoRequest(payload: DemoRequestPayload): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/demo-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new DemoRequestError('We could not reach M4OS just now. Please check your connection and try again.');
  }
  if (res.ok) return;
  if (res.status === 429) throw new DemoRequestError('Too many requests from your network. Please wait a few minutes and try again.');
  let message = 'Your request could not be sent. Please check the form and try again.';
  try {
    const body = (await res.json()) as { error?: { message?: string | string[] }; message?: string | string[] };
    const m = body.error?.message ?? body.message;
    if (res.status === 400 && m) message = Array.isArray(m) ? m.join('. ') : m;
  } catch { /* keep the generic message */ }
  throw new DemoRequestError(message);
}
