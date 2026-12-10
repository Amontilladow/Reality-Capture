import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BrandLockup } from '../components/ui/LogoMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';

// Shared header and footer for every public marketing page. Plain <a> for
// in-page anchors, <Link> for real routes, so every link is a crawlable href.
const NAV = [
  { href: '/product', label: 'Platform', route: true },
  { href: '/product/drawing-management', label: 'Drawings', route: true },
  { href: '/product/bim-coordination', label: 'BIM', route: true },
  { href: '/product/construction-project-management', label: 'Project management', route: true },
  { href: '/product/reality-capture', label: 'Reality Capture', route: true },
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/#contact', label: 'Contact' },
];

const PILL_LINK = 'px-4 h-9 inline-flex items-center whitespace-nowrap rounded-full text-sm text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors';
const MENU_LINK = 'px-4 h-11 inline-flex items-center rounded-full text-sm text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors';

function NavLinks({ className }: { className: string }) {
  return (
    <>
      {NAV.map((n) =>
        n.route ? (
          <Link key={n.href} to={n.href} className={className}>{n.label}</Link>
        ) : (
          <a key={n.href} href={n.href} className={className}>{n.label}</a>
        ),
      )}
    </>
  );
}

function MarketingHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname, hash } = useLocation();
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close after any navigation, including in-page anchor jumps.
  useEffect(() => setMenuOpen(false), [pathname, hash]);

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
    <header className="relative max-w-7xl mx-auto px-4 sm:px-6 py-6 flex items-center justify-between gap-4">
      <Link to="/" aria-label="M4OS home"><BrandLockup /></Link>
      <nav aria-label="Main" className="hidden lg:flex items-center gap-2 rounded-full bg-base-800/80 p-2">
        <NavLinks className={PILL_LINK} />
      </nav>
      <div className="flex items-center gap-2">
        {/* Below lg the pill nav is hidden; this button is the only way to the section links. */}
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMenuOpen((v) => !v)}
          className="lg:hidden w-11 h-11 shrink-0 rounded-full bg-base-800/80 inline-flex items-center justify-center text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors"
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            {menuOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
        <span className="w-11 h-11 rounded-full bg-base-800/80 inline-flex items-center justify-center"><ThemeToggle /></span>
        <Link to="/login" className="btn-primary !h-11 !px-4 sm:!px-6">Sign in</Link>
      </div>
      {/* Rendered only while open, so the closed (prerendered) page carries each
          nav link once, in the desktop nav above. */}
      {menuOpen && (
        <nav id="mobile-menu" aria-label="Main (menu)" className="lg:hidden absolute inset-x-4 sm:inset-x-6 top-full z-20 rounded-2xl bg-base-800 p-2 flex flex-col">
          <NavLinks className={MENU_LINK} />
        </nav>
      )}
    </header>
  );
}

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen text-ink-100">
      <MarketingHeader />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6 pb-6">{children}</main>
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <BrandLockup size="md" />
        <nav aria-label="Footer" className="flex gap-4 text-xs text-ink-500">
          <Link to="/" className="hover:text-ink-100">Home</Link>
          <Link to="/product" className="hover:text-ink-100">Platform</Link>
          <Link to="/product/drawing-management" className="hover:text-ink-100">Drawing management</Link>
          <Link to="/product/bim-coordination" className="hover:text-ink-100">BIM coordination</Link>
          <Link to="/product/construction-project-management" className="hover:text-ink-100">Project management</Link>
          <Link to="/product/reality-capture" className="hover:text-ink-100">Reality Capture</Link>
          <Link to="/resources" className="hover:text-ink-100">Resources</Link>
          <Link to="/login" className="hover:text-ink-100">Sign in</Link>
        </nav>
        <p className="text-xs text-ink-500">&copy; 2026 M4OS. All rights reserved.</p>
      </footer>
    </div>
  );
}
