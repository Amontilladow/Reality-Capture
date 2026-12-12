import aBell from 'react-useanimations/lib/notification4';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listNotifications, getUnreadCount, markNotificationRead, markAllNotificationsRead,
  lookupIssueProject, markNotificationGroupRead, type Notification,
} from '../../lib/notifications.api';
import { subscribeToNotificationSocket, getNotificationSocketSnapshot } from '../../lib/notification-socket';
import { BellIcon, HeaderIconButton } from './HeaderIconButton';
import { useMenuPosition } from './useMenuPosition';
import { createPortal } from 'react-dom';
import { notificationRoute } from '@engineeringos/types';
import { groupNotifications, groupTitle } from '../../lib/notification-groups';
import { playNotificationChime } from '../../lib/notification-sound';

const PRIORITY_DOT: Record<Notification['priority'], string> = {
  critical: 'bg-danger', high: 'bg-warn', normal: 'bg-blueprint',
};

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** buttonClassName restyles the icon button for where it sits (the sidebar's glass tiles). */
export function NotificationBell({ buttonClassName = '' }: { buttonClassName?: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuStyle = useMenuPosition(buttonRef, open);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const unreadQuery = useQuery({
    queryKey: ['notifications-unread-count'],
    queryFn: getUnreadCount,
    refetchInterval: 30_000, // safety net; the socket below pushes immediately when connected
  });

  const listQuery = useQuery({
    queryKey: ['notifications-list'],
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
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
    }
    socket.on('notification:new', onNew);
    return () => { socket.off('notification:new', onNew); };
  }, [socket, queryClient]);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
    },
  });

  const markGroupReadMutation = useMutation({
    mutationFn: (key: string) => markNotificationGroupRead(key),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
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
          <div style={menuStyle} className="fixed top-16 inset-x-4 md:inset-x-auto z-50 md:w-80 max-h-96 tick-frame panel !bg-base-800 overflow-hidden flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-4 py-2 border-b border-base-600 shrink-0">
              <span className="text-sm font-semibold text-ink-100">Notifications</span>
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
              {listQuery.data && groupNotifications(listQuery.data.data).map((it) => it.kind === 'group' ? (
                <button
                  key={it.groupKey}
                  onClick={() => {
                    if (it.unread > 0) markGroupReadMutation.mutate(it.groupKey);
                    setOpen(false);
                    // A bulk update spans many drawings: open the project's drawing register rather than one drawing.
                    if (it.projectId) navigate(`/projects/${it.projectId}/site-drawings`);
                  }}
                  className={`block w-full text-left px-4 py-4 border-b border-base-600 last:border-b-0 hover:bg-base-700 transition-colors ${it.unread > 0 ? 'bg-blueprint/5' : ''}`}
                  data-testid="notification-group"
                >
                  <div className={`text-sm ${it.unread > 0 ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{groupTitle(it)}</div>
                  <div className="text-xs text-ink-500 mt-0">{timeAgo(it.latest.createdAt)}</div>
                </button>
              ) : ((n) => (
                <button
                  key={n.id}
                  onClick={() => handleClick(n)}
                  className={`block w-full text-left px-4 py-4 border-b border-base-600 last:border-b-0 hover:bg-base-700 transition-colors ${
                    !n.readAt ? 'bg-blueprint/5' : ''
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {!n.readAt && <span className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${PRIORITY_DOT[n.priority]}`} />}
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm ${!n.readAt ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{n.title}</div>
                      {n.body && <div className="text-xs text-ink-500 mt-0">{n.body}</div>}
                      <div className="flex items-center gap-2 mt-0">
                        <span className="text-xs text-ink-500">{timeAgo(n.createdAt)}</span>
                        {n.actionRequired && !n.acknowledgedAt && <span className="badge bg-warn/15 text-warn text-xs">Action required</span>}
                      </div>
                    </div>
                  </div>
                </button>
              ))(it.notification))}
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

