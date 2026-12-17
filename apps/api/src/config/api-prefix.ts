/** Global route prefix, set in main.ts; path-matching guards build their patterns from it. */
export const API_PREFIX = 'api/v1';

/**
 * A request-path pattern anchored at the global prefix. `rest` is regex
 * source for what follows it, e.g. String.raw`\/projects\/[^/]+\/rfis(\/|$)`.
 */
export function apiPath(rest: string): RegExp {
  const prefix = API_PREFIX.split('/').map((part) => `\\/${part}`).join('');
  return new RegExp(`^${prefix}${rest}`);
}
