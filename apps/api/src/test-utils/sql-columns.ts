// Reads a recorded tagged-template SQL call (text joined with '?' at each
// bound parameter, plus the bound values) back into column -> value, so specs
// assert on column names instead of parameter positions that shift whenever
// a query gains a column.

export interface RecordedSql { text: string; values: unknown[] }

/** Splits on commas that are not inside parentheses. */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function countParams(s: string): number {
  return (s.match(/\?/g) ?? []).length;
}

/**
 * INSERT INTO t (a, b, c) VALUES (?, 'lit', ?): { a: values[0], b: 'lit', c: values[1] }.
 * A literal stays as its SQL text (quotes stripped).
 */
export function insertedColumns(call: RecordedSql): Record<string, unknown> {
  const m = /INSERT INTO\s+\w+\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\)/i.exec(call.text);
  if (!m) throw new Error(`Not an INSERT ... VALUES call: ${call.text.slice(0, 80)}`);
  const cols = m[1].split(',').map((c) => c.trim());
  const before = call.text.slice(0, m.index + m[0].indexOf('VALUES'));
  let p = countParams(before);
  const valuesBody = m[2].replace(/\)\s*(ON CONFLICT|RETURNING)[\s\S]*$/i, '');
  const exprs = splitTopLevel(valuesBody);
  const out: Record<string, unknown> = {};
  cols.forEach((col, i) => {
    const expr = (exprs[i] ?? '').trim();
    const n = countParams(expr);
    out[col] = n > 0 ? call.values[p] : expr.replace(/^'(.*)'$/, '$1');
    p += n;
  });
  return out;
}

/**
 * UPDATE t SET a = ?, b = CASE WHEN ? THEN ? ELSE b END, c = NOW():
 * { a: values[0], b: values[2] } (a CASE assignment reports its THEN value).
 * Assignments with no bound parameter are omitted.
 */
export function updatedColumns(call: RecordedSql): Record<string, unknown> {
  const m = /UPDATE\s+\w+\s+SET\s+([\s\S]*?)\s+WHERE\s/i.exec(call.text);
  if (!m) throw new Error(`Not an UPDATE ... SET ... WHERE call: ${call.text.slice(0, 80)}`);
  let p = countParams(call.text.slice(0, m.index + m[0].indexOf(m[1])));
  const out: Record<string, unknown> = {};
  for (const assignment of splitTopLevel(m[1])) {
    const eq = assignment.indexOf('=');
    const col = assignment.slice(0, eq).trim();
    const expr = assignment.slice(eq + 1).trim();
    const n = countParams(expr);
    if (n > 0) out[col] = /^CASE\b/i.test(expr) && n >= 2 ? call.values[p + 1] : call.values[p];
    p += n;
  }
  return out;
}
