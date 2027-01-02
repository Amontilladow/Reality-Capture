import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BrandLockup, Wordmark } from '../components/ui/LogoMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { signInIntent } from '../lib/prefetch-routes';

// Shared header and footer for every public marketing page (Direction 1,
// "Futuristic Modern Bold"). Plain <a> for in-page anchors, <Link> for real
// routes, so every link is a crawlable href.
//
// The desktop nav groups the four platform pages under "Platform" in a panel
// that opens on hover or keyboard focus. The panel's links are always in the
// HTML (only faded out), so the prerendered page still carries each link
// exactly once for crawlers and keyboard users can Tab straight into it.
const PLATFORM = { href: '/product', label: 'Platform' };
const PLATFORM_PAGES = [
  { href: '/product/drawing-management', label: 'Drawings', blurb: 'Register, import and revise construction drawings' },
  { href: '/product/bim-coordination', label: 'BIM', blurb: 'IFC models in 3D, linked to issues (beta)' },
  { href: '/product/construction-project-management', label: 'Project management', blurb: 'Issues, snags, RFIs, QA/QC and reports' },
  { href: '/product/reality-capture', label: 'Reality Capture', blurb: '360° captures tied to building, level and room' },
];
// Real pages beside Platform, then the home page's sections.
const TOP_LINKS = [
  { to: '/resources', label: 'Resources' },
  { to: '/developers', label: 'Developers' },
];
const SECTIONS = [
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/#contact', label: 'Contact' },
];

const NAV_LINK = 'px-2 xl:px-4 h-10 inline-flex items-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold text-ink-300 hover:text-ink-100 transition-colors';
const MENU_LINK = 'px-4 h-11 inline-flex items-center rounded-lg text-sm font-semibold text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors';

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 opacity-70 transition-transform group-hover:rotate-180 group-focus-within:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function DesktopNav() {
  return (
    <nav aria-label="Main" className="hidden lg:flex items-center gap-0 xl:gap-2">
      <div className="group relative">
        <Link to={PLATFORM.href} className={NAV_LINK}>{PLATFORM.label}<Chevron /></Link>
        {/* Hover bridge (pt-2) so the panel stays open while the pointer crosses the gap. */}
        <div className="absolute left-0 top-full pt-2 z-30 opacity-0 pointer-events-none translate-y-1 transition duration-150 group-hover:opacity-100 group-hover:pointer-events-auto group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0">
          <div className="w-96 rounded-card border border-ink-100/10 bg-base-900 p-2 shadow-2xl">
            {PLATFORM_PAGES.map((p) => (
              <Link key={p.href} to={p.href} className="flex flex-col gap-0 rounded-lg px-4 py-2 hover:bg-base-700 focus-visible:bg-base-700 transition-colors">
                <span className="text-sm font-bold text-ink-100">{p.label}</span>
                <span className="text-xs text-ink-500">{p.blurb}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
      {TOP_LINKS.map((l) => <Link key={l.to} to={l.to} className={NAV_LINK}>{l.label}</Link>)}
      {SECTIONS.map((n) => (
        <a key={n.href} href={n.href} className={NAV_LINK}>{n.label}</a>
      ))}
    </nav>
  );
}

function MarketingHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname, hash } = useLocation();
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close after any navigation, including in-page anchor jumps.
  useEffect(() => setMenuOpen(false), [pathname, hash]);

  // The browser cannot jump to a section React has not drawn yet (a fresh load,
  // or a /#contact link from another page), so jump once the page has settled.
  useEffect(() => {
    if (!hash) return;
    const timer = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 100);
    return () => clearTimeout(timer);
  }, [pathname, hash]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <header className="relative z-20 border-b border-ink-100/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-20 flex items-center justify-between gap-4">
        <Link to="/" aria-label="M4OS home" className="shrink-0"><BrandLockup /></Link>
        <DesktopNav />
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-flex"><ThemeToggle /></span>
          <Link to="/demo" className="hidden md:inline-flex lg:hidden xl:inline-flex btn-secondary !h-10 !px-6">Book a demo</Link>
          <Link to="/login" {...signInIntent} className="btn-primary !h-10 !px-6">
            Sign in
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </Link>
          {/* Below lg the nav is hidden; this button is the only way to the section links. */}
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((v) => !v)}
            className="lg:hidden w-11 h-11 shrink-0 rounded-full border border-ink-100/15 inline-flex items-center justify-center text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {menuOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
      {/* Rendered only while open, so the closed (prerendered) page carries each
          nav link once, in the desktop nav above. */}
      {menuOpen && (
        <nav id="mobile-menu" aria-label="Main (menu)" className="lg:hidden absolute inset-x-4 sm:inset-x-6 top-full mt-2 z-30 rounded-card border border-ink-100/10 bg-base-900 p-2 flex flex-col shadow-2xl">
          <Link to={PLATFORM.href} className={MENU_LINK}>{PLATFORM.label}</Link>
          {PLATFORM_PAGES.map((p) => (
            <Link key={p.href} to={p.href} className={`${MENU_LINK} pl-8`}>{p.label}</Link>
          ))}
          {TOP_LINKS.map((l) => <Link key={l.to} to={l.to} className={MENU_LINK}>{l.label}</Link>)}
          <Link to="/status" className={MENU_LINK}>System status</Link>
          {SECTIONS.map((n) => (
            <a key={n.href} href={n.href} className={MENU_LINK}>{n.label}</a>
          ))}
          <div className="h-px my-2 bg-ink-100/10" />
          <div className="grid grid-cols-2 gap-2 px-2">
            <Link to="/demo" className="btn-secondary !h-11">Book a demo</Link>
            <Link to="/signup" className="btn-ghost !h-11">Create account</Link>
          </div>
          <div className="flex items-center justify-end px-2 pt-2 pb-2">
            <ThemeToggle />
          </div>
        </nav>
      )}
    </header>
  );
}

const FOOTER_COLUMNS = [
  {
    title: 'Platform',
    links: [
      { to: '/product', label: 'Platform overview' },
      { to: '/product/drawing-management', label: 'Drawing management' },
      { to: '/product/bim-coordination', label: 'BIM coordination' },
      { to: '/product/construction-project-management', label: 'Project management' },
      { to: '/product/reality-capture', label: 'Reality Capture' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { to: '/resources', label: 'Resources' },
      { to: '/resources/what-is-an-engineering-operations-platform', label: 'What is an engineering operations platform?' },
      { to: '/developers', label: 'Developer docs' },
    ],
  },
  {
    title: 'Company',
    links: [
      { to: '/demo', label: 'Book a demo' },
      { to: '/status', label: 'System status' },
      { to: '/#contact', label: 'Contact us' },
    ],
  },
  {
    title: 'Account',
    links: [
      { to: '/login', label: 'Sign in' },
      { to: '/signup', label: 'Create an account' },
    ],
  },
];

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen text-ink-100">
      <MarketingHeader />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6 pt-6 pb-6">{children}</main>
      <footer className="mt-16 border-t border-ink-100/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid gap-10 lg:grid-cols-5">
          <div className="lg:col-span-2 space-y-4">
            <BrandLockup size="md" />
            <p className="text-sm text-ink-500 max-w-xs">The engineering operations platform for construction companies.</p>
            <p className="text-eyebrow font-bold uppercase tracking-[0.2em] text-ink-300">Build smarter. Operate better.</p>
          </div>
          <nav aria-label="Footer" className="lg:col-span-3 grid gap-8 grid-cols-2 sm:grid-cols-4">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink-500 mb-4">{col.title}</h2>
                <ul className="space-y-2">
                  {col.links.map((l) => (
                    <li key={l.to}><Link to={l.to} className="text-sm text-ink-300 hover:text-ink-100 transition-colors">{l.label}</Link></li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="border-t border-ink-100/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-500">
            <p>&copy; 2026 <Wordmark />. All rights reserved.</p>
            <p>Reality Capture by <Wordmark /></p>
          </div>
        </div>
      </footer>
    </div>
  );
}
