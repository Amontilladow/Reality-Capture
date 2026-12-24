import type { ReactNode } from 'react';
import { useAuthStore } from '../../store/auth.store';
import { useLiveNotifications } from '../../lib/hooks/use-live-notifications';

// The page's live hero band: a deep navy band with a slowly drifting gold
// and red aurora and a moving survey grid behind the greeting, a pulsing
// LIVE badge, and a ticker of the latest activity scrolling across the
// bottom. Always dark (force-dark), so the gold reads the same in either
// theme. Motion stops under reduced motion; the ticker then shows its
// first items still.
const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');

export function LiveHero({ eyebrow, title, subtitle, projectId, children }: {
  eyebrow: string;
  /** Overrides the greeting ("Good morning, Muhamed"). */
  title?: string;
  subtitle?: string;
  projectId?: string;
  /** Figures or actions shown under the title. */
  children?: ReactNode;
}) {
  const firstName = useAuthStore((s) => s.user?.firstName?.trim());
  const { items } = useLiveNotifications(12, projectId);
  const ticker = items.slice(0, 8);
  const heading = title ?? `${greeting(new Date().getHours())}${firstName ? `, ${firstName}` : ''}`;
  const duration = `${Math.max(24, ticker.length * 7)}s`;

  return (
    <section className="live-hero force-dark rounded-card border border-gold/20 bg-base-900 text-ink-100 mb-6" aria-label={eyebrow}>
      <div className="live-grid" aria-hidden="true" />
      <div className="px-6 pt-6 pb-4 sm:px-8 sm:pt-8">
        <div className="flex items-center justify-between gap-4">
          <span className="text-eyebrow font-semibold uppercase tracking-[0.14em] text-gold">{eyebrow}</span>
          <span className="inline-flex items-center gap-2 rounded-full border border-signal/50 bg-signal/15 px-2 py-0 text-caption font-semibold tracking-[0.14em] text-ink-100">
            <span className="live-dot" aria-hidden="true" /> LIVE
          </span>
        </div>
        <h2 className="mt-2 text-3xl sm:text-4xl font-display font-extrabold tracking-tight text-ink-100 page-enter">{heading}</h2>
        {subtitle && <p className="mt-2 text-sm text-ink-300 max-w-2xl">{subtitle}</p>}
        {children && <div className="mt-6">{children}</div>}
      </div>
      {ticker.length > 0 && (
        <div className="ticker border-t border-gold/15 py-2" tabIndex={0} aria-label="Latest activity">
          <ul className="ticker-track text-sm" style={{ ['--ticker-duration' as string]: duration }}>
            {[...ticker, ...ticker].map((n, i) => (
              <li key={`${n.id}-${i}`} aria-hidden={i >= ticker.length ? true : undefined} className="flex items-center gap-2 whitespace-nowrap text-ink-300">
                <span className={`w-1.5 h-1.5 rounded-full ${n.readAt ? 'bg-ink-500' : 'bg-gold'}`} aria-hidden="true" />
                <span className="max-w-[32ch] truncate">{n.title}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
