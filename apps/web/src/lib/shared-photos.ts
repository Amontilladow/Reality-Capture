// Photos another app shared into M4OS. The service worker (public/sw.js) puts them in this cache; the
// /share-capture page reads them. They stay on the device until uploaded or discarded.
const SHARE_CACHE = 'm4os-shared-photos';

export interface SharedPhoto { key: string; file: File }

/** When the photo was taken, read from names such as PANO_20270101_093015.jpg (the phone's local time). */
export function takenAtFromName(name: string): string | undefined {
  const m = /(?:^|_)(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})(?:\D|$)/.exec(name);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const at = new Date(y, mo - 1, d, h, mi, s);
  return at.getMonth() === mo - 1 && at.getDate() === d && at.getTime() <= Date.now() ? at.toISOString() : undefined;
}

export async function readSharedPhotos(): Promise<SharedPhoto[]> {
  if (typeof caches === 'undefined') return [];
  const cache = await caches.open(SHARE_CACHE);
  const photos = await Promise.all((await cache.keys()).map(async (request) => {
    const response = await cache.match(request);
    if (!response) return null;
    const blob = await response.blob();
    const name = decodeURIComponent(response.headers.get('x-file-name') ?? 'photo.jpg');
    const type = response.headers.get('content-type') ?? 'image/jpeg';
    return { key: request.url, file: new File([blob], name, { type }) };
  }));
  return photos.filter((p): p is SharedPhoto => p !== null);
}

export async function removeSharedPhoto(key: string): Promise<void> {
  if (typeof caches === 'undefined') return;
  await (await caches.open(SHARE_CACHE)).delete(key);
}
