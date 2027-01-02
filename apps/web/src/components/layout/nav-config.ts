import { isOutsideParty, type ExternalModule, type ModuleAccess } from '@engineeringos/types';
// The sidebar's destinations: which rows exist, in which sections and order, and which people see which of them.
// Presentation only: every route checks access again and the API re-authorises every request.
import aAperture from 'react-useanimations/lib/aperture';
import aBook from 'react-useanimations/lib/bookOpen';
import aGrid from 'react-useanimations/lib/grid';
import aLayers from 'react-useanimations/lib/layers';
import aList from 'react-useanimations/lib/list';
import aMessage from 'react-useanimations/lib/messageCircle';
import aTool from 'react-useanimations/lib/tool';
import aTrending from 'react-useanimations/lib/trendingUp';
import aZap from 'react-useanimations/lib/zap';
import aSettings from 'react-useanimations/lib/settings';
import { departmentOf, forDepartment, PHONE_TABS } from './nav-departments';
import type { CompanyRole } from '@engineeringos/types';
import { applyOwnerNav, applyRealityNav, withoutSuperAdminOnlyItems, type NavGroup, type NavItem } from './nav-visibility';
import {
  IconCamera, IconCheckList, IconCog, IconConvert, IconDrawingStack, IconFlag, IconGauge, IconGlobe, IconGrid, IconKey, IconLayers, IconLibrary, IconMail, IconMeetings, IconPeditor, IconQaqc, IconQuestion, IconRemote, IconScan, IconScript, IconShare, IconShield, IconSpark, IconTag, IconTrending, IconVault,
} from './nav-icons';

// M4OS Share. Signed-in people open it inside the app (/projects/share),
// with this sidebar; recipients of a link still use the public /share page.
const SHARE_NAV_ITEM: NavItem = { to: 'share', href: '/projects/share', label: 'Share files', icon: IconShare };
// Magical converter (Filee): for everyone, like Share files (Moe, 21 Dec 2026).
const CONVERTER_NAV_ITEM: NavItem = { to: 'converter', href: '/projects/converter', label: 'Magical converter', icon: IconConvert };
// Peditor (Paperbat): for everyone, like the converter (Moe, 26 Dec 2026).
const RECLAIM_NAV_ITEM: NavItem = { to: 'reclaim', href: '/projects/reclaim', label: 'Recover files (needs an install)', icon: IconRemote };
const PEDITOR_NAV_ITEM: NavItem = { to: 'peditor', href: '/projects/peditor', label: 'Peditor', icon: IconPeditor };


// One sidebar, grouped by job, the same inside a project and outside one
// (user test 19 Dec 2026: items listed twice, and Mail, Messages and
// Workforce disappeared inside a project). Company-level pages use absolute
// hrefs so they work from either place. Every item is an existing route.
const TEAM_GROUP: NavGroup = {
  id: 'team',
  heading: 'Team & messages',
  icon: IconMail,
  anim: aMessage,
  items: [
    // One inbox: team messages and email open from this one row, with a
    // switch at the top of the page (user test 19 Dec 2026).
    { to: 'messages', href: '/projects/messages', label: 'Inbox', icon: IconMail, alsoActive: ['/mail'] },
    { to: 'workforce', href: '/projects/workforce', label: 'Workforce', icon: IconGauge },
  ],
};

// The user's own tasks, requests (leave and time off), calendar and saved
// items: personal, so the same section appears inside a project (where the
// calendar adds that project's deadlines) and outside one. The calendar is
// listed here only, not again under Reports.
const MY_WORKSPACE_GROUP: NavGroup = {
  id: 'my-workspace',
  heading: 'My workspace',
  icon: IconCheckList,
  anim: aList,
  items: [
    { to: 'my-tasks', label: 'My tasks', icon: IconCheckList },
    { to: 'requests', label: 'Requests', icon: IconCheckList },
    { to: 'my-calendar', label: 'Calendar', icon: IconCheckList },
    { to: 'saved', label: 'Saved items', icon: IconCheckList },
  ],
};

// Company-level destinations, outside any project.
export const NAV_GROUPS: NavGroup[] = [
  { id: 'workspace', items: [{ to: '', label: 'Projects', icon: IconGrid, end: true, anim: aGrid }] },
  TEAM_GROUP,
  // Library on its own row; Share files moved to Toolbox (Moe, 19 Dec 2026).
  { id: 'library', items: [{ to: 'library', label: 'Library', icon: IconLibrary, anim: aBook }] },
  MY_WORKSPACE_GROUP,
  { id: 'engineering-tools', heading: 'Toolbox', icon: IconGlobe, anim: aTool, items: [PEDITOR_NAV_ITEM, CONVERTER_NAV_ITEM, RECLAIM_NAV_ITEM, SHARE_NAV_ITEM] },
];

// Personal, account-level settings, pinned to the bottom of the sidebar so
// they're reachable from inside a project too. Every user connects their
// own AI provider (spec section 7) and their own mailbox (Phase 3: "a
// user can connect only their authorized mailbox"), so neither is gated.
export const SETTINGS_ITEMS: NavItem[] = [
  { to: 'ai-settings', label: 'AI provider', icon: IconSpark },
  { to: 'email-settings', label: 'Email integration', icon: IconMail },
  { to: 'contact', label: 'Contact & support', icon: IconMail },
];
// Super-admin-only: API keys and webhooks are per-tenant (company_id),
// not per-project. Same role check WorkforcePage.tsx uses for its own
// admin-only sections.
export const ADMIN_SETTINGS_ITEMS: NavItem[] = [
  { to: 'developer', label: 'Company settings', icon: IconKey, end: false },
  { to: 'sharepoint-integration', label: 'SharePoint integration', icon: IconDrawingStack, end: false },
];
// OpenInbox email intake: super admin only, and listed only while the API reports it enabled (404 otherwise).
export const EMAIL_INTAKE_ITEM: NavItem = { to: 'email-intake', label: 'Email intake', icon: IconMail, end: false };

// Ordered by how a project team works: drawings, the quality records, site
// capture, reporting, then files, team, personal and tools. Every item is
// an existing route (App.tsx); this only groups and orders them.
// Submittals/Transmittals/QA Inspections/Documents stay hidden from nav
// per request, backend modules/routes untouched; still reachable by
// direct URL, just not linked from the sidebar.
export const PROJECT_NAV_GROUPS: NavGroup[] = [
  { id: 'overview', items: [{ to: '', label: 'Overview', icon: IconLayers, end: true, anim: aLayers }] },
  // Drawings, Site capture and Reports are one row each; the pages under
  // them are tabs at the top of the page (PageTabs; user test 19 Dec 2026).
  { id: 'drawings', items: [{ to: 'site-drawings', label: 'Projects Documents Hub', icon: IconDrawingStack }] },
  // Issues and Floor plans together, out of Quality (Moe, 19 Dec 2026):
  // issues are pinned on the floor plans, so they are one page with tabs.
  { id: 'issues', items: [{ to: 'issues', label: 'Issues', icon: IconFlag, alsoActive: ['drawings'] }] },
  {
    id: 'project',
    heading: 'Quality',
    icon: IconShield,
    items: [
      { to: 'snagging', label: 'Snagging', icon: IconTag },
      { to: 'qaqc', label: 'QA/QC', icon: IconQaqc },
      { to: 'rfis', label: 'RFIs', icon: IconQuestion },
    ],
  },
  // NEXUS and FORMA have no rows: they open from their icons above the project list.
  // "captures" is the plan-and-pin tool (camera-location pins on an
  // uploaded plan, media attached per pin; CapturesPage.tsx), "buildlens"
  // plays back each location's captures over time, "bim" holds the models.
  { id: 'reality-capture', items: [{ to: 'reality', label: 'Reality Capture', icon: IconCamera, anim: aAperture, alsoActive: ['captures', 'bim', 'buildlens'] }] },
  { id: 'reporting', items: [{ to: 'progress-report', label: 'Reports', icon: IconTrending, anim: aTrending, alsoActive: ['reports', 'risk'] }] },
  // Library on its own row; Share files moved to Toolbox (Moe, 19 Dec 2026).
  { id: 'library', items: [{ to: 'library', label: 'Library', icon: IconLibrary, anim: aBook }] },
  { ...TEAM_GROUP, items: [...TEAM_GROUP.items, { to: 'meetings', label: 'Huddle', icon: IconMeetings }] },
  MY_WORKSPACE_GROUP,
  {
    id: 'engineering-tools',
    heading: 'Toolbox',
    icon: IconGlobe,
    anim: aTool,
    items: [
      { to: 'gis-prep', label: 'GIS preparation', icon: IconGlobe },
      { to: 'scan', label: 'M4OS Scan', icon: IconScan },
      { to: 'script', label: 'Script reader', icon: IconScript },
      { to: 'remote-desktop', label: 'Remote desktop (needs an install)', icon: IconRemote },
      PEDITOR_NAV_ITEM,
      CONVERTER_NAV_ITEM,
      RECLAIM_NAV_ITEM,
      SHARE_NAV_ITEM,
    ],
  },
  { id: 'intelligence', items: [{ to: 'assistant', label: 'AI assistant', icon: IconSpark, anim: aZap }] },
];

// Drawn only for the Platform Owner (see nav-visibility.ts); the API answers 404 to anyone else.
export const OWNER_GROUP: NavGroup = { id: 'platform-owner', heading: 'Platform owner', icon: IconVault, items: [{ to: 'vault', label: 'Private vault', icon: IconVault }, { to: 'companies', href: '/projects/companies', label: 'Companies', icon: IconVault }, { to: 'future-updates', href: '/projects/future-updates', label: 'Future updates', icon: IconFlag }, { to: 'future-updates?tab=about', href: '/projects/future-updates?tab=about', label: 'About the Developer', icon: IconFlag }, { to: 'website', href: '/projects/website', label: 'Website', icon: IconFlag }] };

// A 'subcontractor' project member (SubcontractorRfiAccessGuard) has
// backend access to this project's RFI module only; every other link
// above would 403 if clicked, so none of them are shown. No "Overview"
// entry either (ProjectDetail pulls from several of those same blocked
// modules); RFIs is both the only destination and, functionally, the
// project's landing page for this role; see RootRoute-style redirect in
// ProjectDetail.tsx for what happens if they land on /projects/:id anyway.
// QA/QC: the NCR/SORs the main contractor raised against their company,
// which they close and the contractor's QA/QC confirms (the API narrows the
// list to those).
export const SUBCONTRACTOR_NAV_GROUPS: NavGroup[] = [
  { id: 'subcontractor', items: [
    { to: 'rfis', label: 'RFIs', icon: IconQuestion, anim: aMessage },
    { to: 'qaqc', label: 'NCRs & SORs', icon: IconQaqc },
  ] },
];

// The caller's Platform Owner status, as GET /platform-owner/me answers it (lib/hooks/use-platform-owner.ts).
type OwnerStatus = { isOwner: boolean; engineeringToolsPublic: boolean; realityCapture?: boolean } | undefined;

/** Who is looking at the sidebar, as far as the sidebar needs to know. */
export interface NavViewer {
  owner: OwnerStatus;
  /** The company role may use the Toolbox (canUseToolboxByRole). */
  toolboxRole: boolean;
  isSuperAdmin: boolean;
  /** Decides the order of the project sidebar (nav-departments.ts). */
  companyRole?: CompanyRole;
}

// Owner-only Toolbox rows and the owner's own section, then the super-admin-only rows, for one viewer.
function forViewer(groups: NavGroup[], viewer: NavViewer): NavGroup[] {
  const withOwnerRows = applyOwnerNav(groups, viewer.owner, OWNER_GROUP, viewer.toolboxRole);
  return withoutSuperAdminOnlyItems(withOwnerRows, viewer.isSuperAdmin);
}

/** The sidebar outside a project. */
export function companyNav(viewer: NavViewer): NavGroup[] {
  if (isOutsideParty(viewer.companyRole)) return [PROJECTS_ROW];
  return forViewer(NAV_GROUPS, viewer);
}

/** The sidebar inside a project; a subcontractor member gets only the pages their access allows. */
export function projectNav(viewer: NavViewer, subcontractor: boolean): NavGroup[] {
  if (subcontractor) return SUBCONTRACTOR_NAV_GROUPS;
  const withReality = applyRealityNav(PROJECT_NAV_GROUPS, viewer.owner?.realityCapture === true);
  return forDepartment(forViewer(withReality, viewer), departmentOf(viewer.companyRole));
}

// An outside party (client, consultant, subcontractor) is offered only what the super admin gave their company.
const OUTSIDE_ITEMS: Array<NavItem & { module: ExternalModule }> = [
  { module: 'rfis', to: 'rfis', label: 'RFIs', icon: IconQuestion },
  { module: 'drawings', to: 'drawings', label: 'Floor plans', icon: IconDrawingStack },
  { module: 'documents', to: 'site-drawings', label: 'Projects Documents Hub', icon: IconDrawingStack },
  { module: 'issues', to: 'issues', label: 'Issues', icon: IconFlag },
  { module: 'issues', to: 'snagging', label: 'Snagging', icon: IconTag },
  { module: 'qaqc', to: 'qaqc', label: 'QA/QC', icon: IconQaqc },
  { module: 'submittals', to: 'submittals', label: 'Submittals', icon: IconCheckList },
  { module: 'transmittals', to: 'transmittals', label: 'Transmittals', icon: IconMail },
  { module: 'bim', to: 'bim', label: 'BIM models', icon: IconLayers },
  { module: 'reports', to: 'progress-report', label: 'Reports', icon: IconTrending },
];

export function outsideItems(access: ModuleAccess): NavItem[] {
  return OUTSIDE_ITEMS.filter((i) => (access[i.module] ?? 'none') !== 'none');
}

/** The Settings an outside party keeps: the rest are company tools. */
export const outsideSettings = (group: NavGroup): NavGroup => ({ ...group, items: group.items.filter((i) => i.to === 'contact') });

// Back to the project list, at the top of the menu wherever it shows a project's pages.
const PROJECTS_ROW: NavGroup = { id: 'workspace', items: [{ to: '', href: '/projects', label: 'Projects', icon: IconGrid, end: true, anim: aGrid }] };

/** The one menu, on every page: the project list, then the pages of the project in view (or the last one opened). */
export function sidebarNav(viewer: NavViewer, subcontractor: boolean, outside: ModuleAccess | null = null): NavGroup[] {
  if (outside) return [PROJECTS_ROW, { id: 'shared', items: outsideItems(outside) }];
  return [PROJECTS_ROW, ...projectNav(viewer, subcontractor)];
}

/** The Settings section pinned under the menu. Email intake is listed only while the API reports it on. */
export function settingsNavGroup(isSuperAdmin: boolean, emailIntakeOn: boolean, isOwner: boolean): NavGroup {
  // Company settings is the platform owner's alone (owner, 1 Jan 2027).
  const own = ADMIN_SETTINGS_ITEMS.filter((i) => isOwner || i.to !== 'developer');
  const adminItems = emailIntakeOn ? [...own, EMAIL_INTAKE_ITEM] : own;
  return {
    id: 'settings',
    heading: 'Settings',
    icon: IconCog,
    anim: aSettings,
    items: isSuperAdmin ? [...SETTINGS_ITEMS, ...adminItems] : SETTINGS_ITEMS,
  };
}

const DEPARTMENT_TABS: Record<string, NavItem> = {
  '': { to: '', label: 'Overview', icon: IconLayers, end: true },
  issues: { to: 'issues', label: 'Issues', icon: IconFlag },
  snagging: { to: 'snagging', label: 'Snags', icon: IconTag },
  qaqc: { to: 'qaqc', label: 'QA/QC', icon: IconQaqc },
  rfis: { to: 'rfis', label: 'RFIs', icon: IconQuestion },
  risk: { to: 'risk', label: 'Risk', icon: IconShield },
  'progress-report': { to: 'progress-report', label: 'Reports', icon: IconTrending },
};

/** Phones: the four places a site team goes most, as a bottom tab bar (the drawer's "More" holds the rest). */
export function phoneTabs(projectId: string | undefined, subcontractor: boolean, isSuperAdmin: boolean, companyRole?: CompanyRole, outside: ModuleAccess | null = null): NavItem[] {
  if (!projectId && isOutsideParty(companyRole)) return [{ to: '', label: 'Projects', icon: IconGrid, end: true }];
  if (projectId && outside) return outsideItems(outside).slice(0, 4);
  const department = departmentOf(companyRole);
  const own = department && PHONE_TABS[department];
  if (projectId && !subcontractor && own) return own.map((to) => DEPARTMENT_TABS[to]);
  if (projectId) {
    return subcontractor
      ? [{ to: 'rfis', label: 'RFIs', icon: IconQuestion }, { to: 'qaqc', label: 'NCRs', icon: IconQaqc }]
      : [
          { to: '', label: 'Overview', icon: IconLayers, end: true },
          { to: 'issues', label: 'Issues', icon: IconFlag },
          { to: 'rfis', label: 'RFIs', icon: IconQuestion },
          { to: 'risk', label: 'Risk', icon: IconShield },
        ];
  }
  return [
    { to: '', label: 'Projects', icon: IconGrid, end: true },
    { to: 'messages', label: 'Messages', icon: IconMail },
    ...(isSuperAdmin ? [{ to: 'workforce', label: 'Workforce', icon: IconGauge }] : []),
  ];
}

/** Whether an outside party's account has anything to see at this address; company pages are the main contractor's. */
export function outsideMayOpen(pathname: string): boolean {
  if (['/projects', '/projects/contact', '/notifications', '/join-project'].includes(pathname)) return true;
  const page = /^\/projects\/[0-9a-f-]{36}(?:\/([^/]+))?/i.exec(pathname);
  return Boolean(page) && (!page![1] || OUTSIDE_ITEMS.some((i) => i.to === page![1]));
}
