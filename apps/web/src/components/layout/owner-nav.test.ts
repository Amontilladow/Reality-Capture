import { describe, it, expect } from 'vitest';
import { applyOwnerNav as apply } from './nav-visibility';

const icon = () => null as never;
const groups = [
  { id: 'overview', items: [{ to: '', label: 'Overview', icon }] },
  { id: 'engineering-library', items: [{ to: 'library', label: 'Engineering library', icon }] },
  { id: 'engineering-tools', heading: 'Engineering tools', items: [{ to: 'gis-prep', label: 'GIS preparation', icon }] },
];
const ownerGroup = { id: 'platform-owner', heading: 'Platform owner', items: [{ to: 'vault', label: 'Private vault', icon }] };
const applyOwnerNav = (g: typeof groups, s?: { isOwner: boolean; engineeringToolsPublic: boolean }) => apply(g, s, ownerGroup);
const ids = (g: { id: string }[]) => g.map((x) => x.id);

describe('applyOwnerNav (presentation only; the API enforces the real rule)', () => {
  it('ordinary users: Library stays, Engineering tools and the Vault are not drawn', () => {
    for (const s of [undefined, { isOwner: false, engineeringToolsPublic: false }]) {
      expect(ids(applyOwnerNav(groups, s))).toEqual(['overview', 'engineering-library']);
    }
  });
  it('Platform Owner: Engineering tools preserved and the Vault added', () => {
    expect(ids(applyOwnerNav(groups, { isOwner: true, engineeringToolsPublic: false }))).toEqual(['overview', 'engineering-library', 'engineering-tools', 'platform-owner']);
  });
  it('when the owner opens engineering tools to everyone, they return for ordinary users, still without the Vault', () => {
    expect(ids(applyOwnerNav(groups, { isOwner: false, engineeringToolsPublic: true }))).toEqual(['overview', 'engineering-library', 'engineering-tools']);
  });
});
