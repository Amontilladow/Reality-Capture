// What an outside party (client, consultants, cost consultant, subcontractor) may reach on one project. The super admin
// chooses it per company slot and module (owner, 2 Jan 2027). It only narrows: a position's own rights still apply.
import { COMPANY_ROLE_PICKER_GROUPS, isOutsideParty, type CompanyRole } from './user.types';
import type { ProjectOrganizationSlot } from './rfi.types';

export type OutsideSlot = Exclude<ProjectOrganizationSlot, 'main_contractor'>;

export const ACCESS_LEVELS = ['none', 'read', 'write'] as const;
export type AccessLevel = typeof ACCESS_LEVELS[number];
export const ACCESS_LEVEL_LABELS: Record<AccessLevel, string> = { none: 'No access', read: 'Read', write: 'Read and write' };

/** Each module and the addresses below projects/:id/ it stands for. Anything not listed is closed to outside parties. */
export const EXTERNAL_MODULES = [
  { key: 'rfis', label: 'RFIs', paths: ['rfis'] },
  { key: 'drawings', label: 'Floor plans', paths: ['drawings'] },
  { key: 'documents', label: 'Documents Hub', paths: ['site-drawings', 'site-drawing-packages', 'site-drawing-bulk-status', 'contractors', 'documents'] },
  { key: 'issues', label: 'Issues and snags', paths: ['issues', 'snag-items'] },
  { key: 'qaqc', label: 'QA/QC and inspections', paths: ['qaqc', 'qa-inspections'] },
  { key: 'submittals', label: 'Submittals', paths: ['submittals'] },
  { key: 'transmittals', label: 'Transmittals', paths: ['transmittals'] },
  { key: 'bim', label: 'BIM models', paths: ['bim'] },
  { key: 'reports', label: 'Reports', paths: ['reports', 'progress-reports'] },
] as const;

export type ExternalModule = typeof EXTERNAL_MODULES[number]['key'];
export type ModuleAccess = Partial<Record<ExternalModule, AccessLevel>>;

/** The most a slot can be given. The subcontractor rules already refuse a subcontractor the rest. */
export const offeredLevels = (slot: OutsideSlot, module: ExternalModule): readonly AccessLevel[] => {
  if (slot !== 'subcontractor') return ACCESS_LEVELS;
  if (module === 'drawings') return ['none', 'read'];
  return ['rfis', 'issues', 'submittals', 'qaqc'].includes(module) ? ACCESS_LEVELS : ['none'];
};

/** Before the super admin chooses: consultants and subcontractors get RFIs; the client and cost consultant get nothing. */
export const defaultAccess = (slot: OutsideSlot): ModuleAccess => (slot === 'client' || slot === 'cost_consultant' ? {} : { rfis: 'write' });

const SLOT_OF_GROUP: Record<string, OutsideSlot> = { view_only: 'client', pmc: 'pmc', ldc: 'ldc', structural_checker: 'ldc', supervision: 'supervision', cost_consultant: 'cost_consultant' };

/** The outside slot a position belongs to, or undefined for the main contractor's own positions. */
export function outsideSlotOfRole(role: CompanyRole | null | undefined): OutsideSlot | undefined {
  if (!role || !isOutsideParty(role)) return undefined;
  const group = COMPANY_ROLE_PICKER_GROUPS.find((g) => g.roles.includes(role))!.id;
  return group.startsWith('sub_') ? 'subcontractor' : SLOT_OF_GROUP[group];
}

/** Whether this access allows a request to the address below projects/:id/ ('' is the project itself). */
export function accessAllows(access: ModuleAccess, method: string, path: string): boolean {
  const reading = method === 'GET' || method === 'HEAD';
  const [first = ''] = path.split('/');
  // Names and parties are on every screen; my-access answers only about the caller.
  if (reading && /^(|members|assignable-members|organizations|organizations\/members|my-access|my-access\/modules|hierarchy)$/.test(path)) return true;
  const enough = (m: ExternalModule) => access[m] === 'write' || (reading && access[m] === 'read');
  // Photos on issues and inspections are stored as captures.
  if (first === 'captures') return enough('issues') || enough('qaqc');
  const module = EXTERNAL_MODULES.find((m) => (m.paths as readonly string[]).includes(first));
  return !!module && enough(module.key);
}

export interface MyModuleAccess { slot: OutsideSlot; modules: ModuleAccess }
