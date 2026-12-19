import { describe, it, expect } from 'vitest';
import { duplicateNavTargets, withMail, type NavGroup } from './nav-visibility';

const icon = () => null as never;
const mail = { to: 'mail', href: '/mail', label: 'Mail', icon };
const groups: NavGroup[] = [
  { id: 'team', heading: 'Team & messages', items: [{ to: 'messages', href: '/projects/messages', label: 'Messages', icon }, { to: 'workforce', href: '/projects/workforce', label: 'Workforce', icon }] },
  { id: 'files', heading: 'Files', items: [{ to: 'library', label: 'Engineering library', icon }, { to: 'share', href: '/projects/share', label: 'Share files', icon }] },
];

// User test 19 Dec 2026: Share files and the calendar were each listed twice,
// and Mail disappeared inside a project.
describe('sidebar', () => {
  it('adds Mail right after Messages only while the Mail Centre is on', () => {
    expect(withMail(groups, true, mail)[0].items.map((i) => i.label)).toEqual(['Messages', 'Mail', 'Workforce']);
    expect(withMail(groups, false, mail)[0].items.map((i) => i.label)).toEqual(['Messages', 'Workforce']);
  });
  it('finds a destination listed twice', () => {
    expect(duplicateNavTargets(groups)).toEqual([]);
    expect(duplicateNavTargets([...groups, { id: 'tools', items: [{ to: 'share', href: '/projects/share', label: 'Share files', icon }] }])).toEqual(['/projects/share']);
  });
});
