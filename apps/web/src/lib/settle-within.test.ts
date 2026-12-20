import { afterEach, describe, expect, it, vi } from 'vitest';
import { settleWithin } from './settle-within';

// Sign out on a phone used to wait on two server calls with no limit, so a
// hung call left the button stuck (20 Dec 2026). Each step is now capped.
describe('settleWithin', () => {
  afterEach(() => vi.useRealTimers());

  it('resolves when a step never answers, once the time is up', async () => {
    vi.useFakeTimers();
    let settled = false;
    const p = settleWithin(new Promise(() => {}), 4000).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(3999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(settled).toBe(true);
  });

  it('resolves, without throwing, as soon as a step fails', async () => {
    await expect(settleWithin(Promise.reject(new Error('offline')), 4000)).resolves.toBeUndefined();
  });

  it('resolves as soon as a step succeeds', async () => {
    await expect(settleWithin(Promise.resolve('ok'), 4000)).resolves.toBeUndefined();
  });
});
