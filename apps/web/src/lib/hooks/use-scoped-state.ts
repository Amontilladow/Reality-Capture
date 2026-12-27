import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

// useState that goes back to `initial` whenever `scope` changes (for example
// the open model's id), so state that belongs to one model never shows
// against the next. The reset happens during render rather than in an
// effect, so the stale value is never rendered or acted on first.
export function useScopedState<T>(scope: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState({ scope, value: initial });
  const setValue = useCallback((next: SetStateAction<T>) => {
    setState((s) => ({ scope: s.scope, value: typeof next === 'function' ? (next as (prev: T) => T)(s.value) : (next as T) }));
  }, []);
  if (state.scope !== scope) {
    setState({ scope, value: initial });
    return [initial, setValue];
  }
  return [state.value, setValue];
}
