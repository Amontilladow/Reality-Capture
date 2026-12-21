import { IssuesService } from './issues.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { StorageService } from '../storage/storage.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { webhooksStub } from '../../test-utils/webhooks-stub';
import { projectAccessFromMembers } from '../../test-utils/project-access-stub';

// User test 19 Dec 2026: a deleted issue stayed in Saved items.
describe('Deleting an issue', () => {
  function build(issue: Record<string, unknown>) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      if (text.includes('FROM issues i')) return Promise.resolve([issue]);
      if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ x: 1 }]);
      if (text.includes('DELETE FROM issues')) return Promise.resolve(Object.assign([], { count: 1 }));
      return Promise.resolve([{ id: 'a1' }]);
    });
    const withTenant = jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(query));
    const svc = new IssuesService(
      { query, withTenant } as unknown as DatabaseService,
      {} as unknown as AiClientService,
      { create: jest.fn(), resolveForResource: jest.fn() } as unknown as NotificationsService,
      {} as unknown as StorageService,
      RiskEntitySync.disabled,
      webhooksStub(),
      new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
      projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
    );
    return { svc, calls };
  }
  const base = { id: 'issue-1', createdBy: 'creator', assignedTo: 'assignee', issueNumber: 'YBV-STR-0001', title: 'Sleeve' };

  it('also drops it from everyone\'s Saved items', async () => {
    const { svc, calls } = build({ ...base, status: 'in_progress' });
    await svc.delete('c', 'p', 'issue-1', 'creator', 'super_admin');
    expect(calls.some(c => c.text.includes('DELETE FROM saved_items') && c.values.includes('issue-1'))).toBe(true);
  });
});
