import { IssueScheduledRemindersService } from './issue-scheduled-reminders.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';

describe('IssueScheduledRemindersService.fireDueReminders', () => {
  function makeQuery(responder: (text: string, values: unknown[]) => unknown[] | undefined) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      return Promise.resolve(responder(text, values) ?? []);
    });
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
    const withSystemBypass = jest.fn((fn: (sql: unknown) => unknown) => fn(query));
    return { withSystemBypass, withTenant, calls };
  }

  it('fires a due reminder: marks it sent, logs an activity, and notifies the target user', async () => {
    const { withSystemBypass, withTenant, calls } = makeQuery((text) => {
      if (text.includes('FROM issue_reminders')) {
        return [{
          id: 'reminder-1', companyId: 'company-1', projectId: 'project-1', issueId: 'issue-1',
          sentBy: 'user-creator', sentTo: 'user-assignee', message: 'Please resolve this today',
        }];
      }
      if (text.includes('FROM issues')) {
        return [{ issueNumber: 'A-1', title: 'Leak', status: 'in_progress' }];
      }
      return undefined;
    });
    const notifications = { create: jest.fn() };
    const svc = new IssueScheduledRemindersService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.fireDueReminders();

    expect(result).toEqual({ checked: 1, fired: 1, cancelled: 0 });
    // Cross-company scan: must run under the RLS system bypass (migration 078).
    expect(withSystemBypass).toHaveBeenCalledTimes(1);
    expect(calls.some((c) => c.text.includes('UPDATE issue_reminders SET sent_at = NOW()'))).toBe(true);
    const activityCall = calls.find((c) => c.text.includes('INSERT INTO issue_activities'));
    expect(activityCall).toBeDefined();
    expect(activityCall!.values).toEqual(['issue-1', 'company-1', 'Please resolve this today', 'user-creator']);
    expect(notifications.create).toHaveBeenCalledWith('company-1', expect.objectContaining({
      userId: 'user-assignee', type: 'issue_reminder', resourceType: 'issue', resourceId: 'issue-1',
    }));
  });

  it('is a no-op when there are no due reminders', async () => {
    const { withSystemBypass, withTenant } = makeQuery(() => []);
    const notifications = { create: jest.fn() };
    const svc = new IssueScheduledRemindersService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.fireDueReminders();
    expect(result).toEqual({ checked: 0, fired: 0, cancelled: 0 });
    expect(notifications.create).not.toHaveBeenCalled();
  });
  it.each(['resolved', 'closed', 'void'])('never fires a reminder for an issue that is already %s: it is cancelled instead', async (status) => {
    const { withSystemBypass, withTenant, calls } = makeQuery((text) => {
      if (text.includes('FROM issue_reminders')) {
        return [{
          id: 'reminder-2', companyId: 'company-1', projectId: 'project-1', issueId: 'issue-ybv',
          sentBy: 'user-creator', sentTo: 'user-assignee', message: 'Sleeve for conduits: chase it up',
        }];
      }
      if (text.includes('FROM issues')) return [{ issueNumber: 'YBV-STR-0001', title: 'Sleeve for conduits', status }];
      return undefined;
    });
    const notifications = { create: jest.fn() };
    const svc = new IssueScheduledRemindersService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.fireDueReminders();

    expect(result).toEqual({ checked: 1, fired: 0, cancelled: 1 });
    expect(notifications.create).not.toHaveBeenCalled();
    expect(calls.some((c) => c.text.includes('DELETE FROM issue_reminders'))).toBe(true);
    expect(calls.some((c) => c.text.includes('UPDATE issue_reminders SET sent_at = NOW()'))).toBe(false);
    expect(calls.some((c) => c.text.includes('INSERT INTO issue_activities'))).toBe(false);
  });
});
