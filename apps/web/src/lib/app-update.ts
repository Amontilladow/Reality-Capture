// Keeps every open copy of M4OS on the latest release.
//
// M4OS is a single-page app: once a tab (or the app added to a phone's home
// screen) has loaded, it keeps running that build's code until it is fully
// reloaded, which on a phone can be days. Each build writes /version.json
// with its own id (vite.config.ts) and the code carries the same id as
// __APP_BUILD__. This module asks the server for /version.json now and then;
// when the id differs, a newer release is live and the page is reloaded at a
// moment that loses nothing:
//
//   1. on the next move to another page (the person is leaving this one);
//   2. when the app comes back to the screen after a while away, if nothing is
//      being typed and no dialog is open;
//   3. at once when the person presses Update on the banner (UpdateBanner).
//
// The same reload also fixes a page that fails to load a part of the app
// after a release replaced it (installChunkErrorReload below).

type Listener = () => void;

const CHECK_EVERY_MS = 5 * 60_000;
const MIN_GAP_MS = 30_000;
// Back on screen after this long away: reload without asking, if safe.
const AWAY_RELOAD_MS = 10 * 60_000;
const RELOADED_FOR_KEY = 'm4os-reloaded-for-build';
const CHUNK_RELOAD_KEY = 'm4os-chunk-reload-at';

const listeners = new Set<Listener>();
let latestBuild: string | null = null;
let lastCheck = 0;
let hiddenAt: number | null = null;
let started = false;

export const CURRENT_BUILD: string = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev';

export function isUpdateAvailable(): boolean {
  return latestBuild !== null && latestBuild !== CURRENT_BUILD;
}

export function subscribeToUpdates(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setLatest(build: string) {
  if (build === latestBuild) return;
  latestBuild = build;
  listeners.forEach((l) => l());
}

/** Asks the server which build is live. Returns true when it is newer than this one. */
export async function checkForUpdate(force = false): Promise<boolean> {
  const now = Date.now();
  if (!force && now - lastCheck < MIN_GAP_MS) return isUpdateAvailable();
  lastCheck = now;
  try {
    // The query string and no-store keep every cache (browser, proxy, CDN) out of the way.
    const res = await fetch(`/version.json?t=${now}`, { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) return isUpdateAvailable();
    const body = (await res.json()) as { build?: unknown };
    if (typeof body.build === 'string' && body.build.length > 0) setLatest(body.build);
  } catch {
    // Offline or the file is missing: try again on the next trigger.
  }
  return isUpdateAvailable();
}

/** True when a reload now would not throw away anything the person is doing. */
export function isSafeToReload(doc: Document = document): boolean {
  const active = doc.activeElement as HTMLElement | null;
  if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return false;
  if (doc.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return false;
  return true;
}

/**
 * Reloads onto the new build. Reloading makes the browser check the page with
 * the server, so a stale copy kept by the browser is replaced too. Reloads at
 * most once per new build, so a page can never loop if the server is still
 * handing out the old copy.
 */
export function applyUpdate(): boolean {
  if (!isUpdateAvailable() || !latestBuild) return false;
  try {
    if (sessionStorage.getItem(RELOADED_FOR_KEY) === latestBuild) return false;
    sessionStorage.setItem(RELOADED_FOR_KEY, latestBuild);
  } catch {
    // Storage blocked: still reload once; the banner stays the way out after that.
  }
  window.location.reload();
  return true;
}

/** Called on every move to another page: switches to the new build if there is one. */
export function onRouteChange(): void {
  if (isUpdateAvailable()) {
    applyUpdate();
    return;
  }
  void checkForUpdate();
}

async function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    return;
  }
  const awayFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
  hiddenAt = null;
  const available = await checkForUpdate(true);
  if (available && awayFor >= AWAY_RELOAD_MS && isSafeToReload()) applyUpdate();
}

/** Starts the checks. Safe to call more than once. Does nothing in the dev server. */
export function startUpdateWatcher(): void {
  if (started || import.meta.env.DEV || typeof window === 'undefined') return;
  started = true;
  void checkForUpdate(true);
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void checkForUpdate();
  }, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => void onVisibilityChange());
  window.addEventListener('focus', () => void checkForUpdate());
  window.addEventListener('online', () => void checkForUpdate(true));
}

/**
 * After a release, an open page may ask for a part of the app (a page's code
 * file) that the new release no longer has. Vite reports that as
 * 'vite:preloadError'; without this the page goes blank. Reload once to pick
 * up the new release; if it happens again within a minute, let the error show
 * instead of looping.
 */
export function installChunkErrorReload(win: Window = window): void {
  win.addEventListener('vite:preloadError', (event) => {
    let last = 0;
    try { last = Number(win.sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0); } catch { /* storage blocked */ }
    if (Date.now() - last < 60_000) return;
    event.preventDefault();
    try { win.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now())); } catch { /* storage blocked */ }
    win.location.reload();
  });
}

/** Test hook: forget everything learned so far. */
export function __resetForTests(): void {
  latestBuild = null;
  lastCheck = 0;
  hiddenAt = null;
  started = false;
  listeners.clear();
}
