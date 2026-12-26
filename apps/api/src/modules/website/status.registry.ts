// The parts of M4OS the public status page (www.m4os.com/status) reports on.
//
// Each component is probed every 5 minutes by StatusProbeService and the result kept in status_checks. Names and
// descriptions are written for customers: they say what a person would notice, never an internal host name.

export const STATUS_COMPONENTS = [
  { key: 'website', name: 'Website', description: 'www.m4os.com, sign-in and the public pages' },
  { key: 'api', name: 'Application and API', description: 'The M4OS app, the Public API and the MCP endpoint' },
  { key: 'database', name: 'Project data', description: 'Issues, RFIs, drawings, documents and every other record' },
  { key: 'storage', name: 'File storage', description: 'Uploads and downloads of drawings, photos, 360° captures and models' },
  { key: 'jobs', name: 'Background processing', description: 'Notifications, drawing imports, BIM model processing and webhooks' },
  { key: 'ai', name: 'AI assistant', description: 'The assistant and reading of drawing title blocks' },
] as const;

export type StatusComponentKey = typeof STATUS_COMPONENTS[number]['key'];
export const STATUS_COMPONENT_KEYS: readonly StatusComponentKey[] = STATUS_COMPONENTS.map((c) => c.key);

export const INCIDENT_IMPACTS = ['minor', 'major', 'critical', 'maintenance'] as const;
export type IncidentImpact = typeof INCIDENT_IMPACTS[number];

// Incident statuses (investigating to resolved) and maintenance statuses (scheduled to completed), as on the status
// pages of the large construction platforms (Procore, Autodesk Construction Cloud), which all use this vocabulary.
export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved'] as const;
export const MAINTENANCE_STATUSES = ['scheduled', 'in_progress', 'completed'] as const;
export const ALL_INCIDENT_STATUSES = [...INCIDENT_STATUSES, ...MAINTENANCE_STATUSES] as const;
export type IncidentStatus = typeof ALL_INCIDENT_STATUSES[number];
export const CLOSED_STATUSES: ReadonlySet<IncidentStatus> = new Set<IncidentStatus>(['resolved', 'completed']);

/** Live state of one component, worst first. */
export type ComponentState = 'major_outage' | 'partial_outage' | 'degraded' | 'maintenance' | 'operational' | 'unknown';
const STATE_RANK: Record<ComponentState, number> = {
  major_outage: 5, partial_outage: 4, degraded: 3, maintenance: 2, operational: 1, unknown: 0,
};
export const worstState = (states: ComponentState[]): ComponentState =>
  states.reduce<ComponentState>((w, s) => (STATE_RANK[s] > STATE_RANK[w] ? s : w), 'unknown');

/** What an open incident of a given impact does to the components it names. */
export function stateForImpact(impact: IncidentImpact, status: IncidentStatus): ComponentState {
  if (impact === 'maintenance') return status === 'in_progress' ? 'maintenance' : 'operational';
  if (impact === 'critical') return 'major_outage';
  if (impact === 'major') return 'partial_outage';
  return 'degraded';
}

export const PROBE_INTERVAL_MINUTES = 5;
export const SLOTS_PER_DAY = (24 * 60) / PROBE_INTERVAL_MINUTES;
/** A component whose newest check is older than this is shown as "unknown", not as operational. */
export const STALE_AFTER_MINUTES = 20;
export const HISTORY_DAYS = 90;
export const RETENTION_DAYS = 100;
