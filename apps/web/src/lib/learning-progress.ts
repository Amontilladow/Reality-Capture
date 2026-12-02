import { useCallback, useEffect, useState } from 'react';

// Completion and recently-viewed state are personal conveniences kept in the
// browser, per signed-in user. Browser storage can be unavailable or empty,
// so every access is guarded: the Learning Center works without it.
const MAX_RECENT = 6;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable: progress is simply not kept */ }
}

export function useLearningProgress(userId: string | undefined) {
  const k = (name: string) => `rc.learning.${userId ?? 'anon'}.${name}`;
  const [completed, setCompleted] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    setCompleted(read<string[]>(k('completed'), []));
    setRecent(read<string[]>(k('recent'), []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const toggleCompleted = useCallback((slug: string) => {
    setCompleted((prev) => {
      const next = prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug];
      write(k('completed'), next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const markViewed = useCallback((slug: string) => {
    setRecent((prev) => {
      if (prev[0] === slug) return prev;
      const next = [slug, ...prev.filter((s) => s !== slug)].slice(0, MAX_RECENT);
      write(k('recent'), next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  return { completed, recent, toggleCompleted, markViewed };
}
