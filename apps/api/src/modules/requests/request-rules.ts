// Pure rules for company requests (leave, IT service, future types). No database here, so they are unit-tested.
import type { ItRequestData, LeaveRequestData, RequestChainAction, RequestChainEntry, RequestFieldDef, RequestLeaveType } from '@engineeringos/types';

export type ChainAction = RequestChainAction;
export type ChainEntry = RequestChainEntry;

/** Company-wide roles an admin assigns by email, plus the two resolved from the request itself. */
export const COMPANY_ROLES: Record<string, string> = {
  department_head: 'Department head',
  operations_manager: 'Operations manager',
  hr_admin_manager: 'HR & Administration manager',
  hr_manager: 'HR manager',
  general_manager: 'General manager',
  it_manager: 'IT manager',
};
/** Resolved per request: the requester's line manager (reporting line) and the project's Projects Director (optional). */
export const DYNAMIC_ROLES = ['direct_manager', 'projects_director', 'engineering_manager'] as const;

/**
 * Approval roles a person holds through their company role, without being named under Requests > Settings.
 * The Engineering Manager step also belongs to the Super Admin (Moe, 27 Dec 2026).
 */
export const ROLES_BY_COMPANY_ROLE: Record<string, readonly string[]> = {
  engineering_manager: ['engineering_manager', 'super_admin'],
  operations_manager: ['operations_manager', 'civil_operations_manager', 'mep_operations_manager'],
};
export const ALL_ROLE_KEYS = [...Object.keys(COMPANY_ROLES), ...DYNAMIC_ROLES];

export const LEAVE_CHAIN: ChainEntry[] = [
  { role: 'direct_manager', label: 'Direct Manager', action: 'approve' },
  { role: 'projects_director', label: 'Projects Director', action: 'approve', optional: true },
  { role: 'operations_manager', label: 'Operations Director', action: 'approve' },
  { role: 'hr_admin_manager', label: 'HR & Administration Manager', action: 'hr_review' },
  { role: 'general_manager', label: 'General Manager', action: 'approve' },
];
export const IT_CHAIN: ChainEntry[] = [
  { role: 'engineering_manager', label: 'Engineering Manager', action: 'approve' },
  { role: 'operations_manager', label: 'Operations Manager', action: 'approve' },
];

export const LEAVE_TYPES = ['annual', 'sick', 'unpaid', 'emergency', 'other'] as const satisfies readonly RequestLeaveType[];

export const IT_ITEMS: Record<string, { group: 'software' | 'hardware'; label: string; legacy?: boolean; extra?: boolean }> = {
  email_id: { group: 'software', label: 'Request for Email ID' },
  sim_card: { group: 'software', label: 'Request for Sim card' },
  software_install: { group: 'software', label: 'Software installation' },
  email_config: { group: 'software', label: 'Email Configuration' },
  printer_install: { group: 'software', label: 'Printer or Photocopier Installation' },
  telephone_setup: { group: 'software', label: 'Telephone System Setup' },
  access_point: { group: 'software', label: 'Access Point Configuration' },
  router_config: { group: 'software', label: 'Router Configurations' },
  switch_config: { group: 'software', label: 'Switch Configuration' },
  email_space: { group: 'software', label: 'Increase Email Space' },
  antivirus: { group: 'software', label: 'Antivirus Installation' },
  internet_issues: { group: 'software', label: 'Internet Issues' },
  telephone_issues: { group: 'software', label: 'Telephone Issues' },
  printer_issues: { group: 'software', label: 'Printer Issues' },
  share_folder: { group: 'software', label: 'Share Folder Setup' },
  license_renewal: { group: 'software', label: 'Software License Renewal' },
  format_computer: { group: 'software', label: 'Formatting Computer or Laptop' },
  replace_sim: { group: 'software', label: 'Request for Replacement Lost Sim card' },
  // Added after the paper form: the PDF prints these only when they are chosen, so the official grid stays as issued.
  autodesk_software: { group: 'software', label: 'Autodesk Software / Licence', extra: true },
  bluebeam: { group: 'software', label: 'Bluebeam Licence', extra: true },
  acc_access: { group: 'software', label: 'Autodesk Cloud (ACC) Access', extra: true },
  vpn_access: { group: 'software', label: 'VPN / Remote Access', extra: true },
  other_software: { group: 'software', label: "Other's (Be Specific)" },
  desktop_pc: { group: 'hardware', label: 'Request for Desktop PC' },
  laptop: { group: 'hardware', label: 'Request for Laptop' },
  // The combined option of the first release. Existing requests keep it and still print; the form no longer offers it.
  desktop_laptop: { group: 'hardware', label: 'Request for Desktop / Laptop', legacy: true },
  cabling: { group: 'hardware', label: 'Cabling work for Internet and telephone' },
  office_shifting: { group: 'hardware', label: 'Office Shifting' },
  fiber_shifting: { group: 'hardware', label: 'Fiber Cable Shifting' },
  wallpoints: { group: 'hardware', label: 'Requirement of Wallpoints' },
  additional_system: { group: 'hardware', label: 'Request Additional System Hardware' },
  hardware_repair: { group: 'hardware', label: 'System Hardware Repair' },
  attendance_machine: { group: 'hardware', label: 'Request for Attendance Machine' },
  monitor: { group: 'hardware', label: 'Monitor / Screen', extra: true },
  screen_extender: { group: 'hardware', label: 'Laptop Screen Extender', extra: true },
  portable_hdd: { group: 'hardware', label: 'Portable Hard Disk', extra: true },
  headphones: { group: 'hardware', label: 'Headphones', extra: true },
  ups: { group: 'hardware', label: 'UPS', extra: true },
  keyboard_mouse: { group: 'hardware', label: 'Keyboard and Mouse', extra: true },
  docking_station: { group: 'hardware', label: 'Docking Station / USB Hub', extra: true },
  webcam: { group: 'hardware', label: 'Webcam', extra: true },
  other_hardware: { group: 'hardware', label: "Other's (Be Specific)" },
};
/** Ready-made selections the form offers; the person can untick or add items before submitting. */
export const IT_BUNDLES: Record<string, { label: string; items: string[] }> = {
  new_joiner: { label: 'New joiner', items: ['email_id', 'sim_card', 'software_install'] },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** Calendar days from `from` to `to`, both included (28 Dec to 10 Jan = 14, as on the paper form). */
export function countLeaveDays(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000) + 1;
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export class RequestValidationError extends Error {}
const fail = (m: string): never => { throw new RequestValidationError(m); };

export function validateLeaveData(raw: Record<string, unknown>): LeaveRequestData {
  const leaveType = raw.leaveType as RequestLeaveType; // checked against LEAVE_TYPES on the next line
  if (!LEAVE_TYPES.includes(leaveType)) fail('Choose a type of leave.');
  if (!isIsoDate(raw.from) || !isIsoDate(raw.to)) fail('Enter valid leave dates.');
  const from = raw.from as string;
  const to = raw.to as string;
  if (to < from) fail('The end date is before the start date.');
  const days = countLeaveDays(from, to);
  if (days > 366) fail('A leave request cannot be longer than a year.');
  const replacementRequired = raw.replacementRequired === true;
  return {
    leaveType, from, to, totalDays: days,
    replacementRequired,
    replacementName: replacementRequired ? str(raw.replacementName, 150) : null,
    remarks: str(raw.remarks, 1000),
    overseasContact: str(raw.overseasContact, 60),
    overseasEmail: str(raw.overseasEmail, 255),
    overseasAddress: str(raw.overseasAddress, 300),
  };
}

/** Which discipline the request belongs to (not the site). Used for routing and for filtering lists. */
export const TEAMS: Record<string, string> = { civil: 'Civil Team', mep: 'MEP Team' };

export function validateItData(raw: Record<string, unknown>): ItRequestData {
  const items = Array.isArray(raw.items) ? [...new Set(raw.items.filter((i): i is string => typeof i === 'string'))] : [];
  if (items.length === 0) fail('Tick at least one item.');
  for (const i of items) if (!IT_ITEMS[i]) fail(`Unknown item: ${i.slice(0, 40)}`);
  if (items.includes('desktop_laptop') && (items.includes('desktop_pc') || items.includes('laptop'))) fail('Choose Desktop PC or Laptop, not the old combined option as well.');
  const team = typeof raw.team === 'string' ? raw.team : '';
  if (!TEAMS[team]) fail('Choose the responsible team: Civil or MEP.');
  if (items.includes('other_software') && !str(raw.otherSoftware, 300)) fail('Describe the other software request.');
  if (items.includes('other_hardware') && !str(raw.otherHardware, 300)) fail('Describe the other hardware request.');
  const employeeNo = str(raw.employeeNo, 40) ?? fail('Enter your employee number.');
  const email = str(raw.email, 255);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('Enter a valid email address.');
  return {
    employeeNo,
    email: email as string,
    designation: str(raw.designation, 120),
    mobile: str(raw.mobile, 50),
    items,
    team,
    reason: str(raw.reason, 200),
    softwarePurpose: str(raw.softwarePurpose, 1000),
    hardwarePurpose: str(raw.hardwarePurpose, 1000),
    otherSoftware: str(raw.otherSoftware, 300),
    otherHardware: str(raw.otherHardware, 300),
  };
}

export type FieldDef = RequestFieldDef;
export const FIELD_TYPES = ['text', 'textarea', 'date', 'number', 'select', 'checkbox'];

/** Future request types: validated against the field list the admin defined, unknown keys dropped. */
export function validateGenericData(raw: Record<string, unknown>, fields: FieldDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = raw[f.key];
    const empty = v === undefined || v === null || v === '' || v === false;
    if (empty) { if (f.required && f.type !== 'checkbox') fail(`${f.label} is required.`); continue; }
    if (f.type === 'date') { if (!isIsoDate(v)) fail(`${f.label} must be a valid date.`); out[f.key] = v; }
    else if (f.type === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${f.label} must be a number.`); out[f.key] = v; }
    else if (f.type === 'checkbox') out[f.key] = v === true;
    else if (f.type === 'select') { if (typeof v !== 'string' || !(f.options ?? []).includes(v)) fail(`${f.label}: choose one of the listed options.`); out[f.key] = v; }
    else out[f.key] = str(v, f.type === 'textarea' ? 4000 : 300);
  }
  return out;
}

export interface ResolvedStep { seq: number; role: string; label: string; action: ChainAction; userId: string | null }

/**
 * Turns a type's chain into the steps of one request. `direct` is the requester's line manager (or null) and
 * `projectDirectors` the Projects Directors set for the project. An optional step with nobody assigned is
 * dropped; a step in the chain that has no named person yet is kept and filled by the company role holders.
 * A direct_manager step with no reporting line goes to the Engineering Manager / Super Admin.
 */
export function buildSteps(chain: ChainEntry[], ctx: { direct: string | null; projectDirectors: string[] }): ResolvedStep[] {
  const steps: ResolvedStep[] = [];
  for (const c of chain) {
    if (c.role === 'projects_director') {
      if (ctx.projectDirectors.length === 0) { if (c.optional) continue; }
    }
    let role = c.role;
    let userId: string | null = null;
    if (c.role === 'direct_manager') {
      if (ctx.direct) userId = ctx.direct; else role = 'engineering_manager';
    }
    steps.push({ seq: steps.length + 1, role, label: c.label, action: c.action, userId });
  }
  return steps;
}

/** May this user act on an active step? Named person, project director for the project, or a holder of the company role. */
export function canActOnStep(
  step: { role: string; userId: string | null },
  actor: { id: string; email: string },
  heldRoles: Set<string>,
  projectDirectorIds: string[],
): boolean {
  if (step.userId) return step.userId === actor.id;
  if (step.role === 'projects_director') return projectDirectorIds.includes(actor.id);
  return heldRoles.has(step.role);
}

export const DEFAULT_TYPES = [
  { slug: 'leave', name: 'Leave application', kind: 'leave', formCode: 'HR 5.1 Rev.01 Nov.2025', brand: 'm4', chain: LEAVE_CHAIN, sortOrder: 1 },
  { slug: 'it-service', name: 'IT service request', kind: 'it', formCode: 'Mfour-HR 001 Rev.00 Jan 2025', brand: 'mfour', chain: IT_CHAIN, sortOrder: 2 },
] as const;
