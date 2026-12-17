import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import { useAuthStore } from '../store/auth.store';
import { usePushStore } from '../store/push.store';
import { targetFromPushData } from '../lib/push/pushTarget';
import { enablePush, installForegroundHandler, isPushOptedOut } from '../lib/push/registration';
import { getUnreadCount, registerMobileDevice } from '../lib/notifications.api';
import { getInstallationId } from '../lib/push/registration';
import { Platform } from 'react-native';

// Mounted once, inside the signed-in app. Registers the phone, keeps the token fresh, counts unread, and turns a
// tapped notification (app closed, in background, or open) into a pending open the navigator consumes.
export function usePushNotifications() {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const setPending = usePushStore((s) => s.setPending);
  const setUnread = usePushStore((s) => s.setUnread);
  const handled = useRef<string | null>(null);

  useEffect(() => { installForegroundHandler(); }, []);

  // Register on sign-in unless the person switched push off on this phone; ask permission only the first time.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      if (await isPushOptedOut()) return;
      if (!cancelled) await enablePush({ askPermission: true });
    })();
    return () => { cancelled = true; };
  }, [userId]);

  // The OS rotates the token occasionally: register the new one for this install.
  useEffect(() => {
    if (!userId) return;
    const sub = Notifications.addPushTokenListener(async (t) => {
      try {
        if (await isPushOptedOut() || typeof t.data !== 'string') return;
        await registerMobileDevice({ installationId: await getInstallationId(), platform: Platform.OS === 'ios' ? 'ios' : 'android', token: t.data });
      } catch { /* retried on the next app start */ }
    });
    return () => sub.remove();
  }, [userId]);

  // A tap while the app is running (foreground or background), and a tap that cold-started the app.
  useEffect(() => {
    function open(response: Notifications.NotificationResponse | null) {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handled.current === id) return; // the same tap is never handled twice
      handled.current = id;
      const { data, target } = targetFromPushData(response.notification.request.content.data);
      setPending({ notificationId: data.notificationId, target });
    }
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    return () => sub.remove();
  }, [setPending]);

  // Unread count for the tab badge; refreshed when the app comes back and after the list changes.
  useEffect(() => {
    if (!userId) return;
    getUnreadCount().then((r) => setUnread(r.count)).catch(() => {});
  }, [userId, setUnread]);
}
