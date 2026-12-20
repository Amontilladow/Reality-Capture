import { describe, it, expect } from 'vitest';
import { duplicateNavTargets, isNavItemActive, type NavGroup } from './nav-visibility';

const icon = () => null as never;
const inbox = { to: 'messages', href: '/projects/messages', label: 'Inbox', icon, alsoActive: ['/mail'] };
const groups: NavGroup[] = [
  { id: 'team', heading: 'Team & messages', items: [inbox, { to: 'workforce', href: '/projects/workforce', label: 'Workforce', icon }] },
  { id: 'library', items: [{ to: 'library', label: 'Library', icon }] },
  { id: 'engineering-tools', heading: 'Toolbox', items: [{ to: 'share', href: '/projects/share', label: 'Share files', icon }] },
];

// User test 19 Dec 2026: Share files and the calendar were each listed twice,
// and Mail and Messages were two separate inboxes.
describe('sidebar', () => {
  it('has one Inbox row that is current on team messages and on email', () => {
    expect(isNavItemActive('/projects/messages', '/projects', inbox)).toBe(true);
    expect(isNavItemActive('/mail', '/projects', inbox)).toBe(true);
    expect(isNavItemActive('/mail/', '/projects', inbox)).toBe(true);
    expect(isNavItemActive('/mailbox', '/projects', inbox)).toBe(false);
    expect(isNavItemActive('/projects/workforce', '/projects', inbox)).toBe(false);
  });
  it('matches a row inside a project by its relative path', () => {
    const item = { to: 'issues', label: 'Issues', icon };
    expect(isNavItemActive('/projects/p1/issues/abc', '/projects/p1', item)).toBe(true);
    expect(isNavItemActive('/projects/p1', '/projects/p1', { to: '', label: 'Overview', icon, end: true })).toBe(true);
  });
  it('finds a destination listed twice', () => {
    expect(duplicateNavTargets(groups)).toEqual([]);
    expect(duplicateNavTargets([...groups, { id: 'tools', items: [{ to: 'share', href: '/projects/share', label: 'Share files', icon }] }])).toEqual(['/projects/share']);
  });
});
