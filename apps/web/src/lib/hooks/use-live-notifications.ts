import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listNotifications, type Notification } from '../api/notifications.api';
import { subscribeToNotificationSocket, getNotificationSocketSnapshot } from '../notification-socket';
import { notificationKeys } from '../query-keys';

// The latest notifications for the live layer (hero ticker and Live
// activity card), pushed by the notification socket like the bell, with a
// 30s poll as the fallback. The key sits under notifications-list, so the
// bell's own refreshes update it too. `fresh` holds the ids that arrived
// after the first load, so a row can slide in once when it is new.
export function useLiveNotifications(limit: number, projectId?: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...notificationKeys.list(), 'live', limit],
    queryFn: () => listNotifications({ perPage: limit }),
    refetchInterval: 30_000,
  });

  const socket = useSyncExternalStore(subscribeToNotificationSocket, getNotificationSocketSnapshot);
  useEffect(() => {
    if (!socket) return;
    const onNew = () => queryClient.invalidateQueries({ queryKey: [...notificationKeys.list(), 'live', limit] });
    socket.on('notification:new', onNew);
    return () => { socket.off('notification:new', onNew); };
  }, [socket, queryClient, limit]);

  const all: Notification[] = query.data?.data ?? [];
  const items = projectId ? all.filter((n) => !n.projectId || n.projectId === projectId) : all;

  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!query.data) return;
    const ids = query.data.data.map((n) => n.id);
    if (seen.current === null) { seen.current = new Set(ids); return; }
    const arrived = ids.filter((id) => !seen.current!.has(id));
    ids.forEach((id) => seen.current!.add(id));
    if (arrived.length > 0) setFresh(new Set(arrived));
  }, [query.data]);

  return { items, fresh, isLoading: query.isLoading, isError: query.isError };
}
