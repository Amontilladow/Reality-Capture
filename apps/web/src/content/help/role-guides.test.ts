import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { ROLE_GUIDE_SLUGS } from './role-guides';
import { getArticle } from './index';

describe('ROLE_GUIDE_SLUGS', () => {
  it('has an entry for every company role and no unknown roles', () => {
    expect(Object.keys(ROLE_GUIDE_SLUGS).sort()).toEqual([...COMPANY_ROLES].sort());
  });

  it('only points at articles that exist in the Help Centre', () => {
    const broken: string[] = [];
    for (const [role, slugs] of Object.entries(ROLE_GUIDE_SLUGS)) {
      for (const slug of slugs) if (!getArticle(slug)) broken.push(`${role} -> ${slug}`);
    }
    expect(broken).toEqual([]);
  });

  it('never lists the same guide twice for one role', () => {
    for (const [role, slugs] of Object.entries(ROLE_GUIDE_SLUGS)) {
      expect(new Set(slugs).size, role).toBe(slugs.length);
    }
  });

  it('gives every active role at least one guide; only the retired technical director role is empty', () => {
    const empty = Object.entries(ROLE_GUIDE_SLUGS).filter(([, slugs]) => slugs.length === 0).map(([role]) => role);
    expect(empty).toEqual(['technical_director']);
  });

  it('points admins at project creation and user invitation', () => {
    expect(ROLE_GUIDE_SLUGS.super_admin).toEqual(expect.arrayContaining(['creating-a-project', 'inviting-users', 'managing-user-roles']));
    expect(ROLE_GUIDE_SLUGS.company_admin).toEqual(expect.arrayContaining(['creating-a-project', 'inviting-users']));
    // Only the super admin manages user roles.
    expect(ROLE_GUIDE_SLUGS.company_admin).not.toContain('managing-user-roles');
  });

  it('points site roles at site-facing guides', () => {
    for (const role of ['construction_manager', 'project_engineer'] as const) {
      expect(ROLE_GUIDE_SLUGS[role]).toEqual(expect.arrayContaining(['understanding-site-role-restrictions', 'creating-an-issue', 'creating-a-pinpoint']));
    }
    expect(ROLE_GUIDE_SLUGS.qa_qc_manager).toEqual(['understanding-qa-inspections', 'creating-a-qa-inspection', 'marking-a-snag-fixed', 'verifying-a-snag']);
  });

  it('gives a real job title the same guides as the generic role it replaces', () => {
    expect(ROLE_GUIDE_SLUGS.project_director).toEqual(ROLE_GUIDE_SLUGS.project_manager);
  });
});
