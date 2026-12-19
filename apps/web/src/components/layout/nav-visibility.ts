import type { Animation } from 'react-useanimations';

type NavIcon = (props: { className?: string }) => JSX.Element;
export interface NavItem { anim?: Animation; to: string; /** Absolute path outside the base path (e.g. /mail). */ href?: string; label: string; icon: NavIcon; end?: boolean }
export interface NavGroup { anim?: Animation; id: string; heading?: string; icon?: NavIcon; items: NavItem[] }

// Navigation visibility for owner-only areas. This is presentation only: the API re-authorises every request
// (PlatformOwnerGuard answers 404 to anyone else), so a stale or wrong value here can never grant access.
//  - Toolbox (GIS preparation) are shown to the Platform Owner, or to everyone if the owner has switched
//    ENGINEERING_TOOLS_PUBLIC on; the tool itself is untouched.
//  - The Private Vault entry is drawn for the Platform Owner only.
export function applyOwnerNav(groups: NavGroup[], status: { isOwner: boolean; engineeringToolsPublic: boolean } | undefined, ownerGroup: NavGroup): NavGroup[] {
  const isOwner = status?.isOwner === true;
  const toolsVisible = isOwner || status?.engineeringToolsPublic === true;
  const visible = groups.filter((g) => g.id !== 'engineering-tools' || toolsVisible);
  return isOwner
    ? [...visible, ownerGroup]
    : visible;
}


// Tabs only a super admin sees: Workforce, Company settings and SharePoint integration. Presentation only; the
// routes redirect everyone else and the API re-authorises every request.
export const SUPER_ADMIN_ONLY_NAV = new Set(['workforce', 'developer', 'sharepoint-integration']);
export function withoutSuperAdminOnlyItems(groups: NavGroup[], isSuperAdmin: boolean): NavGroup[] {
  if (isSuperAdmin) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !SUPER_ADMIN_ONLY_NAV.has(i.to)) }));
}

// Adds Mail to the Team & messages group, right after Messages, while the
// Mail Centre is enabled (the API answers 404 otherwise).
export function withMail(groups: NavGroup[], enabled: boolean, mail: NavItem): NavGroup[] {
  if (!enabled) return groups;
  return groups.map((g) => (g.id === 'team' ? { ...g, items: [g.items[0], mail, ...g.items.slice(1)] } : g));
}

// Every destination appears once in a sidebar (user test 19 Dec 2026: Share
// files and the calendar were each listed twice). Used by the tests.
export function duplicateNavTargets(groups: NavGroup[]): string[] {
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const g of groups) for (const i of g.items) {
    const key = i.href ?? i.to;
    if (seen.has(key)) dupes.push(key); else seen.add(key);
  }
  return dupes;
}
