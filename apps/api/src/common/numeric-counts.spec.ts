import { numericCounts } from './numeric-counts';

// User test 19 Dec 2026: the Issues dashboard showed "Completion 1000%" with
// 2 of 2 resolved, because the counts reached the web as strings ("2" + "0").
describe('numericCounts', () => {
  it('turns bigint count strings into numbers', () => {
    const c = numericCounts({ total: '2', resolved: '2', closed: '0' });
    expect(c).toEqual({ total: 2, resolved: 2, closed: 0 });
    expect(Math.round(((c.resolved + c.closed) / c.total) * 100)).toBe(100);
  });
  it('reads a missing or empty value as 0', () => {
    expect(numericCounts({ open: null, overdue: undefined })).toEqual({ open: 0, overdue: 0 });
    expect(numericCounts(undefined)).toEqual({});
  });
});
