import { insertedColumns } from '../../test-utils/sql-columns';
import { IssueWarningService } from './issue-warning.service';
import type { DatabaseService } from '../../database/database.service';

describe('IssueWarningService.checkOverdueIssues', () => {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000 - 3600_000).toISOString();

  function makeQuery(responder: (text: string, values: unknown[]) => unknown[] | undefined) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      return Promise.resolve(responder(text, values) ?? []);
    });
    // The per-issue recent-warning check and auto_warning insert now go through withTenant
    // (company_id is known at that point): forward its callback to the same text-keyed
    // query mock. The outer overdue scan now uses withSystemBypass (migration 052;
    // it's a cross-company scan, so plain query would be RLS-blocked by app_user).
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
    const withSystemBypass = jest.fn((fn: (sql: unknown) => unknown) => fn(query));
    return { query: query as unknown as DatabaseService['query'], withTenant, withSystemBypass, calls };
  }

  it('inserts an auto_warning activity for an overdue issue with no recent warning', async () => {
    const { query, withTenant, withSystemBypass, calls } = makeQuery((text) => {
      if (text.includes('FROM issues')) {
        return [{ id: 'issue-1', companyId: 'company-1', createdBy: 'user-1', deadline: yesterday }];
      }
      if (text.includes('activity_type = \'auto_warning\'')) {
        return []; // no recent warning: not deduped
      }
      return undefined;
    });
    const svc = new IssueWarningService({ query, withTenant, withSystemBypass } as unknown as DatabaseService);

    const result = await svc.checkOverdueIssues();

    expect(result).toEqual({ checked: 1, warned: 1, skipped: 0 });
    const insertCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
    expect(insertCall).toBeDefined();
    expect(insertedColumns(insertCall!).issue_id).toBe('issue-1');
    expect(insertedColumns(insertCall!).company_id).toBe('company-1');
    expect(insertedColumns(insertCall!).performed_by).toBe('user-1'); // performed_by = issue creator (no system-user concept in this schema)
  });

  it('dedupes: skips an issue that already has an auto_warning activity within the last 24h', async () => {
    const { query, withTenant, withSystemBypass, calls } = makeQuery((text) => {
      if (text.includes('FROM issues')) {
        return [{ id: 'issue-1', companyId: 'company-1', createdBy: 'user-1', deadline: yesterday }];
      }
      if (text.includes('activity_type = \'auto_warning\'')) {
        return [{ id: 'existing-warning' }]; // already warned recently
      }
      return undefined;
    });
    const svc = new IssueWarningService({ query, withTenant, withSystemBypass } as unknown as DatabaseService);

    const result = await svc.checkOverdueIssues();

    expect(result).toEqual({ checked: 1, warned: 0, skipped: 1 });
    expect(calls.some(c => c.text.includes('INSERT INTO issue_activities'))).toBe(false);
  });

  it('is a no-op when there are no overdue issues', async () => {
    const { query, withTenant, withSystemBypass } = makeQuery(() => []);
    const svc = new IssueWarningService({ query, withTenant, withSystemBypass } as unknown as DatabaseService);

    const result = await svc.checkOverdueIssues();
    expect(result).toEqual({ checked: 0, warned: 0, skipped: 0 });
  });

  // User test 19 Dec 2026: an issue due "today" got "past its deadline" three
  // minutes after it was raised, because a picked date was stored as midnight
  // UTC. A date-only deadline now counts as due at the end of that day.
  it('treats a midnight-UTC (date-only) deadline as due at the end of that day', async () => {
    const { query, withTenant, withSystemBypass, calls } = makeQuery(() => []);
    const svc = new IssueWarningService({ query, withTenant, withSystemBypass } as unknown as DatabaseService);
    await svc.checkOverdueIssues();
    const scan = calls.find(c => c.text.includes('FROM issues i'))!;
    expect(scan).toBeDefined();
    // The rule is the shared issueOverdue() fragment, built just before the scan.
    const rule = calls.find(c => c.text.includes('date_trunc'))!;
    expect(rule.text).toContain("i.deadline + INTERVAL '1 day' - INTERVAL '1 second'");
    expect(rule.text).toContain("i.status NOT IN ('resolved','closed','void')");
  });
});

