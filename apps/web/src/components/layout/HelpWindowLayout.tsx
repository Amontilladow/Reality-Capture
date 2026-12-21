import { Suspense } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { LogoMark } from '../ui/LogoMark';
import { ThemeToggle } from '../ui/ThemeToggle';
import { AppBackdrop } from './AppBackdrop';

// Full-width frame for Help & training, which opens in its own browser tab
// (see HelpCard in AppShell). Deliberately NOT inside AppShell: the 320px
// sidebar left the extensive Learning Center little room, and this tab has
// no need for project navigation. It still sits behind ProtectedRoute, so
// authentication works exactly as for every other signed-in page, and the
// route (/projects/help, ?article=, ?category=) is unchanged, so direct
// URLs, refresh and existing in-app deep links keep working.
export function HelpWindowLayout() {
  return (
    <div className="relative isolate min-h-screen flex flex-col">
      <AppBackdrop />
      <header className="relative z-30 h-14 shrink-0 flex items-center gap-4 px-4 sm:px-6 border-b border-base-600/70 bg-base-950">
        <LogoMark className="w-8 h-8" />
        <div className="flex-1 min-w-0 text-eyebrow font-medium uppercase tracking-[0.16em] truncate">M4OS · Help &amp; training</div>
        <Link to="/projects" className="btn-secondary !h-9 !px-4 text-sm whitespace-nowrap">Back to M4OS</Link>
        <ThemeToggle />
      </header>
      <main className="flex-1 min-w-0">
        <Suspense fallback={<div className="p-6 text-sm text-ink-500">Loading…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
