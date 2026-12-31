import { describe, it, expect } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { phoneTabs, projectNav, type NavViewer } from './nav-config';
import { departmentOf } from './nav-departments';
import { duplicateNavTargets } from './nav-visibility';

const viewer = (companyRole?: NavViewer['companyRole']): NavViewer =>
  ({ owner: { isOwner: false, engineeringToolsPublic: false, realityCapture: true }, toolboxRole: true, isSuperAdmin: false, companyRole });
const pages = (role?: NavViewer['companyRole']) => projectNav(viewer(role), false).flatMap((g) => g.items.map((i) => i.to));

describe('the project sidebar by department', () => {
  it.each([
    ['civil_engineer', 'engineering'], ['engineering_manager', 'engineering'], ['project_document_controller', 'engineering'],
    ['project_manager', 'construction'], ['general_manager', 'management'], ['civil_operations_manager', 'management'],
    ['qaqc_engineer', 'qaqc'], ['quantity_surveyor', 'qs'], ['company_admin', undefined], ['client_representative', undefined],
  ] as const)('%s belongs to %s', (role, department) => expect(departmentOf(role)).toBe(department));

  it('lists no page twice and offers no page the standard sidebar lacks, for every title', () => {
    const standard = new Set(pages());
    for (const role of COMPANY_ROLES) {
      expect(duplicateNavTargets(projectNav(viewer(role), false))).toEqual([]);
      for (const page of pages(role)) expect(standard).toContain(page);
    }
  });

  it('keeps every work page for every department', () => {
    for (const role of ['civil_engineer', 'project_manager', 'general_manager', 'qaqc_engineer', 'quantity_surveyor'] as const) {
      expect(pages(role)).toEqual(expect.arrayContaining(['', 'site-drawings', 'issues', 'snagging', 'qaqc', 'rfis', 'nexus', 'reality', 'progress-report']));
    }
  });

  it('starts each with its own work', () => {
    expect(pages('civil_engineer').slice(0, 3)).toEqual(['', 'site-drawings', 'rfis']);
    expect(pages('project_manager').slice(0, 3)).toEqual(['', 'issues', 'snagging']);
    expect(pages('general_manager').slice(0, 3)).toEqual(['', 'progress-report', 'nexus']);
    expect(pages('qaqc_engineer').slice(0, 3)).toEqual(['', 'qaqc', 'snagging']);
    expect(pages('quantity_surveyor').slice(0, 3)).toEqual(['', 'nexus', 'site-drawings']);
  });

  it('leaves management without the Library and the engineering tools', () => {
    expect(pages('general_manager')).not.toContain('library');
    expect(pages('general_manager')).not.toContain('gis-prep');
    expect(pages('general_manager')).toContain('share');
    expect(pages('project_manager')).toContain('library');
    expect(pages('civil_engineer')).toContain('gis-prep');
  });

  it('gives phones four tabs of their own', () => {
    expect(phoneTabs('p1', false, false, 'general_manager').map((t) => t.to)).toEqual(['', 'progress-report', 'risk', 'issues']);
    expect(phoneTabs('p1', false, false, 'civil_engineer').map((t) => t.to)).toEqual(['', 'issues', 'rfis', 'risk']);
    expect(phoneTabs('p1', true, false, 'general_manager').map((t) => t.to)).toEqual(['rfis', 'qaqc']);
  });
});
