/** The standard single-item envelope: payload in `data`, `error` null. */
export function ok<T>(data: T): { data: T; error: null } {
  return { data, error: null };
}
