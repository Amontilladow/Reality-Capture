/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for DatabaseService/StorageService/ExecutionContext */
/** Tiny tagged-template SQL double: records every statement and answers by first matching rule. */
export interface FakeRule { match: RegExp; result: unknown | ((values: unknown[]) => unknown) }
export function makeFakeDb(rules: FakeRule[] = []) {
  const calls: { text: string; values: unknown[]; scope: string }[] = [];
  const run = (scope: string) => async (fn: (sql: any) => Promise<unknown>) => {
    const sql: any = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?').replace(/\s+/g, ' ').trim();
      calls.push({ text, values, scope });
      const rule = rules.find((r) => r.match.test(text));
      const out = rule ? (typeof rule.result === 'function' ? (rule.result as any)(values) : rule.result) : [];
      return Promise.resolve(out);
    };
    sql.json = (v: unknown) => v;
    return fn(sql);
  };
  const db = {
    withTenant: (_c: string, fn: any) => run('tenant')(fn),
    withPlatformOwner: (fn: any) => run('owner')(fn),
    withSystemBypass: (fn: any) => run('system')(fn),
    paginate: (rows: any[], page: number, perPage: number) => ({ data: rows, total: rows.length, page, perPage, totalPages: 1 }),
  };
  return { db: db as any, calls, rules };
}
