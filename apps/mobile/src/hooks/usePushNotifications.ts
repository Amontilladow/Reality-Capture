import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useAuthStore } from '../store/auth.store';
import { usePushStore } from '../store/push.store';
import { targetFromPushData } from '../lib/push/pushTarget';
import { isNewTap } from '../lib/push/lifecycle';
import { enablePush, getInstallationId, installForegroundHandler, mayRegisterAutomatically } from '../lib/push/registration';
import { getUnreadCount, registerMobileDevice } from '../lib/notifications.api';

const LAST_TAP_KEY = 'eos_push_last_tap';

// Mounted once for the whole app, signed in or not: a notification tapped while signed out must still be
// captured, wait in the store, and resume after login. Each tap is handled once, even across relaunches.
export function usePushTaps() {
  const setPending = usePushStore((s) => s.setPending);
  useEffect(() => {
    installForegroundHandler();
    let last: string | null = null;
    let alive = true;
    async function open(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (last === null) last = await SecureStore.getItemAsync(LAST_TAP_KEY).catch(() => null);
      if (!alive || !isNewTap(last, id)) return;
      last = id;
      await SecureStore.setItemAsync(LAST_TAP_KEY, id).catch(() => {});
      const { data, target } = targetFromPushData(response.notification.request.content.data);
      setPending({ notificationId: data.notificationId, target });
    }
    const sub = Notifications.addNotificationResponseReceivedListener((r) => { open(r); });
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    return () => { alive = false; sub.remove(); };
  }, [setPending]);
}

// Mounted only while signed in. Registers the phone, keeps the token fresh, and keeps the unread badge current.
export function usePushNotifications() {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const setUnread = usePushStore((s) => s.setUnread);

  // Register on sign-in unless the person switched push off, or the phone was removed or blocked. Permission is
  // asked the first time. This path is AUTOMATIC: it never re-enrols a removed phone (explicit: false).
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      if (!(await mayRegisterAutomatically(userId))) return;
      if (!cancelled) await enablePush({ userId, askPermission: true });
    })();
    return () => { cancelled = true; };
  }, [userId]);

  // The OS rotates the token occasionally: register the new one for this install (automatic, same rules).
  useEffect(() => {
    if (!userId) return;
    const sub = Notifications.addPushTokenListener(async (t) => {
      try {
        if (!(await mayRegisterAutomatically(userId)) || typeof t.data !== 'string') return;
        await registerMobileDevice({ installationId: await getInstallationId(), platform: Platform.OS === 'ios' ? 'ios' : 'android', token: t.data });
      } catch { /* retried on the next app start */ }
    });
    return () => sub.remove();
  }, [userId]);

  // Unread count for the tab badge: loaded on sign-in and refreshed every time the app returns to the foreground.
  useEffect(() => {
    if (!userId) return;
    const refresh = () => { getUnreadCount().then((r) => setUnread(r.count)).catch(() => {}); };
    refresh();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    return () => sub.remove();
  }, [userId, setUnread]);
}
