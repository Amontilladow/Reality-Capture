import { SignalsService } from './signals.service';
import type { DatabaseService } from '../../database/database.service';

// Regression test for a real production bug: qaqc_records.record_type is a
// plain VARCHAR(10) (migration 067), while risk_graph_nodes.node_type is the
// risk_node_type enum (migration 050): joining them without an explicit
// cast throws "operator does not exist: risk_node_type = character varying"
// on EVERY call, which went undetected by the mocked unit tests elsewhere in
// this module (they never execute against a real Postgres engine) and
// silently broke risk recalculation project-wide; not just for QAQC, but
// for every entity type, since detectSignalsForProject() runs every
// detector in one sequence and this one threw unconditionally, aborting
// whatever recalculateForEntity()/recalculateForNode() call was in
// progress. Confirmed live via Render logs before this fix.
describe('SignalsService.detectQaqcSignals', () => {
  it("casts qaqc_records.record_type to risk_node_type in the risk_graph_nodes join, so the enum/varchar comparison doesn't throw", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
    const db = { withTenant } as unknown as DatabaseService;
    const svc = new SignalsService(db);

    await svc.detectQaqcSignals('company-1', 'project-1');

    const sql = (query.mock.calls[0][0] as TemplateStringsArray).join('');
    expect(sql).toContain('n.node_type = q.record_type::risk_node_type');
  });
});

// User test 19 Dec 2026: two "Unresolved Issue" risks stayed on the register
// for two resolved issues. An earlier reopen, related RFIs or siblings at the
// same location kept signals alive after the issue was finished.
describe('SignalsService.detectIssueSignals: finished issues carry no risk', () => {
  function run(status: string) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      if (text.includes('FROM issues i')) {
        return Promise.resolve([{ nodeId: 'node-1', issueId: 'issue-1', status, priority: 'critical', deadline: '2020-01-01T00:00:00Z', createdAt: '2020-01-01T00:00:00Z', locationId: 'loc-1' }]);
      }
      if (text.includes('reopen_count')) return Promise.resolve([{ reopenCount: '2' }]);
      if (text.includes('sibling_count')) return Promise.resolve([{ siblingCount: '3' }]);
      if (text.includes('related_count')) return Promise.resolve([{ relatedCount: '3' }]);
      return Promise.resolve([]);
    });
    const withTenant = jest.fn((_c: string, fn: (sql: unknown) => unknown) => fn(query));
    const svc = new SignalsService({ withTenant } as unknown as DatabaseService);
    return { svc, calls };
  }

  for (const status of ['resolved', 'closed', 'void']) {
    it(`a ${status} issue gets no signal, and every earlier one is cleared`, async () => {
      const { svc, calls } = run(status);
      await svc.detectIssueSignals('c', 'p');
      expect(calls.some(c => c.text.includes('INSERT INTO risk_signals'))).toBe(false);
      const cleared = calls.filter(c => c.text.includes('DELETE FROM risk_signals')).map(c => c.values[1]);
      expect(cleared).toEqual(expect.arrayContaining([
        'ISSUE_OVERDUE', 'ISSUE_HIGH_SEVERITY', 'ISSUE_UNRESOLVED_AGING', 'ISSUE_REOPENED', 'ISSUE_RECURRING_LOCATION', 'ISSUE_MULTIPLE_RELATED_RFIS',
      ]));
    });
  }

  it('an open issue still raises its signals', async () => {
    const { svc, calls } = run('in_progress');
    await svc.detectIssueSignals('c', 'p');
    expect(calls.some(c => c.text.includes('INSERT INTO risk_signals'))).toBe(true);
  });
});
