/* M4OS service worker: phone/browser push notifications only.
 * It deliberately does no caching and handles no fetches, so the site
 * always loads fresh from the network exactly as before. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'M4OS';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/logo-mark.png',
    badge: '/favicon.png',
    tag: data.tag,
    data: { url: data.url || '/notifications' },
  }));
});

// Tapping a notification opens the page it is about: reuses an open M4OS
// tab when there is one, otherwise opens a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/notifications', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
        await w.focus();
        if ('navigate' in w) await w.navigate(url);
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
