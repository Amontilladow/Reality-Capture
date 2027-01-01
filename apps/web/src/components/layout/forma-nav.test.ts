import { describe, expect, it } from 'vitest';
import { companyNav, projectNav, type NavViewer } from './nav-config';
import { isNavItemActive } from './nav-visibility';

const viewer = (isOwner: boolean, companyRole?: NavViewer['companyRole']): NavViewer => ({ owner: { isOwner, engineeringToolsPublic: false, realityCapture: isOwner }, toolboxRole: false, isSuperAdmin: false, companyRole });
const ids = (v: NavViewer) => projectNav(v, false).map((g) => g.id);

describe('FORMA row', () => {
  it('sits right after Nexus and Reality Capture for the platform owner, in every department order', () => {
    for (const role of [undefined, 'structural_engineer', 'construction_manager', 'project_director', 'qaqc_engineer'] as const) {
      const got = ids(viewer(true, role));
      const at = got.indexOf('forma');
      expect(at, String(role)).toBe(Math.max(got.indexOf('nexus'), got.indexOf('reality-capture')) + 1);
    }
    expect(companyNav(viewer(true)).some((g) => g.id === 'forma')).toBe(true);
  });

  it('is not drawn for anyone else', () => {
    expect(ids(viewer(false))).not.toContain('forma');
    expect(companyNav(viewer(false)).some((g) => g.id === 'forma')).toBe(false);
  });

  it('lights FORMA, not Products, on a FORMA page', () => {
    const rows = projectNav(viewer(true), false).flatMap((g) => g.items);
    const lit = rows.filter((i) => isNavItemActive('/projects/products/forma/walls', '/projects/abc', i)).map((i) => i.label);
    expect(lit).toEqual(['FORMA']);
  });
});
