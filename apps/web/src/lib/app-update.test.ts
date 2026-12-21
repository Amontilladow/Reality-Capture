import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_BUILD,
  __resetForTests,
  applyUpdate,
  checkForUpdate,
  installChunkErrorReload,
  isSafeToReload,
  isUpdateAvailable,
  onRouteChange,
  subscribeToUpdates,
} from './app-update';

const reload = vi.fn();

function serve(build: string | null, ok = true) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => ({ build }) })));
}

beforeEach(() => {
  __resetForTests();
  sessionStorage.clear();
  reload.mockReset();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
  document.body.innerHTML = '';
});

afterEach(() => vi.unstubAllGlobals());

describe('checkForUpdate', () => {
  it('reports nothing new while the server has this build', async () => {
    serve(CURRENT_BUILD);
    expect(await checkForUpdate(true)).toBe(false);
  });

  it('spots a newer build and tells subscribers', async () => {
    const listener = vi.fn();
    subscribeToUpdates(listener);
    serve('next-build');
    expect(await checkForUpdate(true)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('asks past every cache', async () => {
    serve(CURRENT_BUILD);
    await checkForUpdate(true);
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toMatch(/^\/version\.json\?t=\d+$/);
    expect(init).toMatchObject({ cache: 'no-store' });
  });

  it('ignores a missing file or a network failure', async () => {
    serve(null, false);
    expect(await checkForUpdate(true)).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await checkForUpdate(true)).toBe(false);
  });

  it('does not ask again within 30 seconds unless forced', async () => {
    serve(CURRENT_BUILD);
    await checkForUpdate(true);
    await checkForUpdate();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('moving onto the new build', () => {
  it('reloads on the next page change once a new build is live', async () => {
    serve('next-build');
    await checkForUpdate(true);
    onRouteChange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on a page change when nothing is new', async () => {
    serve(CURRENT_BUILD);
    await checkForUpdate(true);
    onRouteChange();
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads only once per new build, so a stale server copy cannot loop', async () => {
    serve('next-build');
    await checkForUpdate(true);
    expect(applyUpdate()).toBe(true);
    expect(applyUpdate()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(isUpdateAvailable()).toBe(true);
  });
});

describe('isSafeToReload', () => {
  it('is safe on a quiet page', () => {
    expect(isSafeToReload()).toBe(true);
  });

  it('waits while someone is typing', () => {
    document.body.innerHTML = '<textarea id="t"></textarea>';
    (document.getElementById('t') as HTMLTextAreaElement).focus();
    expect(isSafeToReload()).toBe(false);
  });

  it('waits while a dialog is open', () => {
    document.body.innerHTML = '<div role="dialog">Raise issue</div>';
    expect(isSafeToReload()).toBe(false);
  });
});

describe('installChunkErrorReload', () => {
  it('reloads once when a page fails to load part of the app, then lets the error show', () => {
    installChunkErrorReload(window);
    const first = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    const second = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
