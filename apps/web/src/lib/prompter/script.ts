// Script reader: turns plain script text into lines for the prompter and keeps
// saved scripts in this browser. Nothing is uploaded.

export type PromptLine = { kind: 'text' | 'cue' | 'heading' | 'gap'; text: string };

export const MAX_SCRIPT_CHARS = 60000;

// "[Pause: show RFI-0142]" is a cue box, "# Intro" a heading, an empty line a gap.
export function parseScript(raw: string): PromptLine[] {
  const out: PromptLine[] = [];
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim();
    if (!t) { if (out.length && out[out.length - 1].kind !== 'gap') out.push({ kind: 'gap', text: '' }); continue; }
    const cue = /^\[([^[\]]+)\]$/.exec(t);
    if (cue) { out.push({ kind: 'cue', text: cue[1].trim() }); continue; }
    const head = /^#{1,3}\s+(.+)$/.exec(t);
    if (head) { out.push({ kind: 'heading', text: head[1].trim() }); continue; }
    out.push({ kind: 'text', text: t });
  }
  while (out.length && out[out.length - 1].kind === 'gap') out.pop();
  return out;
}

export function countWords(raw: string): number {
  return raw.split(/\s+/).filter(Boolean).length;
}

// Reading time at about 150 words a minute (a comfortable speaking pace).
export function readingSeconds(raw: string, wordsPerMinute = 150): number {
  // Only what is read aloud: cue notes and heading marks are not counted.
  const spoken = parseScript(raw).filter((l) => l.kind === 'text' || l.kind === 'heading').map((l) => l.text).join(' ');
  return Math.round((countWords(spoken) / wordsPerMinute) * 60);
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface SavedScript { id: string; title: string; text: string; updatedAt: number }

// Saved per signed-in user, so the next person on a shared computer does not see them.
export const scriptsKey = (userId: string | null | undefined) => `m4os.scripts.v1.${userId || 'anonymous'}`;

export function loadScripts(userId: string | null | undefined, storage: Pick<Storage, 'getItem'> | null = safeStorage()): SavedScript[] {
  try {
    const parsed = JSON.parse(storage?.getItem(scriptsKey(userId)) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    // Keep every entry that is an object: a missing field is filled in, never dropped, so a later save cannot erase it.
    return parsed
      .filter((s): s is Partial<SavedScript> => !!s && typeof s === 'object')
      .map((s, i) => ({
        id: typeof s.id === 'string' && s.id ? s.id : `restored-${i}`,
        title: typeof s.title === 'string' && s.title ? s.title : 'Untitled script',
        text: typeof s.text === 'string' ? s.text : '',
        updatedAt: Number(s.updatedAt) || 0,
      }));
  } catch {
    return [];
  }
}

export function saveScripts(userId: string | null | undefined, list: SavedScript[], storage: Pick<Storage, 'setItem'> | null = safeStorage()): boolean {
  try {
    storage?.setItem(scriptsKey(userId), JSON.stringify(list));
    return !!storage;
  } catch {
    return false;
  }
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

export interface PrompterSettings { speed: number; size: number; mirror: boolean }
export const DEFAULT_SETTINGS: PrompterSettings = { speed: 3, size: 26, mirror: false };
export const SPEED_RANGE = { min: 1, max: 10 };
export const SIZE_RANGE = { min: 16, max: 56 };

