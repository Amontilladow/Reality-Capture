import { describe, expect, it } from 'vitest';
import { companyNav, outsideMayOpen, outsideSettings, phoneTabs, settingsNavGroup } from './nav-config';

const id = '11111111-1111-4111-8111-111111111111';
const viewer = { owner: undefined, toolboxRole: false, isSuperAdmin: false, companyRole: 'pmc_civil_engineer' as const };

describe('outside accounts', () => {
  it('are offered no company pages', () => {
    expect(companyNav(viewer).flatMap((g) => g.items).map((i) => i.label)).toEqual(['Projects']);
    expect(outsideSettings(settingsNavGroup(false, false, false)).items.map((i) => i.to)).toEqual(['contact']);
    expect(phoneTabs(undefined, false, false, 'pmc_civil_engineer').map((i) => i.label)).toEqual(['Projects']);
  });

  it.each(['/projects', '/notifications', '/projects/contact', `/projects/${id}`, `/projects/${id}/rfis/x`])('may open %s', (path) => {
    expect(outsideMayOpen(path)).toBe(true);
  });

  it.each(['/mail', '/projects/library', '/projects/messages', `/projects/${id}/library`, `/projects/${id}/meetings`, `/projects/${id}/nexus`])('may not open %s', (path) => {
    expect(outsideMayOpen(path)).toBe(false);
  });
});
