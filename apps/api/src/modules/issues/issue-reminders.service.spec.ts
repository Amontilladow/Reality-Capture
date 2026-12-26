import { NotFoundException, BadRequestException } from '@nestjs/common';
import { IssueRemindersService } from './issue-reminders.service';
import type { IssuesService } from './issues.service';
import type { DatabaseService } from '../../database/database.service';

// Moved from issues.service.spec.ts with the reminder methods (IssuesService -> IssueRemindersService); the
// assertions are unchanged.
describe('IssueRemindersService', () => {
  describe('reminders', () => {
    it('broadcastReminder logs one issue_reminders row and one reminder activity per open issue', async () => {
      const sqlCalls: Array<{ text: string; values: unknown[] }> = [];
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        sqlCalls.push({ text, values });
        if (text.includes('SELECT id, assigned_to FROM issues')) {
          return Promise.resolve([{ id: 'issue-1', assignedTo: 'user-a' }, { id: 'issue-2', assignedTo: null }]);
        }
        return Promise.resolve([]);
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssueRemindersService({ withTenant } as unknown as DatabaseService, {} as IssuesService);

      const result = await svc.broadcastReminder('company-1', 'project-1', 'user-1', { message: 'Please update your issues' });

      expect(result).toEqual({ remindersSent: 2 });
      expect(sqlCalls.filter(c => c.text.includes('INSERT INTO issue_reminders'))).toHaveLength(2);
      expect(sqlCalls.filter(c => c.text.includes("'reminder'"))).toHaveLength(2);
    });

    it('userReminder scopes to that user\'s open issues only', async () => {
      const sqlCalls: Array<{ text: string; values: unknown[] }> = [];
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        sqlCalls.push({ text, values });
        if (text.includes('assigned_to = ')) {
          return Promise.resolve([{ id: 'issue-3' }]);
        }
        return Promise.resolve([]);
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssueRemindersService({ withTenant } as unknown as DatabaseService, {} as IssuesService);

      const result = await svc.userReminder('company-1', 'project-1', 'user-1', { userId: 'user-b', message: 'Reminder' });

      expect(result).toEqual({ remindersSent: 1 });
      const reminderInsert = sqlCalls.find(c => c.text.includes('INSERT INTO issue_reminders'));
      expect(reminderInsert!.values).toContain('user-b');
    });
  });

  describe('scheduleReminder', () => {
    function makeService(issueRow: Record<string, unknown>) {
      const db = { withTenant: jest.fn() };
      // scheduleReminder() reads the issue through IssuesService.findOne(); stubbed here as before.
      const issues = { findOne: jest.fn().mockResolvedValue(issueRow) };
      const svc = new IssueRemindersService(db as unknown as DatabaseService, issues as unknown as IssuesService);
      return { svc, db };
    }

    it('rejects scheduling a reminder on an unassigned issue', async () => {
      const { svc } = makeService({ id: 'issue-1', assignedTo: null });
      const future = new Date(Date.now() + 60_000).toISOString();
      await expect(svc.scheduleReminder('company-1', 'project-1', 'issue-1', 'user-1', { scheduledFor: future, message: 'ping' }))
        .rejects.toThrow(BadRequestException);
    });

    it('rejects a scheduledFor time that is not in the future', async () => {
      const { svc } = makeService({ id: 'issue-1', assignedTo: 'user-assignee' });
      const past = new Date(Date.now() - 60_000).toISOString();
      await expect(svc.scheduleReminder('company-1', 'project-1', 'issue-1', 'user-1', { scheduledFor: past, message: 'ping' }))
        .rejects.toThrow(BadRequestException);
    });

    it('inserts a scheduled (not-yet-sent) reminder targeting the current assignee', async () => {
      const { svc, db } = makeService({ id: 'issue-1', assignedTo: 'user-assignee' });
      const insertedRow = { id: 'reminder-1', sentTo: 'user-assignee', scheduledFor: '2099-01-01T00:00:00.000Z', sentAt: null };
      (db.withTenant as jest.Mock).mockImplementation((_companyId: string, fn: (sql: unknown) => unknown) => {
        const sql = jest.fn().mockResolvedValue([insertedRow]);
        return fn(sql);
      });

      const future = new Date(Date.now() + 60_000).toISOString();
      const result = await svc.scheduleReminder('company-1', 'project-1', 'issue-1', 'user-1', { scheduledFor: future, message: 'Please resolve soon' });

      expect(result).toEqual(insertedRow);
    });
  });

  describe('listPendingReminders / cancelScheduledReminder', () => {
    it('lists only pending (not yet fired) scheduled reminders', async () => {
      const rows = [{ id: 'reminder-1', message: 'ping', scheduledFor: '2099-01-01T00:00:00.000Z', sentToName: 'Sam Assignee' }];
      const sql = jest.fn().mockResolvedValue(rows);
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssueRemindersService({ withTenant } as unknown as DatabaseService, {} as IssuesService);

      const result = await svc.listPendingReminders('company-1', 'project-1', 'issue-1');
      expect(result).toEqual(rows);
    });

    it('throws NotFoundException when cancelling a reminder that does not exist or was already sent', async () => {
      const sql = jest.fn().mockResolvedValue({ count: 0 });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssueRemindersService({ withTenant } as unknown as DatabaseService, {} as IssuesService);

      await expect(svc.cancelScheduledReminder('company-1', 'project-1', 'issue-1', 'reminder-1')).rejects.toThrow(NotFoundException);
    });

    it('succeeds when a pending reminder is cancelled', async () => {
      const sql = jest.fn().mockResolvedValue({ count: 1 });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssueRemindersService({ withTenant } as unknown as DatabaseService, {} as IssuesService);

      await expect(svc.cancelScheduledReminder('company-1', 'project-1', 'issue-1', 'reminder-1')).resolves.toEqual({ message: 'Scheduled reminder cancelled.' });
    });
  });
});
