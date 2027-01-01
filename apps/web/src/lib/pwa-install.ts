import { useSyncExternalStore } from 'react';

// Installing M4OS as its own app (Moe, 26 Dec 2026: "add the install button inside m4os main screen, next to project
// windows so everyone can see it easily"). Done the way leading web apps do it:
//   1. Chrome, Edge, Samsung Internet and Android browsers fire `beforeinstallprompt` once the site is installable. We
//      keep that event and show our own button; a tap opens the browser's real install window.
//   2. Safari (iPhone, iPad, Mac) and Firefox on Android have no such event, so the button shows the few taps the
//      browser needs instead (Share > Add to Home Screen, File > Add to Dock, menu > Install).
//   3. Once M4OS runs as the installed app, or the browser says it was just installed, the button goes away.
// The event can fire before React has painted the Projects page, so the listener is set up in main.tsx at start.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export type InstallMode =
  | 'prompt'          // the browser's own install window is ready
  | 'ios'             // iPhone or iPad: Share > Add to Home Screen
  | 'mac-safari'      // Safari on a Mac: File > Add to Dock
  | 'android-manual'  // Android browser that hasn't offered its install window (yet): menu > Install / Add to Home screen
  | 'desktop-manual'  // Chrome or Edge on a PC that hasn't offered its install window (yet): install icon or menu
  | 'none';           // already the app, already installed, or this browser can't install web apps

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Called once from main.tsx, before the first render. Safe to call twice. */
let started = false;
export function startInstallPromptCapture(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep the browser's mini bar from popping up on its own; our button offers it instead.
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    emit();
  });
}

/** Some browsers (older Chrome on Android, Samsung Internet) only offer installing once a service worker is in place.
 *  M4OS's worker (public/sw.js) caches no pages and only handles photos shared into M4OS, so registering it changes
 *  nothing about how pages load; it is the same worker phone notifications already use. Called from the signed-in Projects page only,
 *  so public pages never register it. */
let workerRequested = false;
export function ensureAppWorker(): void {
  if (workerRequested || typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  workerRequested = true;
  navigator.serviceWorker.register('/sw.js').catch(() => { /* not fatal: current browsers install without it */ });
}

/** The M4OS Android app (apps/android-twa): a Trusted Web Activity that opens m4os.com full screen. Staff download it
 *  from the Install app button on Android phones (Moe, 26 Dec 2026: "Build the APK"); no Google Play account. Keep
 *  version in step with versionName in apps/android-twa/app/build.gradle. Set to null to stop offering the download. */
export const ANDROID_APP: { packageId: string; url: string; version: string; sizeMb: number } | null = {
  packageId: 'com.m4contracting.m4os',
  url: '/downloads/m4os.apk',
  version: '1.0.2',
  sizeMb: 2.5,
};

export function isAndroidDevice(): boolean {
  return typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);
}

export function isRunningAsApp(): boolean {
  if (typeof window === 'undefined') return false;
  // Inside the Android app, Chrome reports the app as the page's referrer on the first load.
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) return true;
  const mq = (q: string) => window.matchMedia?.(q).matches === true;
  return mq('(display-mode: standalone)') || mq('(display-mode: window-controls-overlay)') || mq('(display-mode: minimal-ui)')
    || mq('(display-mode: fullscreen)')
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIosDevice(ua: string): boolean {
  // iPadOS reports itself as a Mac; touch support tells them apart.
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function isMacSafari(ua: string): boolean {
  // Safari 17+ on macOS Sonoma installs web apps with File > Add to Dock. Chrome, Edge and Firefox on a Mac all put
  // their own names in the user agent, so a Mac Safari UA is "Safari" without them.
  return ua.includes('Macintosh') && navigator.maxTouchPoints <= 1 && /Version\/(\d+)/.test(ua) && /Safari\//.test(ua)
    && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua) && Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0) >= 17;
}

export function currentInstallMode(): InstallMode {
  if (typeof window === 'undefined' || installed || isRunningAsApp()) return 'none';
  if (deferred) return 'prompt';
  const ua = navigator.userAgent;
  if (isIosDevice(ua)) return 'ios';
  if (isMacSafari(ua)) return 'mac-safari';
  // Chrome holds its install offer back until the person has tapped the page and stayed about 30 seconds, and some
  // Android browsers (Samsung Internet, Firefox, Edge) never send it. So the button never waits for the offer: until
  // it arrives, a tap shows the browser's own menu steps, and once it arrives a tap opens the real install window.
  // (Moe, 26 Dec 2026: "Cannot see install button on phone".) Only a confirmed install hides it (checkInstalled).
  if (/Android/.test(ua)) return 'android-manual';
  if (/Chrome|Chromium|Edg\//.test(ua) && !/OPR|Firefox/.test(ua) && !/Mobile/.test(ua)) return 'desktop-manual';
  return 'none';
}

/** Chrome and Edge can say whether this very site is already installed on the device (manifest
 *  related_applications lists M4OS itself). The browser sends no install offer for an installed app, so without this
 *  an already-installed phone would keep showing the button. Runs once, in the background. */
let checked = false;
export async function checkInstalled(): Promise<void> {
  if (checked || typeof navigator === 'undefined') return;
  checked = true;
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<Array<{ platform: string }>> };
  if (typeof nav.getInstalledRelatedApps !== 'function') return;
  try {
    const apps = await nav.getInstalledRelatedApps();
    // 'webapp': installed from the browser; 'play': the Android app (manifest related_applications lists both).
    if (apps.some((a) => a.platform === 'webapp' || a.platform === 'play')) { installed = true; emit(); }
  } catch { /* not supported here: keep showing the button */ }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useInstallMode(): InstallMode {
  return useSyncExternalStore(subscribe, currentInstallMode, () => 'none');
}

/** True when the browser's own install window can be opened right now. */
export function canPromptInstall(): boolean {
  return deferred !== null;
}

/** Opens the browser's own install window. Resolves to true when the person chose Install. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  // The event can be used only once, whatever the person chooses.
  deferred = null;
  await event.prompt();
  const choice = await event.userChoice;
  if (choice.outcome === 'accepted') installed = true;
  emit();
  return choice.outcome === 'accepted';
}

/** Test hook: forget everything captured so far. */
export function __resetInstallStateForTests(): void {
  deferred = null;
  installed = false;
  checked = false;
  emit();
}
