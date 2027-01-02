import { isOutsideParty, type ModuleAccess } from '@engineeringos/types';
import { useOutsideAccess } from '../../lib/hooks/use-outside-access';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { GlobalSearch } from '../workspace/GlobalSearch';
import type { EventProps } from 'react-useanimations';
import { WithAnimatedIcon } from '../ui/AnimatedIcon';
import { chain } from '../../lib/chain-handlers';
import aSettings from 'react-useanimations/lib/settings';
import aLogOut from 'react-useanimations/lib/logOut';
import aBook from 'react-useanimations/lib/bookOpen';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../store/auth.store';
import { useNavOpenStore } from '../../store/nav-open.store';
import { logout as apiLogout } from '../../lib/api/auth.api';
import { disablePush } from '../../lib/push';
import { getMembers } from '../../lib/api/projects.api';
import { usePlatformOwnerStatus } from '../../lib/hooks/use-platform-owner';
import { useMailIntakeStatus } from '../../lib/hooks/use-mail-intake-status';
import { canUseToolboxByRole } from '@engineeringos/types';
import { isNavItemActive, type NavGroup, type NavItem } from './nav-visibility';
import { companyNav, phoneTabs, sidebarNav, settingsNavGroup, outsideMayOpen, outsideSettings, type NavViewer } from './nav-config';
import { IconChevron, IconClose, IconLayers, IconMenu } from './nav-icons';
import { SidebarProfile } from './SidebarProfile';
import { useMenuProject } from './useMenuProject';
import { settleWithin, SIGN_OUT_STEP_TIMEOUT_MS } from '../../lib/settle-within';
import { NotificationBell } from './NotificationBell';
import { MessagesBell } from './MessagesBell';
import { AppBackdrop } from './AppBackdrop';
import { ChatWidget } from '../chat/ChatWidget';
import { M4OSMascot } from '../mascot/M4OSMascot';
import { OnboardingFlow } from '../onboarding/OnboardingFlow';
import { LogoMark, Wordmark } from '../ui/LogoMark';
import { ThemeToggle } from '../ui/ThemeToggle';
import { clearAllOfflinePackages } from '../../lib/site-drawings-offline';
import { projectKeys } from '../../lib/query-keys';

// Glass-tile look for the header's bell and messages buttons.
const HEADER_TILE = '!w-8 !h-8 !rounded-lg nav-tile';

export function AppShell() {
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ projectId?: string }>();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // A route change means the user picked a destination; close the drawer
  // so it doesn't stay covering the page it just navigated to.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  const [signingOut, setSigningOut] = useState(false);
  async function handleLogout() {
    // One sign-out at a time: a second tap while the first is running did
    // nothing useful and could leave the button looking dead.
    if (signingOut) return;
    setSigningOut(true);
    // Stop phone/browser notifications on this device first (needs the
    // session that's about to end), so a shared device doesn't keep
    // receiving the previous person's notifications. Best-effort.
    //
    // Each server step gets a few seconds at most. On a phone either one
    // could hang for a minute or more (weak signal, a 60 s request timeout,
    // or a token refresh waiting on a lock held by a frozen background tab),
    // which left Sign out looking stuck. The local sign-out never waits on them.
    await settleWithin(disablePush(), SIGN_OUT_STEP_TIMEOUT_MS);
    await settleWithin(apiLogout(), SIGN_OUT_STEP_TIMEOUT_MS);
    clear();
    // Site Drawing Hub offline packages (brief section 9: "Clear locally
    // cached protected data when the user signs out"). Best-effort and
    // fire-and-forget, same as apiLogout() above; a failure here must
    // never block sign-out itself.
    clearAllOfflinePackages().catch(() => {});
    navigate('/login', { replace: true });
  }

  const inProject = Boolean(params.projectId);
  // Company settings and SharePoint integration are super-admin only (as are Workforce and, separately, the vault).
  const isSuperAdmin = user?.companyRole === 'super_admin';
  // OpenInbox email intake: listed only while the API reports it enabled (404 otherwise).
  const intakeStatus = useMailIntakeStatus(isSuperAdmin);
  

  // Same query useProjectContext already makes (shares its cache entry,
  // no extra request): read here too so the nav itself can collapse down
  // to RFIs-only for a subcontractor project member, rather than showing
  // every link and letting each one 403 when clicked.
  const menuProject = useMenuProject(params.projectId);
  const membersQuery = useQuery({
    queryKey: projectKeys.members(menuProject.id),
    queryFn: () => getMembers(menuProject.id!),
    enabled: !!menuProject.id,
  });
  const isSubcontractor = (membersQuery.data ?? []).some((m) => m.userId === user?.id && m.role === 'subcontractor');
  const outside = useOutsideAccess(menuProject.id);
  const outsideAccount = isOutsideParty(user?.companyRole);
  const ownerStatus = usePlatformOwnerStatus();
  const viewer: NavViewer = { owner: ownerStatus.data, toolboxRole: canUseToolboxByRole(user?.companyRole), isSuperAdmin, companyRole: user?.companyRole };
  const settingsGroup = settingsNavGroup(isSuperAdmin, intakeStatus.data?.enabled === true, ownerStatus.data?.isOwner === true);
  // One menu on every page. Outside a project, a subcontractor on that project keeps the company menu, since
  // the project one would shrink to their two pages; so does someone with no project yet.
  const showProject = !!menuProject.id && (inProject || !isSubcontractor);

  return (
    <div className="relative isolate min-h-screen flex flex-col md:flex-row">
      <AppBackdrop />

      {/* Solid and layered above the page (no backdrop-blur: a filter would
          trap fixed-position descendants inside this 56px bar). */}
      <header className="relative z-30 h-14 flex md:hidden items-center gap-2 px-4 border-b border-ink-100/10 bg-base-900 shrink-0">
        <button
          onClick={() => setMobileNavOpen(true)}
          aria-label="Open navigation menu"
          className="p-2 -ml-2 text-ink-300 hover:text-ink-100"
        >
          <IconMenu className="w-5 h-5" />
        </button>
        <LogoMark className="w-8 h-8" />
        {/* The app's name, short enough to show whole beside the bells on a
            phone (user test 19 Dec 2026: it was cut to "Reality Cap..."). */}
        <Wordmark className="text-lg flex-1 min-w-0" />
        <NotificationBell />
        {!outsideAccount && <MessagesBell />}
        <ThemeToggle />
      </header>

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-base-950/60 backdrop-blur-sm md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* The sidebar: a solid blue-black column, a drawer on phones, and
          pinned beside the page (sticky, full height) from tablet up. */}
      <aside
        className={`w-72 max-w-[calc(100vw-3rem)] shrink-0 fixed inset-y-0 left-0 z-50 transition-transform duration-200 md:sticky md:top-0 md:h-screen md:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="app-sidebar h-full">
          {/* The whole column scrolls when the window is short, and the menu keeps a usable minimum (min-h-64) instead of
              being squeezed to nothing by the rows pinned below it; on a tall window the menu takes the spare room. */}
          <div className="nav-scroll h-full flex flex-col overflow-y-auto overscroll-contain px-4 pt-6 pb-4">
            <div className="flex items-center gap-2">
              <LogoMark className="w-8 h-8" />
              <Wordmark className="flex-1 min-w-0 text-lg" />
              {/* Phones get the bells in the top bar instead. */}
              <div className="hidden md:flex items-center gap-2">
                <NotificationBell buttonClassName={HEADER_TILE} />
                {!outsideAccount && <MessagesBell buttonClassName={HEADER_TILE} />}
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="md:hidden nav-tile hover:text-ink-100"
              >
                <IconClose className="w-4 h-4" />
              </button>
            </div>

            <SidebarProfile projectId={inProject ? params.projectId : undefined} />

            <div className="h-px my-4 bg-gradient-to-r from-transparent via-ink-100/25 to-transparent" />

            <div className="nav-label">Menu</div>

            <nav aria-label="Main" className="nav-scroll flex-1 min-h-64 overflow-y-auto -mx-2 px-2 pb-4">
              {showProject ? (
                <>
                  {!inProject && <p className="pl-2 mb-2 text-xs text-ink-500 break-words">Project pages open {menuProject.name}</p>}
                  <NavTree groups={sidebarNav(viewer, isSubcontractor, outside)} basePath={`/projects/${menuProject.id}`} />
                </>
              ) : (
                <NavTree groups={companyNav(viewer)} basePath="/projects" />
              )}
            </nav>

            {!outsideAccount && <M4OSMascot navOpen={mobileNavOpen} />}

            <HelpCard />

            <div className="pt-2 shrink-0">
              <NavTree groups={[outsideAccount ? outsideSettings(settingsGroup) : settingsGroup]} basePath="/projects" />
              <div className="flex items-center gap-2">
                <WithAnimatedIcon animation={aLogOut} interaction="hover-replay">
                  {(ev, icon) => (
                    <button type="button" {...ev} onClick={chain(() => void handleLogout(), ev.onClick)} disabled={signingOut} aria-busy={signingOut} className="nav-row flex-1 disabled:opacity-60">
                      <span className="nav-tile">{icon}</span>
                      {signingOut ? 'Signing out…' : 'Log out'}
                    </button>
                  )}
                </WithAnimatedIcon>
                <ThemeToggle />
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* pb-16 keeps the last row of a page clear of the phone tab bar. */}
      <main className="flex-1 min-w-0 pb-16 md:pb-0">
        {/* Routes inside the shell are lazy-loaded (App.tsx); suspending here
            keeps the sidebar and header on screen while a page's chunk loads,
            instead of App's full-screen loader replacing the whole shell. */}
        <PageTransition pathname={location.pathname}>
          <Suspense fallback={<PageLoading />}>
            {outsideAccount && !outsideMayOpen(location.pathname) ? <Navigate to="/projects" replace /> : <Outlet />}
          </Suspense>
        </PageTransition>
      </main>

      <PhoneTabBar
        projectId={inProject ? params.projectId : undefined}
        subcontractor={isSubcontractor}
        outside={outside}
        onMore={() => setMobileNavOpen(true)}
      />

      {!outsideAccount && <GlobalSearch />}
      {!outsideAccount && <ChatWidget />}
      <OnboardingFlow />
    </div>
  );
}

// Help & training, as one clear shortcut above the account rows: the
// sidebar's own glass row style with a red icon tile, a title and a
// one-line hint, so it reads as a link to the help pages. (It replaces an
// image-and-panel "notice" card that read like a rendering glitch, and the
// plain Help row it duplicated.)
export function HelpCard() {
  return (
    <WithAnimatedIcon animation={aBook} size={20} interaction="hover-replay">
      {(ev, icon) => (
        <a
          href="/projects/help"
          target="_blank"
          rel="noopener noreferrer"
          {...ev}
          title="Opens Help & training in a new tab"
          className="group flex items-center gap-4 shrink-0 mt-2 mb-2 p-2 pr-4 rounded-2xl border transition-colors border-ink-100/15 bg-ink-100/5 hover:bg-ink-100/10"
        >
          <span className="w-10 h-10 shrink-0 rounded-xl grid place-items-center bg-blueprint/15 text-blueprint">{icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink-100 truncate">Help &amp; training</span>
            <span className="block text-xs text-ink-500 truncate">Guides and videos</span>
          </span>
          <IconChevron className="w-4 h-4 -rotate-90 text-ink-500 group-hover:text-ink-100 group-hover:translate-x-1 transition motion-reduce:transition-none" />
        </a>
      )}
    </WithAnimatedIcon>
  );
}

// Phones: the bottom tab bar (thumb reach, always visible; nav-config's
// phoneTabs), plus "More" for the full menu drawer.
function PhoneTabBar({ projectId, subcontractor, outside, onMore }: { projectId?: string; subcontractor: boolean; outside: ModuleAccess | null; onMore: () => void }) {
  const companyRole = useAuthStore((s) => s.user?.companyRole);
  const isSuperAdmin = companyRole === 'super_admin';
  const base = projectId ? `/projects/${projectId}` : '/projects';
  const tabs = phoneTabs(projectId, subcontractor, isSuperAdmin, companyRole, outside);
  const tabClass = (active: boolean) =>
    `flex-1 flex flex-col items-center justify-center gap-0 text-xs transition-colors ${active ? 'text-ink-100 font-semibold [&>svg]:text-[rgb(var(--rc-nav-accent))]' : 'text-ink-500 hover:text-ink-100'}`;
  return (
    <nav
      aria-label="Quick navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-30 h-16 flex bg-base-900 border-t border-ink-100/10"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {tabs.map((t) => (
        <NavLink key={t.label} to={t.to ? `${base}/${t.to}` : base} end={t.end} className={({ isActive }) => tabClass(isActive)}>
          <t.icon className="w-5 h-5" />
          {t.label}
        </NavLink>
      ))}
      <button type="button" onClick={onMore} className={tabClass(false)}>
        <IconMenu className="w-5 h-5" />
        More
      </button>
    </nav>
  );
}

// Top-level rows put their icon in a glass tile; a section is a row that
// opens to show its pages on a tree line. The current page is a glossy
// accent pill. Navigating to a page opens its section, so the current page
// is never hidden; otherwise sections stay as the person left them.
function NavTree({ groups, basePath }: { groups: NavGroup[]; basePath: string }) {
  const { pathname } = useLocation();
  const open = useNavOpenStore((s) => s.open);
  const setOpen = useNavOpenStore((s) => s.set);

  useEffect(() => {
    const activeGroup = groups.find((g) => g.heading && g.items.some((item) => isNavItemActive(pathname, basePath, item)));
    if (activeGroup && !useNavOpenStore.getState().open.has(activeGroup.id)) setOpen(activeGroup.id, true);
    // Only a route change should open a section, not a manual close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, basePath]);

  const href = (item: NavItem) => item.href ?? (item.to ? `${basePath}/${item.to}` : basePath);

  return (
    <div className="space-y-0">
      {groups.map((group) => {
        if (!group.heading) {
          return group.items.map((item) => {
            const row = (ev: Partial<EventProps>, icon: ReactNode) => (
              <NavLink
                key={item.label}
                to={href(item)}
                end={item.end}
                {...ev}
                className={({ isActive }) => `nav-row ${isActive ? 'nav-pill-active' : ''}`}
              >
                <span className="nav-tile">{icon}</span>
                <span className="leading-tight" title={item.label}>{item.label}</span>
              </NavLink>
            );
            return item.anim
              ? <WithAnimatedIcon key={item.label} animation={item.anim} interaction="hover-replay">{row}</WithAnimatedIcon>
              : row({}, <item.icon className="w-4 h-4" />);
          });
        }
        const Icon = group.icon ?? IconLayers;
        const isOpen = open.has(group.id);
        const holdsCurrent = group.items.some((item) => isNavItemActive(pathname, basePath, item));
        const listId = `nav-section-${group.id}`;
        return (
          <div key={group.id}>
            {(() => {
              const head = (ev: Partial<EventProps>, icon: ReactNode) => (
                <button
                  type="button"
                  {...ev}
                  onClick={chain(() => setOpen(group.id, !isOpen), ev.onClick)}
                  aria-expanded={isOpen}
                  aria-controls={listId}
                  className={`nav-row ${holdsCurrent ? 'nav-row-current' : ''}`}
                >
                  <span className="nav-tile">{icon}</span>
                  <span className="flex-1 truncate">{group.heading}</span>
                  <IconChevron className={`w-3.5 h-3.5 opacity-60 transition-transform duration-150 motion-reduce:transition-none ${isOpen ? '' : '-rotate-90'}`} />
                </button>
              );
              return group.anim
                ? <WithAnimatedIcon animation={group.anim} interaction={group.anim === aSettings ? 'hover' : 'hover-replay'}>{head}</WithAnimatedIcon>
                : head({}, <Icon className="w-4 h-4" />);
            })()}
            {isOpen && (
              <div id={listId} className="nav-tree">
                {group.items.map((item) => (
                  <NavLink
                    key={item.label}
                    to={href(item)}
                    end={item.end}
                    className={({ isActive }) => `nav-child ${isActive ? 'nav-pill-active' : ''}`}
                  >
                    <span aria-hidden="true" className="nav-dot" />
                    <span className="min-w-0 leading-tight">{item.label}</span>
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PageLoading() {
  return (
    <div className="p-4 sm:p-6 space-y-4" aria-busy="true" aria-label="Loading page">
      <div className="shimmer h-7 w-48 rounded" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="shimmer panel h-[68px]" />
        ))}
      </div>
      <div className="shimmer panel h-64" />
    </div>
  );
}

// Each page rises into place as it opens (.page-enter in index.css). The
// animation is restarted on the same element when the path changes, rather
// than remounting the page, so a page keeps its state and scroll.
function PageTransition({ pathname, children }: { pathname: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('page-enter');
    void el.offsetWidth;
    el.classList.add('page-enter');
  }, [pathname]);
  return <div ref={ref} className="page-enter">{children}</div>;
}
