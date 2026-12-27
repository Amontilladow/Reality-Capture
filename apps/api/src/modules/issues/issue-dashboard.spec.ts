import { IssueDashboardService } from './issue-dashboard.service';
import type { DatabaseService } from '../../database/database.service';

// The manager dashboard used to count people and statuses in the browser from
// one page of the issue list, which held only the latest 100 issues. It is now
// counted over every issue in the project by one API call.
describe('IssueDashboardService.getDashboard', () => {
  function build(responses: unknown[][]) {
    const calls: string[] = [];
    const query = jest.fn((strings: TemplateStringsArray) => {
      calls.push(strings.join('?'));
      return Promise.resolve(responses.shift() ?? []);
    });
    const withTenant = jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(query));
    const db = { query, withTenant } as unknown as DatabaseService;
    const svc = new IssueDashboardService(db);
    return { svc, calls };
  }

  it('returns status and priority counts and each person as numbers, busiest first', async () => {
    const { svc, calls } = build([
      [
        { status: 'open', priority: 'high', discipline: 'mep', count: '120' },
        { status: 'closed', priority: 'high', discipline: null, count: '30' },
      ],
      [], // the issueOverdue() fragment, built just before the people query
      [
        { userId: 'a', name: 'Quiet Person', raised: '1', open: '0', inProgress: '0', resolved: '0', closed: '2', overdue: '0', avgCloseDays: '3.5' },
        { userId: 'b', name: null, raised: '90', open: '60', inProgress: '5', resolved: '1', closed: '0', overdue: '12', avgCloseDays: null },
      ],
    ]);

    const result = await svc.getDashboard('c', 'p');

    expect(result.byStatus).toEqual({ open: 120, closed: 30 });
    expect(result.byPriority).toEqual({ high: 150 });
    expect(result.people.map((p) => p.userId)).toEqual(['b', 'a']);
    expect(result.people[0]).toEqual({
      userId: 'b', name: 'Unknown', raised: 90, open: 60, inProgress: 5, resolved: 1, closed: 0, overdue: 12, avgCloseDays: null,
    });
    expect(result.people[1].avgCloseDays).toBe(3.5);
    // No row limit: every issue in the project is counted.
    expect(calls.join('\n')).not.toMatch(/LIMIT/);
  });

  it('counts overdue only for open issues, with whole-day deadlines due at the end of the day', async () => {
    const { svc, calls } = build([[], [], []]);
    await svc.getDashboard('c', 'p');
    // calls[1] is the shared issueOverdue() fragment, spliced into the people query (calls[2]).
    const [, overdueRule, people] = calls;
    expect(people).toContain('COUNT(i.id) FILTER (WHERE ?) AS overdue');
    expect(overdueRule).toContain("i.status NOT IN ('resolved','closed','void')");
    expect(overdueRule).toContain("THEN i.deadline + INTERVAL '1 day' - INTERVAL '1 second' ELSE i.deadline END) < NOW()");
  });
});
