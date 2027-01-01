// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { readSharedPhotos, takenAtFromName } from './shared-photos';

/** A tiny stand-in for the Cache API, shared by the service worker and the page. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: string | Request) => (typeof r === 'string' ? `https://m4os.test${r}` : r.url);
  return {
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        put: async (r: string, res: Response) => void store.set(key(r), res),
        keys: async () => [...store.keys()].map((url) => ({ url })),
        match: async (r: Request) => store.get(r.url)?.clone(),
      };
    },
  };
}

function loadWorker(cacheStorage: ReturnType<typeof fakeCaches>) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const self = { location: { origin: 'https://m4os.test' }, addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; } };
  const redirect = { redirect: (url: string, status: number) => ({ url, status }) };
  new Function('self', 'caches', 'Response', readFileSync('public/sw.js', 'utf8'))(
    self, cacheStorage, Object.assign(function R(body: BodyInit, init: ResponseInit) { return new Response(body, init); }, redirect),
  );
  return listeners.fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe('shared photos', () => {
  it('keeps a photo posted to the share target and hands it to the page', async () => {
    const store = fakeCaches();
    const onFetch = loadWorker(store);
    const form = new FormData();
    form.append('photos', new File(['jpeg-bytes'], 'PANO 1.jpg', { type: 'image/jpeg' }));
    let answer: Promise<{ url: string; status: number }> | undefined;
    onFetch({
      request: { method: 'POST', url: 'https://m4os.test/share-capture', formData: async () => form },
      respondWith: (p: Promise<{ url: string; status: number }>) => { answer = p; },
    });
    await expect(answer).resolves.toEqual({ url: '/share-capture', status: 303 });
    vi.stubGlobal('caches', store);
    const [found] = await readSharedPhotos();
    expect(found.file.name).toBe('PANO 1.jpg');
    expect(found.file.type).toBe('image/jpeg');
  });

  it('leaves every other request alone', () => {
    const onFetch = loadWorker(fakeCaches());
    const respondWith = vi.fn();
    onFetch({ request: { method: 'GET', url: 'https://m4os.test/share-capture' }, respondWith });
    onFetch({ request: { method: 'POST', url: 'https://m4os.test/api/v1/captures' }, respondWith });
    onFetch({ request: { method: 'POST', url: 'https://elsewhere.test/share-capture' }, respondWith });
    expect(respondWith).not.toHaveBeenCalled();
  });

  it('reads the capture time from the file name only when it is a real date', () => {
    expect(takenAtFromName('PANO_20260102_093015.jpg')).toBe(new Date(2026, 0, 2, 9, 30, 15).toISOString());
    expect(takenAtFromName('PANO_20261399_093015.jpg')).toBeUndefined();
    expect(takenAtFromName('holiday.jpg')).toBeUndefined();
  });
});
