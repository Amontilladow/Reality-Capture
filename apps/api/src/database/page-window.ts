/**
 * The input side of a paginated list: which page, how many rows, and the SQL OFFSET.
 * DatabaseService.paginate() shapes the output; this is the one place for the window that feeds
 * `LIMIT ${perPage} OFFSET ${offset}`.
 *
 * page defaults to 1; perPage defaults to `defaultPerPage` (20) and is capped at `maxPerPage` (100).
 * Lists with other defaults or caps pass them, e.g. `pageWindow(query, { defaultPerPage: 50, maxPerPage: 200 })`.
 */
export interface PageWindowOptions {
  defaultPerPage?: number;
  maxPerPage?: number;
}

export function pageWindow(
  query: { page?: number; perPage?: number },
  { defaultPerPage = 20, maxPerPage = 100 }: PageWindowOptions = {},
): { page: number; perPage: number; offset: number } {
  const page = query.page ?? 1;
  const perPage = Math.min(query.perPage ?? defaultPerPage, maxPerPage);
  return { page, perPage, offset: (page - 1) * perPage };
}
