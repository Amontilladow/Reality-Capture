import type { Animation } from 'react-useanimations';

type NavIcon = (props: { className?: string }) => JSX.Element;
export interface NavItem { anim?: Animation; to: string; /** Absolute path outside the base path (e.g. /mail). */ href?: string; label: string; icon: NavIcon; end?: boolean; /** Other paths that light this row too: absolute (Inbox: /mail) or relative to the project (Reports: risk). */ alsoActive?: string[] }
export interface NavGroup { anim?: Animation; id: string; heading?: string; icon?: NavIcon; items: NavItem[] }

// Navigation visibility for owner-only areas. This is presentation only: the API re-authorises every request
// (PlatformOwnerGuard answers 404 to anyone else), so a stale or wrong value here can never grant access.
//  - Toolbox (GIS preparation) are shown to the Platform Owner, or to everyone if the owner has switched
//    ENGINEERING_TOOLS_PUBLIC on; the tool itself is untouched.
//  - The Private Vault entry is drawn for the Platform Owner only.
// Toolbox items everyone sees, whatever the owner's engineering-tools setting.
export const OPEN_TOOLBOX_ITEMS = new Set(['share', 'converter']);

export function applyOwnerNav(groups: NavGroup[], status: { isOwner: boolean; engineeringToolsPublic: boolean } | undefined, ownerGroup: NavGroup, teamRole = false): NavGroup[] {
  const isOwner = status?.isOwner === true;
  // teamRole: the user's company role may use the Toolbox (the API re-checks it).
  const toolsVisible = isOwner || status?.engineeringToolsPublic === true || teamRole;
  // Share files sits in Toolbox (Moe, 19 Dec 2026) but is for everyone, so
  // when the tools are owner-only the Toolbox keeps just the open items.
  const visible = groups
    .map((g) => (g.id === 'engineering-tools' && !toolsVisible ? { ...g, items: g.items.filter((i) => OPEN_TOOLBOX_ITEMS.has(i.to)) } : g))
    .filter((g) => g.id !== 'engineering-tools' || g.items.length > 0);
  return isOwner
    ? [...visible, ownerGroup]
    : visible;
}


// Without Reality Capture the sidebar keeps the earlier "Site capture" row.
export function applyRealityNav(groups: NavGroup[], enabled: boolean): NavGroup[] {
  if (enabled) return groups;
  return groups.map((g) => (g.id === 'reality-capture'
    ? { ...g, items: g.items.map((i) => ({ ...i, to: 'captures', label: 'Site capture', alsoActive: ['bim', 'buildlens'] })) }
    : g));
}

// Tabs only a super admin sees: Workforce, Company settings and SharePoint integration. Presentation only; the
// routes redirect everyone else and the API re-authorises every request.
export const SUPER_ADMIN_ONLY_NAV = new Set(['workforce', 'developer', 'sharepoint-integration']);
export function withoutSuperAdminOnlyItems(groups: NavGroup[], isSuperAdmin: boolean): NavGroup[] {
  if (isSuperAdmin) return groups;
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !SUPER_ADMIN_ONLY_NAV.has(i.to)) }));
}

// Whether a sidebar row is the current page. One row can stand for more than
// one page: Inbox covers team messages and email (user test 19 Dec 2026:
// "one inbox for Mail and Messages").
export function isNavItemActive(pathname: string, basePath: string, item: NavItem): boolean {
  const path = pathname.replace(/\/+$/, '');
  const target = item.href ?? (item.to ? `${basePath}/${item.to}` : basePath);
  const matches = (t: string) => path === t || path.startsWith(`${t}/`);
  if (item.end ? path === target : matches(target)) return true;
  // An entry without a leading slash is relative to the project, like `to`.
  return (item.alsoActive ?? []).some((t) => matches(t.startsWith('/') ? t : `${basePath}/${t}`));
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
