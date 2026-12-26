import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

export interface PageTab { to: string; label: string; badge?: number }

// One page with tabs (user test 19 Dec 2026): pages that hold the same kind
// of content (Reports, Drawings, Reality Capture, RFIs) share one sidebar row
// and this tab bar, so moving between them is one click and the sidebar
// stays short. Each tab is its own address, so links and Back still work.
export function PageTabs({ label, tabs }: { label: string; tabs: PageTab[] }) {
  // On a phone the row scrolls sideways; keep the page you are on in sight.
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const row = nav.current;
    const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && active) row.scrollLeft = active.offsetLeft - row.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav ref={nav} aria-label={label} className="chip-row">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end
          className={({ isActive }) =>
            `inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${isActive ? 'bg-blueprint/10 text-ink-100 ring-1 ring-inset ring-blueprint/50' : 'text-ink-500 hover:text-ink-100 hover:bg-ink-100/5'}`}
        >
          {t.label}
          {t.badge ? <span className="rounded-full bg-blueprint/20 px-2 text-xs tabular-nums text-ink-100">{t.badge}</span> : null}
        </NavLink>
      ))}
    </nav>
  );
}

// The tab sets, by project. Paths are the existing routes (App.tsx).
export const reportTabs = (pid: string): PageTab[] => [
  { to: `/projects/${pid}/progress-report`, label: 'Progress' },
  { to: `/projects/${pid}/reports`, label: 'Analytics' },
  { to: `/projects/${pid}/risk`, label: 'Risk' },
];
// Issues are pinned on the floor plans, so the two are one page (Moe, 19 Dec 2026).
export const issueTabs = (pid: string): PageTab[] => [
  { to: `/projects/${pid}/issues`, label: 'Issues' },
  { to: `/projects/${pid}/drawings`, label: 'Floor plans' },
];
// Tabs of the earlier Site capture pages, for users without Reality Capture.
export const classicCaptureTabs = (pid: string): PageTab[] => [
  { to: `/projects/${pid}/bim`, label: 'Models' },
  { to: `/projects/${pid}/captures`, label: 'Captures' },
  { to: `/projects/${pid}/buildlens`, label: 'Timeline' },
];
export const captureTabs = (pid: string): PageTab[] => [
  { to: `/projects/${pid}/reality`, label: 'BIM + Reality' },
  { to: `/projects/${pid}/bim`, label: 'BIM Models' },
  { to: `/projects/${pid}/captures`, label: 'Captures' },
  { to: `/projects/${pid}/buildlens`, label: 'Timeline' },
];
export const rfiTabs = (pid: string): PageTab[] => [
  { to: `/projects/${pid}/rfis/main`, label: 'Main register' },
  { to: `/projects/${pid}/rfis/subcontractor`, label: 'Subcontractor register' },
];

// The same look for tabs that filter one list in place (Snagging: Open,
// Fixed, Verified, All) rather than move to another page.
export function FilterTabs<T extends string>({ label, value, onChange, tabs }: {
  label: string; value: T; onChange: (v: T) => void; tabs: Array<{ value: T; label: string; count?: number }>;
}) {
  return (
    <div role="tablist" aria-label={label} className="chip-row">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={t.value === value}
          onClick={() => onChange(t.value)}
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${t.value === value ? 'bg-blueprint/10 text-ink-100 ring-1 ring-inset ring-blueprint/50' : 'text-ink-500 hover:text-ink-100 hover:bg-ink-100/5'}`}
        >
          {t.label}
          {t.count !== undefined && <span className="tabular-nums text-ink-500">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
