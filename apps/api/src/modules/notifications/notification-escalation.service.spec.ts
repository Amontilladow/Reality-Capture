import { NotificationEscalationService } from './notification-escalation.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from './notifications.service';

describe('NotificationEscalationService.escalateOverdue', () => {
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

  it('escalates an overdue unacknowledged critical notification to the recipient\'s manager', async () => {
    const { withSystemBypass, withTenant, calls } = makeQuery((text) => {
      if (text.includes('FROM notifications n') && text.includes('escalated_at IS NULL')) {
        return [{
          id: 'notif-1', companyId: 'company-1', userId: 'user-assignee', type: 'issue_assigned',
          title: 'Critical issue', body: 'Fix it', resourceType: 'issue', resourceId: 'issue-1', projectId: 'project-1',
        }];
      }
      if (text.includes('FROM workforce_reporting_lines')) {
        return [{ managerId: 'user-manager' }];
      }
      return undefined;
    });
    const notifications = { create: jest.fn(), resolveForResource: jest.fn() };
    const svc = new NotificationEscalationService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.escalateOverdue();

    expect(result).toEqual({ checked: 1, escalated: 1, closedOut: 0 });
    // Both cross-company reads (the finished-issue close-out sweep and the
    // overdue scan) run under the RLS system bypass, same as
    // IssueScheduledRemindersService's own cron; every write is per tenant.
    expect(withSystemBypass).toHaveBeenCalledTimes(2);
    expect(calls.some((c) => c.text.includes('UPDATE notifications SET escalated_at = NOW()'))).toBe(true);
    expect(notifications.create).toHaveBeenCalledWith('company-1', expect.objectContaining({
      userId: 'user-manager', type: 'issue_assigned_escalated', category: 'escalation', priority: 'critical',
      actionRequired: true, resourceType: 'issue', resourceId: 'issue-1',
    }));
  });

  it('marks escalated_at but does not create a notification when the recipient has no manager configured', async () => {
    const { withSystemBypass, withTenant, calls } = makeQuery((text) => {
      if (text.includes('FROM notifications n') && text.includes('escalated_at IS NULL')) {
        return [{ id: 'notif-2', companyId: 'company-1', userId: 'user-orphan', type: 'rfi_overdue', title: 'RFI overdue' }];
      }
      if (text.includes('FROM workforce_reporting_lines')) return [];
      return undefined;
    });
    const notifications = { create: jest.fn(), resolveForResource: jest.fn() };
    const svc = new NotificationEscalationService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.escalateOverdue();

    expect(result).toEqual({ checked: 1, escalated: 0, closedOut: 0 });
    expect(calls.some((c) => c.text.includes('UPDATE notifications SET escalated_at = NOW()'))).toBe(true);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('is a no-op when nothing is overdue', async () => {
    const { withSystemBypass, withTenant } = makeQuery(() => []);
    const notifications = { create: jest.fn(), resolveForResource: jest.fn() };
    const svc = new NotificationEscalationService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.escalateOverdue();
    expect(result).toEqual({ checked: 0, escalated: 0, closedOut: 0 });
    expect(notifications.create).not.toHaveBeenCalled();
  });
  // Owner's rule (19 Dec 2026): a verified and closed issue never comes back.
  it('closes every open escalation and pending notification about an issue that is already resolved or closed, before scanning', async () => {
    const { withSystemBypass, withTenant, calls } = makeQuery((text) => {
      if (text.includes('JOIN issues i')) {
        return [
          { companyId: 'company-1', resourceId: 'issue-ybv-str-0001' },
          { companyId: 'company-2', resourceId: 'issue-other' },
        ];
      }
      return undefined;
    });
    const notifications = { create: jest.fn(), resolveForResource: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(1) };
    const svc = new NotificationEscalationService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    const result = await svc.escalateOverdue();

    expect(result).toEqual({ checked: 0, escalated: 0, closedOut: 4 });
    expect(notifications.resolveForResource).toHaveBeenCalledWith('company-1', 'issue', 'issue-ybv-str-0001');
    expect(notifications.resolveForResource).toHaveBeenCalledWith('company-2', 'issue', 'issue-other');
    expect(notifications.create).not.toHaveBeenCalled();
    // The sweep looks at every unacknowledged action-required notification
    // about a finished issue, whether or not it was already escalated.
    const sweep = calls.find((c) => c.text.includes('JOIN issues i'))!;
    expect(sweep.text).not.toContain('escalated_at');
    expect(sweep.values).toContainEqual(['resolved', 'closed', 'void']);
  });

  it('never escalates a notification about a finished issue: the scan excludes resolved, closed and void issues', async () => {
    const { withSystemBypass, withTenant, calls } = makeQuery(() => []);
    const notifications = { create: jest.fn(), resolveForResource: jest.fn() };
    const svc = new NotificationEscalationService(
      { withSystemBypass, withTenant } as unknown as DatabaseService,
      notifications as unknown as NotificationsService,
    );

    await svc.escalateOverdue();

    const scan = calls.find((c) => c.text.includes('escalated_at IS NULL'))!;
    expect(scan.text).toContain('NOT EXISTS');
    expect(scan.text).toContain("n.resource_type = 'issue'");
    expect(scan.values).toContainEqual(['resolved', 'closed', 'void']);
  });
});
