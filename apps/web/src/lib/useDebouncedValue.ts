import { useEffect, useState } from 'react';

// Returns `value` after it has stopped changing for `delayMs`. Used for search boxes, so the list
// is requested once typing pauses instead of on every keystroke.
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}
