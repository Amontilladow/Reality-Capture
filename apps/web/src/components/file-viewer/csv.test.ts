import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, embedded newlines and CRLF', () => {
    const { rows } = parseCsv('a,b,c\r\n"x, y","he said ""hi""","line1\nline2"\r\n');
    expect(rows).toEqual([['a', 'b', 'c'], ['x, y', 'he said "hi"', 'line1\nline2']]);
  });

  it('detects semicolon-separated files', () => {
    expect(parseCsv('a;b\n1;2').rows).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('strips a BOM', () => {
    expect(parseCsv('﻿name\nAli').rows).toEqual([['name'], ['Ali']]);
  });

  it('stops at the row cap and says so', () => {
    const big = Array.from({ length: 10 }, (_, i) => `r${i}`).join('\n');
    const { rows, truncated } = parseCsv(big, 3);
    expect(rows).toHaveLength(3);
    expect(truncated).toBe(true);
  });
});
