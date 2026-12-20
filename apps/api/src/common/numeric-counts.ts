// Postgres returns COUNT(*) as bigint, which postgres.js hands over as a
// string. A summary row sent as strings let the web add "2" + "0" and show
// "Completion 1000%" (user test 19 Dec 2026), so summaries go out as numbers.
export function numericCounts<T extends Record<string, unknown>>(row: T | undefined): { [K in keyof T]: number } {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(row ?? {})) out[k] = Number(v ?? 0) || 0;
  return out as { [K in keyof T]: number };
}
