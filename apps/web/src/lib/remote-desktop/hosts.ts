// Saved TailRemote addresses. M4OS never connects to these PCs: the address is
// only opened in a new tab, and the list stays in this browser.

export interface SavedHost { id: string; name: string; url: string }

export const MAX_HOSTS = 20;

const hostsKey = (userId: string | null | undefined) => `m4os.remote-desktop.hosts.${userId ?? 'anon'}`;

/** Accepts http(s) addresses only. Returns the normalised address, or null. */
export function normaliseHostUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 300) return null;
  // "host:7443" looks like a scheme, so only "://" or the known opaque schemes count as one.
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(javascript|data|blob|file|vbscript|mailto):/i.test(text);
  const withScheme = hasScheme ? text : `https://${text}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function loadHosts(userId: string | null | undefined, storage: Pick<Storage, 'getItem'> | null = safeStorage()): SavedHost[] {
  try {
    const parsed = JSON.parse(storage?.getItem(hostsKey(userId)) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: SavedHost[] = [];
    for (const [i, h] of parsed.entries()) {
      if (!h || typeof h !== 'object') continue;
      const { id, name, url } = h as Partial<SavedHost>;
      const safe = typeof url === 'string' ? normaliseHostUrl(url) : null;
      if (!safe) continue; // a tampered or unsafe address is dropped, never opened
      out.push({ id: typeof id === 'string' && id ? id : `restored-${i}`, name: typeof name === 'string' && name ? name : 'Untitled PC', url: safe });
    }
    return out.slice(0, MAX_HOSTS);
  } catch {
    return [];
  }
}

export function saveHosts(userId: string | null | undefined, list: SavedHost[], storage: Pick<Storage, 'setItem'> | null = safeStorage()): boolean {
  try {
    storage?.setItem(hostsKey(userId), JSON.stringify(list.slice(0, MAX_HOSTS)));
    return !!storage;
  } catch {
    return false;
  }
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
