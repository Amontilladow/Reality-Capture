import { computeRiskIndexTrend, computeProjectRiskIndex } from './risk-calculations';

// The trend is the same severity-weighted index as the live gauge, so the
// chart ends on the number the Risk page shows (24 Dec 2026: the page read
// 0 with both risks resolved while the old plain-average trend ended on 4).
describe('computeRiskIndexTrend', () => {
  const now = new Date('2026-12-24T03:00:00Z');
  const since = new Date('2026-11-24T03:00:00Z');
  const risk = (id: string, over: Partial<{ status: string; resolvedAt: string | null; firstDetectedAt: string }> = {}) => ({
    id, status: 'OPEN', score: 20, level: 'LOW', firstDetectedAt: '2026-12-01T00:00:00Z', resolvedAt: null, closedAt: null, ...over,
  }) as never;

  it('ends on today with the live index over the risks open now', () => {
    const risks = [
      risk('a', { status: 'RESOLVED', resolvedAt: '2026-12-20T10:00:00Z' }),
      risk('b', { status: 'RESOLVED', resolvedAt: '2026-12-21T10:00:00Z' }),
    ];
    const snaps = [
      { riskId: 'a', score: 4, level: 'LOW' as const, snapshotAt: '2026-12-19T08:00:00Z' },
      { riskId: 'b', score: 4, level: 'LOW' as const, snapshotAt: '2026-12-19T09:00:00Z' },
    ];
    const out = computeRiskIndexTrend(snaps, risks, since, now);
    expect(out).toEqual([
      { date: '2026-12-19', averageScore: 4 },
      { date: '2026-12-24', averageScore: 0 },
    ]);
  });

  it('weighs each day like the live index and carries a risk scored before the window', () => {
    const risks = [risk('low'), risk('crit')];
    const snaps = [
      { riskId: 'low', score: 10, level: 'LOW' as const, snapshotAt: '2026-11-01T00:00:00Z' },
      { riskId: 'crit', score: 90, level: 'CRITICAL' as const, snapshotAt: '2026-12-10T12:00:00Z' },
    ];
    const out = computeRiskIndexTrend(snaps, risks, since, now);
    const expected = computeProjectRiskIndex([{ score: 10, level: 'LOW' }, { score: 90, level: 'CRITICAL' }]);
    expect(out[0]).toEqual({ date: '2026-12-10', averageScore: expected });
  });

  it('leaves out a risk that was not yet detected or already closed that day', () => {
    const risks = [risk('later', { firstDetectedAt: '2026-12-15T00:00:00Z' }), risk('now')];
    const snaps = [
      { riskId: 'now', score: 30, level: 'MODERATE' as const, snapshotAt: '2026-12-10T00:00:00Z' },
      { riskId: 'later', score: 80, level: 'HIGH' as const, snapshotAt: '2026-12-15T06:00:00Z' },
    ];
    const out = computeRiskIndexTrend(snaps, risks, since, now);
    expect(out[0]).toEqual({ date: '2026-12-10', averageScore: 30 });
  });

  it('gives only today when there is no snapshot in the window', () => {
    expect(computeRiskIndexTrend([], [], since, now)).toEqual([{ date: '2026-12-24', averageScore: 0 }]);
  });
});
