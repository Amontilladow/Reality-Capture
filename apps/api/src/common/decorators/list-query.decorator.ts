import { BadRequestException, createParamDecorator, type ExecutionContext } from '@nestjs/common';

// Query strings arrive as text, so a list endpoint typed `PaginationQuery & {
// overdue?: boolean }` used to hand services "2" and "true" while promising
// numbers and booleans, and each service coerced them its own way. @ListQuery()
// does it once at the boundary: page and perPage become whole numbers (a
// non-number is a 400, not a database error), the flags named in the call
// become real booleans, and every other parameter passes through as sent, so
// no existing client loses a filter. It runs as a custom decorator, which the
// global ValidationPipe leaves alone (validateCustomDecorators is off), so an
// unknown parameter is never rejected.

const NUMBER_KEYS = ['page', 'perPage'] as const;

function toPositiveInt(key: string, value: unknown): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isInteger(n) || n < 1) {
    throw new BadRequestException({ code: 'INVALID_QUERY', message: `${key} must be a whole number of 1 or more.` });
  }
  return n;
}

function toBoolean(key: string, value: unknown): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  throw new BadRequestException({ code: 'INVALID_QUERY', message: `${key} must be true or false.` });
}

/** The parsing @ListQuery() applies; exported for tests and for callers outside a controller. */
export function parseListQuery(raw: Record<string, unknown> | undefined, booleanKeys: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(raw ?? {}) };
  for (const key of NUMBER_KEYS) {
    const n = toPositiveInt(key, out[key]);
    if (n === undefined) delete out[key]; else out[key] = n;
  }
  for (const key of booleanKeys) {
    const b = toBoolean(key, out[key]);
    if (b === undefined) delete out[key]; else out[key] = b;
  }
  return out;
}

/**
 * Reads a list endpoint's query string: page/perPage as numbers, the named
 * flags as booleans, everything else unchanged. Usage:
 * `@ListQuery('overdue', 'myIssues') query: PaginationQuery & { overdue?: boolean; ... }`.
 */
export const ListQuery = (...booleanKeys: string[]) =>
  createParamDecorator((keys: string[], ctx: ExecutionContext) =>
    parseListQuery(ctx.switchToHttp().getRequest().query, keys),
  )(booleanKeys);
