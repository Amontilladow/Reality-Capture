/** How long sign-out waits on each server step before signing out locally anyway. */
export const SIGN_OUT_STEP_TIMEOUT_MS = 4000;

/**
 * Waits for a best-effort promise, but never longer than `ms`, and never
 * throws: resolves when the promise settles either way or when time runs out.
 * The promise itself carries on in the background.
 */
export function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    promise.then(done, done);
  });
}
