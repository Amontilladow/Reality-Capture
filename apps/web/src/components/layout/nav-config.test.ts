import { describe, it, expect } from 'vitest';
import { companyNav, phoneTabs, projectNav, settingsNavGroup, sidebarNav, type NavViewer } from './nav-config';
import { duplicateNavTargets, type NavGroup } from './nav-visibility';

const member: NavViewer = { owner: { isOwner: false, engineeringToolsPublic: false }, toolboxRole: false, isSuperAdmin: false };
const owner: NavViewer = { owner: { isOwner: true, engineeringToolsPublic: false, realityCapture: true }, toolboxRole: true, isSuperAdmin: true };
const targets = (groups: NavGroup[]) => groups.flatMap((g) => g.items.map((i) => i.href ?? i.to));

describe('sidebar configuration', () => {
  it('lists every destination once, inside and outside a project', () => {
    for (const viewer of [member, owner]) {
      expect(duplicateNavTargets(companyNav(viewer))).toEqual([]);
      expect(duplicateNavTargets(projectNav(viewer, false))).toEqual([]);
    }
  });
  it('adds the Platform owner section and Workforce only for the people allowed them', () => {
    expect(companyNav(member).map((g) => g.id)).not.toContain('platform-owner');
    expect(companyNav(owner).map((g) => g.id)).toContain('platform-owner');
    expect(targets(companyNav(member))).not.toContain('/projects/workforce');
    expect(targets(companyNav(owner))).toContain('/projects/workforce');
  });
  it('shows a subcontractor member only RFIs and their NCRs & SORs', () => {
    expect(targets(projectNav(owner, true))).toEqual(['rfis', 'qaqc']);
    expect(phoneTabs('p1', true, false).map((t) => t.to)).toEqual(['rfis', 'qaqc']);
  });
  it('has no Reality Capture or Site capture row: it opens from its icon above the project list', () => {
    for (const viewer of [member, owner]) {
      for (const page of ['reality', 'captures', 'buildlens', 'bim']) expect(targets(projectNav(viewer, false))).not.toContain(page);
    }
  });
  it('lists the admin settings, and Email intake while it is on, for a super admin only', () => {
    expect(settingsNavGroup(false, true, false).items.map((i) => i.to)).toEqual(['ai-settings', 'email-settings', 'contact']);
    expect(settingsNavGroup(true, false, true).items.map((i) => i.to)).toEqual(['ai-settings', 'email-settings', 'contact', 'developer', 'sharepoint-integration']);
    expect(settingsNavGroup(true, true, true).items.map((i) => i.to)).toContain('email-intake');
  });
  it('keeps Company settings from a super admin who is not the platform owner', () => {
    expect(settingsNavGroup(true, false, false).items.map((i) => i.to)).toEqual(['ai-settings', 'email-settings', 'contact', 'sharepoint-integration']);
  });
  it('puts the project list above every project menu, listing nothing twice', () => {
    for (const viewer of [member, owner]) {
      expect(sidebarNav(viewer, false)[0].items[0].href).toBe('/projects');
      expect(duplicateNavTargets(sidebarNav(viewer, false))).toEqual([]);
    }
    expect(targets(sidebarNav(member, false)).filter((t) => /vault|companies|future-updates|website/.test(t))).toEqual([]);
  });
});
