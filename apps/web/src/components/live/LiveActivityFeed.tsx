import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { notificationRoute } from '@engineeringos/types';
import { Glyph } from '../dash/Dash';
import { useLiveNotifications } from '../../lib/hooks/use-live-notifications';
import { timeAgo } from '../../lib/format';
import type { Notification } from '../../lib/api/notifications.api';

// "Live activity": the latest things happening across your projects, with a
// pulsing LIVE dot. A notification that arrives while the page is open
// slides in at the top with a gold flash; times refresh every 30 seconds.
// A row opens the record it is about, like the bell.

type GlyphName = Parameters<typeof Glyph>[0]['name'];
const GLYPH: Record<string, GlyphName> = {
  issue: 'flag', rfi: 'doc', snag_item: 'check', qaqc_record: 'shield', submittal: 'doc',
  site_drawing: 'stack', site_drawing_import_batch: 'stack', site_drawing_sync: 'stack',
  user_task: 'check', request: 'user', meeting: 'clock', risk: 'alert',
};

export function LiveActivityFeed({ projectId, limit = 6, className = '' }: { projectId?: string; limit?: number; className?: string }) {
  const { items, fresh, isLoading, isError } = useLiveNotifications(projectId ? 20 : limit, projectId);
  const navigate = useNavigate();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const open = (n: Notification) => {
    if (!n.resourceType || !n.resourceId) return;
    const route = notificationRoute(n.resourceType, n.projectId ?? '', n.resourceId);
    if (route) navigate(route);
  };
  const rows = items.slice(0, limit);

  return (
    <section className={`panel p-6 ${className}`} aria-labelledby="live-activity-title">
      <div className="flex items-center justify-between gap-4 mb-4">
        <h2 id="live-activity-title" className="text-xl font-display font-bold tracking-tight text-ink-100">Live activity</h2>
        <span className="inline-flex items-center gap-2 rounded-full border border-signal/40 bg-signal/10 px-2 py-0 text-caption font-semibold tracking-[0.14em] text-signal">
          <span className="live-dot" aria-hidden="true" /> LIVE
        </span>
      </div>
      {isError ? (
        <p className="text-sm text-danger">Couldn't load the latest activity.</p>
      ) : isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="shimmer h-12 rounded-lg" />)}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-500">Nothing new yet. New issues, drawings and tasks appear here the moment they happen.</p>
      ) : (
        <ul className="enter-stagger -mx-2" aria-live="polite">
          {rows.map((n) => (
            <li key={n.id} className={`rounded-xl ${fresh.has(n.id) ? 'slide-flash' : ''}`}>
              <button type="button" onClick={() => open(n)} className="w-full flex items-start gap-4 p-2 rounded-xl text-left hover:bg-base-700/60 transition-colors">
                <span aria-hidden="true" className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${n.readAt ? 'bg-base-700 text-ink-500' : 'bg-blueprint/15 text-blueprint'}`}>
                  <Glyph name={(n.resourceType && GLYPH[n.resourceType]) || 'alert'} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-sm leading-snug line-clamp-2 ${n.readAt ? 'text-ink-300' : 'text-ink-100 font-medium'}`}>{n.title}</span>
                  <span className="block text-xs text-ink-500 mt-0">{timeAgo(n.createdAt)}</span>
                </span>
                {!n.readAt && <span role="img" aria-label="Unread" className="w-2 h-2 mt-2 shrink-0 rounded-full bg-blueprint" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Link to="/notifications" className="mt-2 inline-block py-2 text-sm font-medium text-blueprint hover:text-blueprint-hover">See all activity</Link>
    </section>
  );
}
