import { chunkRows, MAX_BIND_PARAMETERS } from './bulk-insert.util';

describe('chunkRows', () => {
  it('splits so that rows x columns never exceeds the PostgreSQL bind-parameter limit', () => {
    const rows = Array.from({ length: 200_000 }, (_, i) => i);
    for (const columns of [3, 5, 6, 19]) {
      const chunks = chunkRows(rows, columns);
      for (const c of chunks) expect(c.length * columns).toBeLessThanOrEqual(MAX_BIND_PARAMETERS);
      expect(Math.max(...chunks.map((c) => c.length * columns))).toBeLessThan(65_535);
      expect(chunks.flat()).toEqual(rows); // nothing lost, nothing duplicated, order kept
    }
  });

  it('the exact failing shape (model with 70,000 relationships x 5 columns) becomes several valid statements', () => {
    const chunks = chunkRows(new Array(70_000).fill(0), 5);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length * 5 <= MAX_BIND_PARAMETERS)).toBe(true);
  });

  it('returns no chunks for no rows, one chunk for a small set, and rejects a bad column count', () => {
    expect(chunkRows([], 5)).toEqual([]);
    expect(chunkRows([1, 2, 3], 5)).toEqual([[1, 2, 3]]);
    expect(() => chunkRows([1], 0)).toThrow();
  });
});
