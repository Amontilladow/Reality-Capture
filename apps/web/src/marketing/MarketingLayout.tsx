import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandLockup } from '../components/ui/LogoMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';

// Shared header and footer for every public marketing page. Plain <a> for
// in-page anchors, <Link> for real routes, so every link is a crawlable href.
const NAV = [
  { href: '/product', label: 'Platform overview', route: true },
  { href: '/#capture', label: 'Capture' },
  { href: '/#coordinate', label: 'Coordinate' },
  { href: '/#resolve', label: 'Resolve' },
  { href: '/#how-it-works', label: 'How it works' },
];

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen text-ink-100">
      <header className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex items-center justify-between gap-4">
        <Link to="/" aria-label="Reality Capture by M4OS home"><BrandLockup /></Link>
        <nav aria-label="Main" className="hidden lg:flex items-center gap-2 rounded-full bg-base-800/80 p-2">
          {NAV.map((n) =>
            n.route ? (
              <Link key={n.href} to={n.href} className="px-4 h-9 inline-flex items-center whitespace-nowrap rounded-full text-sm text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors">{n.label}</Link>
            ) : (
              <a key={n.href} href={n.href} className="px-4 h-9 inline-flex items-center whitespace-nowrap rounded-full text-sm text-ink-300 hover:bg-base-700 hover:text-ink-100 transition-colors">{n.label}</a>
            ),
          )}
        </nav>
        <div className="flex items-center gap-2">
          <span className="w-11 h-11 rounded-full bg-base-800/80 inline-flex items-center justify-center"><ThemeToggle /></span>
          <Link to="/login" className="btn-primary !h-11 !px-6">Sign in</Link>
        </div>
      </header>
      <main className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6 pb-6">{children}</main>
      <footer className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <BrandLockup size="md" />
        <nav aria-label="Footer" className="flex gap-4 text-xs text-ink-500">
          <Link to="/" className="hover:text-ink-100">Home</Link>
          <Link to="/product" className="hover:text-ink-100">Platform overview</Link>
          <Link to="/login" className="hover:text-ink-100">Sign in</Link>
        </nav>
        <p className="text-xs text-ink-500">&copy; 2026 M4OS. All rights reserved.</p>
      </footer>
    </div>
  );
}
