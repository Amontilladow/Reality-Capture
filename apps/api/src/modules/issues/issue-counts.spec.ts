import { IssueDashboardService } from './issue-dashboard.service';
import type { DatabaseService } from '../../database/database.service';

// User test 19 Dec 2026: with both issues resolved, the Projects list said
// "2 open, 1 critical", the overview "1 critical issue open", the Issues
// header "2 overdue" and Reports "Awaiting close-out 2". One rule now: an
// issue is open until it is resolved, closed or void.
describe('Issue counts treat resolved issues as finished', () => {
  function build() {
    const calls: string[] = [];
    const query = jest.fn((strings: TemplateStringsArray) => {
      calls.push(strings.join('?'));
      return Promise.resolve([{}]);
    });
    const withTenant = jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(query));
    const svc = new IssueDashboardService({ query, withTenant } as unknown as DatabaseService);
    return { svc, calls };
  }

  it('the summary counts critical and overdue issues only while they are open, with whole-day deadlines', async () => {
    const { svc, calls } = build();
    await svc.getSummary('c', 'p');
    // calls[0] is the shared issueOverdue() fragment, built before the summary query (calls[1]).
    const [overdueRule, text] = calls;
    expect(text).toContain("priority = 'critical' AND status NOT IN ('resolved','closed','void')");
    expect(text).toContain('COUNT(*) FILTER (WHERE ?) AS overdue');
    expect(overdueRule).toContain("ELSE i.deadline END) < NOW() AND i.status NOT IN ('resolved','closed','void'))");
    expect(text).toContain("'under_review','pending_verification','waiting_for_information','reopened'");
  });

  it('the Reports "still open" list leaves resolved issues out', async () => {
    const { svc, calls } = build();
    await svc.getOpenList('c', 'p');
    expect(calls[0]).toContain("i.status NOT IN ('resolved', 'closed', 'void')");
  });
});
