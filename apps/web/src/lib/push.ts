import { apiDelete, apiGet, apiPost } from './api/client';

// Phone/browser push notifications (Web Push). The server mirrors every
// in-platform notification to the devices a person switched on here; see
// apps/api/src/modules/notifications/web-push.service.ts and public/sw.js.

export type PushState =
  | 'unavailable'   // not set up on this deployment yet (no public key)
  | 'unsupported'   // this browser can't do web push at all
  | 'ios-install'   // iPhone/iPad in Safari: must be added to the home screen first
  | 'blocked'       // the person (or browser) denied notifications for this site
  | 'off'
  | 'on';

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch support tells them apart.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function browserSupportsPush(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getPushPublicKey(): Promise<string | null> {
  const res = await apiGet<{ publicKey: string | null }>('/notifications/push/config');
  return res.publicKey;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register('/sw.js');
}

export async function getPushState(publicKey: string | null): Promise<PushState> {
  if (!publicKey) return 'unavailable';
  if (isIos() && !isStandalone()) return 'ios-install';
  if (!browserSupportsPush()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

// VAPID keys travel as URL-safe base64; the browser wants raw bytes.
function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export async function enablePush(publicKey: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await apiPost('/notifications/push/subscriptions', { endpoint: json.endpoint, keys: json.keys });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  if (!('serviceWorker' in navigator)) return 'off';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    try {
      await apiDelete('/notifications/push/subscriptions', { data: { endpoint: sub.endpoint } });
    } finally {
      await sub.unsubscribe();
    }
  }
  return 'off';
}
