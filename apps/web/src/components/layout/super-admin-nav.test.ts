import { describe, it, expect } from 'vitest';
import { withoutSuperAdminOnlyItems, type NavGroup } from './nav-visibility';

const icon = () => null as never;
const groups: NavGroup[] = [{ id: 'workspace', items: [
  { to: '', label: 'Projects', icon }, { to: 'workforce', label: 'Workforce', icon }, { to: 'library', label: 'Library', icon },
] }];

describe('super-admin-only navigation', () => {
  it('hides Workforce from everyone except a super admin', () => {
    expect(withoutSuperAdminOnlyItems(groups, false)[0].items.map((i) => i.to)).toEqual(['', 'library']);
    expect(withoutSuperAdminOnlyItems(groups, true)[0].items.map((i) => i.to)).toEqual(['', 'workforce', 'library']);
  });
});
