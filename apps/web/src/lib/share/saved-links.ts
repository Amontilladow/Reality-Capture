// Stored-share links are kept on this device only, so "My stored shares" can
// offer "Copy link" again. The server never has the key, so it can't rebuild
// a link; on another device a share can be deleted but not re-copied.
const KEY = 'm4os-share-links';

function read(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}
function write(v: Record<string, string>) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked: links just aren't remembered */ }
}

export const savedLinks = {
  get: (id: string): string | undefined => read()[id],
  set(id: string, link: string) { write({ ...read(), [id]: link }); },
  remove(id: string) { const v = read(); delete v[id]; write(v); },
  /** Forget links for shares that no longer exist. */
  prune(liveIds: string[]) {
    const keep = new Set(liveIds);
    write(Object.fromEntries(Object.entries(read()).filter(([id]) => keep.has(id))));
  },
};
