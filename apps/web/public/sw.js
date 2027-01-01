/* M4OS service worker: phone/browser push notifications, and photos shared into M4OS from another app.
 * It deliberately caches no pages and answers no page loads, so the site always loads fresh from the
 * network. The one request it handles is the share target in manifest.webmanifest. */

// Where a shared photo waits for the /share-capture page (src/lib/shared-photos.ts reads the same names).
const SHARE_PATH = '/share-capture';
const SHARE_CACHE = 'm4os-shared-photos';

async function keepShared(request) {
  try {
    const files = (await request.formData()).getAll('photos').filter((f) => typeof f !== 'string');
    if (files.length) {
      // A new share replaces an unsent one; the original stays on the phone.
      await caches.delete(SHARE_CACHE);
      const cache = await caches.open(SHARE_CACHE);
      await Promise.all(files.map((file, i) => cache.put(`/shared-photo/${i}`, new Response(file, {
        headers: { 'content-type': file.type || 'image/jpeg', 'x-file-name': encodeURIComponent(file.name || `photo-${i + 1}.jpg`) },
      }))));
    }
    return Response.redirect(SHARE_PATH, 303);
  } catch {
    return Response.redirect(`${SHARE_PATH}?failed=1`, 303);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'POST') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== SHARE_PATH) return;
  event.respondWith(keepShared(request));
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'M4OS';
  const critical = data.priority === 'critical';
  // Sound always follows the device's own notification settings (browsers
  // don't let a website choose a sound). Critical ones get a longer
  // vibration on Android and stay on screen until tapped or dismissed.
  const options = {
    body: data.body || '',
    icon: '/logo-mark.png',
    badge: '/favicon.png',
    tag: data.tag,
    data: { url: data.url || '/notifications' },
    requireInteraction: critical,
  };
  if (critical) options.vibrate = [300, 150, 300, 150, 600];
  event.waitUntil(self.registration.showNotification(critical ? `Urgent: ${title}` : title, options));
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
