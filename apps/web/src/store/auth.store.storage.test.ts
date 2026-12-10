import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from './auth.store';

const user = { id: 'u1', email: 'a@b.c' } as never;

describe('auth store with blocked storage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sign-in, user update and sign-out do not throw when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const s = useAuthStore.getState();
    expect(() => s.setSession({ accessToken: 't' } as never, user)).not.toThrow();
    expect(useAuthStore.getState().accessToken).toBe('t');
    expect(() => useAuthStore.getState().setUser(user)).not.toThrow();
    expect(() => useAuthStore.getState().clear()).not.toThrow();
    expect(useAuthStore.getState().user).toBeNull();
  });
});
