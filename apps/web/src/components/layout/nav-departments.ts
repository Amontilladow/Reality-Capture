// The project sidebar by department (owner, 31 Dec 2026): each sees its own work first. Order and clutter only; hiding a
// row removes no access, and the API decides what anyone may do.
import { SECTION_7_VIEW_ONLY_COMPANY_ROLES, getOrgCategory, type CompanyRole } from '@engineeringos/types';
import { OPEN_TOOLBOX_ITEMS, type NavGroup, type NavItem } from './nav-visibility';

export type Department = 'engineering' | 'construction' | 'management' | 'qaqc' | 'qs';

const QS_ROLES: readonly CompanyRole[] = ['quantity_surveyor', 'senior_quantity_surveyor', 'commercial_manager'];

/** undefined for everyone else (administrators, client, consultants): they keep the standard sidebar. */
export function departmentOf(role: CompanyRole | undefined): Department | undefined {
  if (!role) return undefined;
  if (QS_ROLES.includes(role)) return 'qs';
  if (SECTION_7_VIEW_ONLY_COMPANY_ROLES.includes(role)) return 'management';
  switch (getOrgCategory(role)) {
    case 'engineering_team':
    case 'engineering_manager':
    case 'document_control': return 'engineering';
    case 'construction_team': return 'construction';
    case 'qaqc_team': return 'qaqc';
    default: return undefined;
  }
}

// A row is a whole group of the standard sidebar (by id), one page on its own, or the Quality group in this order.
type Row = string | { page: string } | { quality: string[] };

const WORK: Record<Department, Row[]> = {
  engineering: ['overview', 'drawings', { page: 'rfis' }, 'reality-capture', 'nexus', 'issues', { quality: ['qaqc', 'snagging'] }, 'reporting'],
  construction: ['overview', 'issues', { quality: ['snagging', 'qaqc'] }, 'drawings', { page: 'rfis' }, 'nexus', 'reality-capture', 'reporting'],
  management: ['overview', 'reporting', 'nexus', 'reality-capture', 'issues', { quality: ['snagging', 'qaqc', 'rfis'] }, 'drawings'],
  qaqc: ['overview', { quality: ['qaqc', 'snagging'] }, 'issues', 'drawings', 'reality-capture', { page: 'rfis' }, 'reporting', 'nexus'],
  qs: ['overview', 'nexus', 'drawings', { page: 'rfis' }, 'reality-capture', 'reporting', 'issues', { quality: ['snagging', 'qaqc'] }],
};

// Below the work rows, the same for everyone.
const TAIL = ['library', 'team', 'my-workspace', 'engineering-tools', 'intelligence'];

export function forDepartment(groups: NavGroup[], department: Department | undefined): NavGroup[] {
  if (!department) return groups;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const quality = byId.get('project');
  const page = (to: string): NavItem => quality!.items.find((i) => i.to === to)!;
  const work = WORK[department].map((row): NavGroup => {
    if (typeof row === 'string') return byId.get(row)!;
    if ('page' in row) return { id: row.page, items: [page(row.page)] };
    return { ...quality!, items: row.quality.map(page) };
  });
  const tail = TAIL.flatMap((id): NavGroup[] => {
    const group = byId.get(id);
    if (!group || (department === 'management' && id === 'library')) return [];
    // Site and management keep the tools that are for everyone, not the engineering ones.
    if (id === 'engineering-tools' && (department === 'construction' || department === 'management')) {
      return [{ ...group, items: group.items.filter((i) => OPEN_TOOLBOX_ITEMS.has(i.to) || i.to === 'peditor' || i.to === 'reclaim') }];
    }
    return [group];
  });
  // Anything added to the standard sidebar later (the platform owner's section) is kept.
  const placed = new Set(['project', ...TAIL, ...WORK[department].filter((r): r is string => typeof r === 'string')]);
  return [...work, ...tail, ...groups.filter((g) => !placed.has(g.id))];
}

/** The phone tab bar inside a project: each department's four most used pages. */
export const PHONE_TABS: Partial<Record<Department, string[]>> = {
  construction: ['', 'issues', 'snagging', 'qaqc'],
  management: ['', 'progress-report', 'risk', 'issues'],
  qaqc: ['', 'qaqc', 'snagging', 'issues'],
  qs: ['', 'nexus', 'rfis', 'progress-report'],
};
