import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useScopedState } from './use-scoped-state';

describe('useScopedState', () => {
  it('keeps its value while the scope stays the same', () => {
    const { result, rerender } = renderHook(({ scope }) => useScopedState<string[]>(scope, []), { initialProps: { scope: 'm1' } });
    act(() => result.current[1](['a']));
    act(() => result.current[1]((prev) => [...prev, 'b']));
    rerender({ scope: 'm1' });
    expect(result.current[0]).toEqual(['a', 'b']);
  });

  it('goes back to the initial value on the first render of a new scope', () => {
    const seen: (string | null)[] = [];
    const { result, rerender } = renderHook(({ scope }) => {
      const s = useScopedState<string | null>(scope, null);
      seen.push(s[0]);
      return s;
    }, { initialProps: { scope: 'm1' } });
    act(() => result.current[1]('guid-1'));
    seen.length = 0;
    rerender({ scope: 'm2' });
    expect(result.current[0]).toBeNull();
    expect(seen).not.toContain('guid-1');
  });
});
