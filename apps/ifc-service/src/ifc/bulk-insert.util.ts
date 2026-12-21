// PostgreSQL accepts at most 65,535 bind parameters in ONE statement; a multi-row INSERT uses
// rows x columns of them. A real model easily exceeds that in a single statement (e.g. >13,000
// relationships x 5 columns), which fails the whole import with MAX_PARAMETERS_EXCEEDED.
// Every bulk insert therefore goes through chunkRows(), which keeps each statement well below the limit.
export const MAX_BIND_PARAMETERS = 60_000; // headroom under the 65,535 protocol limit

export function chunkRows<T>(rows: readonly T[], columnCount: number, maxParameters = MAX_BIND_PARAMETERS): T[][] {
  if (!Number.isInteger(columnCount) || columnCount < 1) throw new Error('columnCount must be a positive integer');
  const perChunk = Math.max(1, Math.floor(maxParameters / columnCount));
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += perChunk) chunks.push(rows.slice(i, i + perChunk));
  return chunks;
}
