import aBell from 'react-useanimations/lib/notification4';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listNotifications, getUnreadCount, markNotificationRead, markAllNotificationsRead,
  lookupIssueProject, markNotificationGroupRead, type Notification,
} from '../../lib/api/notifications.api';
import { subscribeToNotificationSocket, getNotificationSocketSnapshot } from '../../lib/notification-socket';
import { BellIcon, HeaderIconButton } from './HeaderIconButton';
import { useMenuPosition } from './useMenuPosition';
import { createPortal } from 'react-dom';
import { notificationRoute } from '@engineeringos/types';
import { groupNotifications, groupTitle, itemUnread, sectionsByDay } from '../../lib/notification-groups';
import { playNotificationChime } from '../../lib/notification-sound';
import { timeAgo } from '../../lib/format';
import { notificationKeys } from '../../lib/query-keys';
import { Glyph } from '../dash/Dash';

const PRIORITY_DOT: Record<Notification['priority'], string> = {
  critical: 'bg-danger text-danger', high: 'bg-warn text-warn', normal: 'bg-blueprint text-blueprint',
};

// The activity feed (23 Dec 2026 dashboard review, after the "activity
// dropdown" pattern): an All / Unread switch, rows grouped under Today,
// Yesterday and Earlier, a small icon for what each row is about, and rows
// that rise in once when the panel opens. A notification that arrived in
// the last two minutes gives its unread dot one soft ring.

type GlyphName = Parameters<typeof Glyph>[0]['name'];
const RESOURCE_GLYPH: Record<string, GlyphName> = {
  issue: 'flag', rfi: 'doc', snag_item: 'check', qaqc_record: 'shield', submittal: 'doc',
  site_drawing: 'stack', site_drawing_import_batch: 'stack', site_drawing_sync: 'stack',
  user_task: 'check', request: 'user', meeting: 'clock', risk: 'alert',
};
const glyphFor = (resourceType?: string): GlyphName => (resourceType && RESOURCE_GLYPH[resourceType]) || 'alert';

const JUST_NOW_MS = 2 * 60 * 1000;
const isJustNow = (iso: string) => Date.now() - new Date(iso).getTime() < JUST_NOW_MS;

function RowIcon({ name, unread }: { name: GlyphName; unread: boolean }) {
  return (
    <span aria-hidden="true" className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center ${unread ? 'bg-blueprint/15 text-blueprint' : 'bg-base-700 text-ink-500'}`}>
      <Glyph name={name} />
    </span>
  );
}


/** buttonClassName restyles the icon button for where it sits (the sidebar's glass tiles). */
export function NotificationBell({ buttonClassName = '' }: { buttonClassName?: string }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuStyle = useMenuPosition(buttonRef, open);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const unreadQuery = useQuery({
    queryKey: notificationKeys.unreadCount(),
    queryFn: getUnreadCount,
    refetchInterval: 30_000, // safety net; the socket below pushes immediately when connected
  });

  const listQuery = useQuery({
    queryKey: notificationKeys.list(),
    queryFn: () => listNotifications({ perPage: 10 }),
    enabled: open,
  });

  // Real-time push (master spec section 4: "without requiring a page
  // refresh"). The 30s poll above stays as the fallback for a dropped/
  // never-connected socket, so a missed push is only ever a delayed
  // notification, never a lost one.
  const socket = useSyncExternalStore(subscribeToNotificationSocket, getNotificationSocketSnapshot);
  useEffect(() => {
    if (!socket) return;
    function onNew(n?: { id?: string; priority?: string }) {
      if (n?.id) playNotificationChime(n.id, n.priority);
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount() });
      queryClient.invalidateQueries({ queryKey: notificationKeys.list() });
    }
    socket.on('notification:new', onNew);
    return () => { socket.off('notification:new', onNew); };
  }, [socket, queryClient]);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount() });
      queryClient.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });

  const markGroupReadMutation = useMutation({
    mutationFn: (key: string) => markNotificationGroupRead(key),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount() });
      queryClient.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount() });
      queryClient.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });

  async function handleClick(n: Notification) {
    if (!n.readAt) markReadMutation.mutate(n.id);
    setOpen(false);
    if (!n.resourceType || !n.resourceId) return;

    // A personal task needs no project: open My tasks directly.
    if (n.resourceType === 'user_task' || n.resourceType === 'request') {
      const route = notificationRoute(n.resourceType, n.projectId ?? '', n.resourceId);
      if (route) navigate(route);
      return;
    }

    if (n.projectId) {
      const route = notificationRoute(n.resourceType, n.projectId, n.resourceId);
      if (route) navigate(route);
      return;
    }

    // Notifications created before project_id was added to the table
    // (migration 019) don't have it; issue notifications can still
    // resolve their project via the existing per-issue lookup; the other
    // types have no equivalent lookup, so they just stay marked read.
    if (n.resourceType === 'issue') {
      try {
        const issue = await lookupIssueProject(n.resourceId);
        navigate(`/projects/${issue.projectId}/issues?issueId=${n.resourceId}`);
      } catch {
        // Issue may have been deleted since the notification was created;
        // nothing sensible to navigate to.
      }
    }
  }

  const unreadCount = unreadQuery.data?.count ?? 0;
  const grouped = listQuery.data ? groupNotifications(listQuery.data.data) : [];
  const feed = filter === 'unread' ? grouped.filter(itemUnread) : grouped;
  const sections = sectionsByDay(feed);

  return (
    <div className="relative">
      <HeaderIconButton
        ref={buttonRef}
        className={buttonClassName}
        onClick={() => setOpen((v) => !v)}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        aria-expanded={open}
        animation={aBell}
        icon={<BellIcon className="w-5 h-5" />}
        count={unreadCount}
      />

      {open && createPortal(
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div style={menuStyle} className="fixed top-16 inset-x-4 md:inset-x-auto z-50 md:w-96 max-h-[32rem] tick-frame panel !bg-base-800 overflow-hidden flex flex-col shadow-xl dialog-in">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-base-600 shrink-0">
              <span className="text-sm font-semibold text-ink-100">Notifications</span>
              <div role="group" aria-label="Show" className="flex items-center gap-0 rounded-full border border-base-600 p-0 text-xs">
                {(['all', 'unread'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={`min-h-8 px-2 py-0 rounded-full transition-colors ${filter === f ? 'bg-blueprint-muted text-blueprint font-medium' : 'text-ink-300 hover:text-ink-100'}`}
                  >
                    {f === 'all' ? 'All' : `Unread${unreadCount > 0 ? ` ${unreadCount > 99 ? '99+' : unreadCount}` : ''}`}
                  </button>
                ))}
              </div>
              <span className="flex-1" />
              {unreadCount > 0 && (
                <button
                  onClick={() => markAllReadMutation.mutate()}
                  disabled={markAllReadMutation.isPending}
                  className="text-xs text-blueprint hover:text-blueprint-hover"
                >
                  Mark all read
                </button>
              )}
            </div>
            <div className="overflow-y-auto flex-1">
              {listQuery.isLoading && <p className="p-4 text-sm text-ink-500">Loading…</p>}
              {listQuery.data && listQuery.data.data.length === 0 && (
                <p className="p-4 text-sm text-ink-500">No notifications yet.</p>
              )}
              {listQuery.data && listQuery.data.data.length > 0 && feed.length === 0 && (
                <p className="p-4 text-sm text-ink-500">You're all caught up.</p>
              )}
              {sections.map((sec) => (
                <div key={sec.title} role="group" aria-label={sec.title}>
                  <div className="sticky top-0 z-10 px-4 py-2 text-eyebrow font-semibold uppercase tracking-[0.14em] text-ink-500 bg-base-800 border-b border-base-600">{sec.title}</div>
                  <div className="enter-stagger">
                    {sec.items.map((it) => it.kind === 'group' ? (
                      <button
                        key={it.groupKey}
                        onClick={() => {
                          if (it.unread > 0) markGroupReadMutation.mutate(it.groupKey);
                          setOpen(false);
                          // A bulk update spans many drawings: open the project's drawing register rather than one drawing.
                          if (it.projectId) navigate(`/projects/${it.projectId}/site-drawings`);
                        }}
                        className={`flex items-start gap-2 w-full text-left px-4 py-4 border-b border-base-600 last:border-b-0 hover:bg-base-700 transition-colors ${it.unread > 0 ? 'bg-blueprint/5' : ''}`}
                        data-testid="notification-group"
                      >
                        <RowIcon name="stack" unread={it.unread > 0} />
                        <div className="min-w-0 flex-1">
                          <div className={`text-sm ${it.unread > 0 ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{groupTitle(it)}</div>
                          <div className="text-xs text-ink-500 mt-0">{timeAgo(it.latest.createdAt)}</div>
                        </div>
                      </button>
                    ) : ((n) => (
                      <button
                        key={n.id}
                        onClick={() => handleClick(n)}
                        className={`flex items-start gap-2 w-full text-left px-4 py-4 border-b border-base-600 last:border-b-0 hover:bg-base-700 transition-colors ${
                          !n.readAt ? 'bg-blueprint/5' : ''
                        }`}
                      >
                        <RowIcon name={glyphFor(n.resourceType)} unread={!n.readAt} />
                        <div className="min-w-0 flex-1">
                          <div className={`text-sm ${!n.readAt ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{n.title}</div>
                          {n.body && <div className="text-xs text-ink-500 mt-0">{n.body}</div>}
                          <div className="flex items-center gap-2 mt-0">
                            <span className="text-xs text-ink-500">{timeAgo(n.createdAt)}</span>
                            {n.actionRequired && !n.acknowledgedAt && <span className="badge bg-warn/15 text-warn text-xs">Action required</span>}
                          </div>
                        </div>
                        {!n.readAt && (
                          <span
                            role="img"
                            aria-label="Unread"
                            className={`w-2 h-2 rounded-full mt-2 shrink-0 ${PRIORITY_DOT[n.priority]} ${isJustNow(n.createdAt) ? 'dot-ping' : ''}`}
                          />
                        )}
                      </button>
                    ))(it.notification))}
                  </div>
                </div>
              ))}
            </div>
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="block text-center px-4 py-2 text-xs text-blueprint hover:text-blueprint-hover border-t border-base-600 shrink-0"
            >
              View all notifications
            </Link>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

