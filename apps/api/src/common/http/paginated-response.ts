import type { PaginationMeta } from '@engineeringos/types';

/**
 * The standard list envelope: rows in `data`, page counters in `meta`.
 * Pass `data` to send a reshaped payload with the same page counters.
 */
export function paginatedResponse<T>(result: PaginationMeta & { data: T[] }): { data: T[]; meta: PaginationMeta; error: null };
export function paginatedResponse<D>(result: PaginationMeta, data: D): { data: D; meta: PaginationMeta; error: null };
export function paginatedResponse(result: PaginationMeta & { data?: unknown }, data?: unknown) {
  const { page, perPage, total, totalPages } = result;
  return { data: data === undefined ? result.data : data, meta: { page, perPage, total, totalPages }, error: null };
}
