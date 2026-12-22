import { describe, it, expect } from 'vitest';
import { applyOwnerNav as apply } from './nav-visibility';

const icon = () => null as never;
const groups = [
  { id: 'overview', items: [{ to: '', label: 'Overview', icon }] },
  { id: 'engineering-library', items: [{ to: 'library', label: 'Engineering library', icon }] },
  { id: 'engineering-tools', heading: 'Toolbox', items: [{ to: 'gis-prep', label: 'GIS preparation', icon }] },
];
const ownerGroup = { id: 'platform-owner', heading: 'Platform owner', items: [{ to: 'vault', label: 'Private vault', icon }] };
const applyOwnerNav = (g: typeof groups, s?: { isOwner: boolean; engineeringToolsPublic: boolean }) => apply(g, s, ownerGroup);
const ids = (g: { id: string }[]) => g.map((x) => x.id);

describe('applyOwnerNav (presentation only; the API enforces the real rule)', () => {
  it('ordinary users: Library stays, Toolbox and the Vault are not drawn', () => {
    for (const s of [undefined, { isOwner: false, engineeringToolsPublic: false }]) {
      expect(ids(applyOwnerNav(groups, s))).toEqual(['overview', 'engineering-library']);
    }
  });
  it('Platform Owner: Toolbox preserved and the Vault added', () => {
    expect(ids(applyOwnerNav(groups, { isOwner: true, engineeringToolsPublic: false }))).toEqual(['overview', 'engineering-library', 'engineering-tools', 'platform-owner']);
  });
  it('when the owner opens engineering tools to everyone, they return for ordinary users, still without the Vault', () => {
    expect(ids(applyOwnerNav(groups, { isOwner: false, engineeringToolsPublic: true }))).toEqual(['overview', 'engineering-library', 'engineering-tools']);
  });
  // Share files moved into Toolbox (Moe, 19 Dec 2026) and stays there for
  // everyone, even while the rest of the Toolbox is owner-only.
  it('ordinary users keep Share files in the Toolbox, without the owner-only tools', () => {
    const withShare = [...groups.slice(0, 2), { ...groups[2], items: [...groups[2].items, { to: 'share', label: 'Share files', icon }] }];
    const out = applyOwnerNav(withShare, { isOwner: false, engineeringToolsPublic: false });
    expect(ids(out)).toEqual(['overview', 'engineering-library', 'engineering-tools']);
    expect(out[2].items.map((i) => i.label)).toEqual(['Share files']);
    const owner = applyOwnerNav(withShare, { isOwner: true, engineeringToolsPublic: false });
    expect(owner[2].items.map((i) => i.label)).toEqual(['GIS preparation', 'Share files']);
  });
  it('the technical and BIM team sees the Toolbox (but never the Vault) even while it is owner-only', () => {
    const out = apply(groups, { isOwner: false, engineeringToolsPublic: false }, ownerGroup, true);
    expect(ids(out)).toEqual(['overview', 'engineering-library', 'engineering-tools']);
  });
});
