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
    const cue = /^\[(.+)\]$/.exec(t);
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
  return Math.round((countWords(raw) / wordsPerMinute) * 60);
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface SavedScript { id: string; title: string; text: string; updatedAt: number }

const KEY = 'm4os.scripts.v1';

export function loadScripts(storage: Pick<Storage, 'getItem'> | null = safeStorage()): SavedScript[] {
  try {
    const parsed = JSON.parse(storage?.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is SavedScript => !!s && typeof s.id === 'string' && typeof s.title === 'string' && typeof s.text === 'string')
      .map((s) => ({ id: s.id, title: s.title, text: s.text.slice(0, MAX_SCRIPT_CHARS), updatedAt: Number(s.updatedAt) || 0 }));
  } catch {
    return [];
  }
}

export function saveScripts(list: SavedScript[], storage: Pick<Storage, 'setItem'> | null = safeStorage()): boolean {
  try {
    storage?.setItem(KEY, JSON.stringify(list));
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

