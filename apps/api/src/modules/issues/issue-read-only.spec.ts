import { IssuesService } from './issues.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { AiClientService } from '../ai-client/ai-client.service';
import type { StorageService } from '../storage/storage.service';

// User test 19 Dec 2026: a resolved issue's banner said "This record is
// read-only" while Save, Delete, attach, comment and file upload all worked.
describe('A resolved or closed issue is read-only', () => {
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
    );
    jest.spyOn(svc as never, 'triggerRiskRemoval' as never).mockResolvedValue(undefined as never);
    return { svc, calls };
  }
  const base = { id: 'issue-1', createdBy: 'creator', assignedTo: 'assignee', issueNumber: 'YBV-STR-0001', title: 'Sleeve' };

  for (const status of ['resolved', 'closed']) {
    it(`a ${status} issue refuses edits and deletion`, async () => {
      const { svc, calls } = build({ ...base, status });
      await expect(svc.update('c', 'p', 'issue-1', 'creator', { title: 'New title' })).rejects.toMatchObject({ response: { code: 'ISSUE_READ_ONLY' } });
      await expect(svc.delete('c', 'p', 'issue-1', 'creator', 'super_admin')).rejects.toMatchObject({ response: { code: 'ISSUE_READ_ONLY' } });
      expect(calls.some(c => c.text.includes('UPDATE issues') || c.text.includes('DELETE FROM issues'))).toBe(false);
    });

    it(`a ${status} issue takes no comments or files`, async () => {
      const { svc } = build({ ...base, status });
      await expect(svc.assertOpenForHandEntries('c', 'p', 'issue-1', 'comment')).rejects.toMatchObject({ response: { code: 'ISSUE_READ_ONLY' } });
    });
  }

  it('a resolved issue still takes evidence, which closing it requires', async () => {
    const { svc } = build({ ...base, status: 'resolved' });
    await expect(svc.assertOpenForHandEntries('c', 'p', 'issue-1', 'evidence')).resolves.toBeUndefined();
  });

  it('a closed issue takes no evidence either', async () => {
    const { svc } = build({ ...base, status: 'closed' });
    await expect(svc.assertOpenForHandEntries('c', 'p', 'issue-1', 'evidence')).rejects.toMatchObject({ response: { code: 'ISSUE_READ_ONLY' } });
  });

  it('an open issue takes comments, and deleting it also drops it from everyone\'s Saved items', async () => {
    const { svc, calls } = build({ ...base, status: 'in_progress' });
    await expect(svc.assertOpenForHandEntries('c', 'p', 'issue-1', 'comment')).resolves.toBeUndefined();
    await svc.delete('c', 'p', 'issue-1', 'creator', 'super_admin');
    expect(calls.some(c => c.text.includes('DELETE FROM saved_items') && c.values.includes('issue-1'))).toBe(true);
  });
});
