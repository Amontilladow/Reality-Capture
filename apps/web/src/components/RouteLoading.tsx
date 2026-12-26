import { LogoMark } from './ui/LogoMark';

// Shown while a page's code is loading. A public page arrives with its prerendered copy on screen (main.tsx removes
// it once React paints the page). While that copy is showing, render nothing, so the visitor keeps reading the copy
// instead of seeing it swapped for a blank "Loading…" screen for a moment.
export function RouteLoading() {
  if (typeof document !== 'undefined' && document.getElementById('prerender')) return null;
  return (
    <div className="flex flex-col items-center justify-center gap-4 h-screen">
      <LogoMark className="w-9 h-9 motion-safe:animate-pulse" />
      <span className="text-sm text-ink-500">Loading…</span>
    </div>
  );
}
