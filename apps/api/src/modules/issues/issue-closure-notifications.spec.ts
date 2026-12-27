import { BadRequestException } from '@nestjs/common';
import { IssuesService } from './issues.service';
import { IssueRemindersService } from './issue-reminders.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { StorageService } from '../storage/storage.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { webhooksStub } from '../../test-utils/webhooks-stub';
import { projectAccessFromMembers } from '../../test-utils/project-access-stub';

// Owner's rule (19 Dec 2026), raised on YBV-STR-0001: "I cannot accept that
// an issue which is already closed to come back and open again." When an
// issue is verified and closed, its open escalations and pending
// notifications close with it, and nothing reopens it afterwards.
describe('Issue closure closes its pending notifications and stays closed', () => {
  function build(issue: Record<string, unknown>, opts: { resolveFails?: boolean } = {}) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      if (text.includes('FROM issues i')) return Promise.resolve([issue]);
      if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ x: 1 }]);
      if (text.includes('FROM project_members')) return Promise.resolve([{}]);
      if (text.includes('FROM issue_captures')) return Promise.resolve([{ captureId: 'capture-1' }]);
      if (text.includes('UPDATE issues')) return Promise.resolve([{ ...issue, status: 'updated' }]);
      return Promise.resolve([{ id: 'a1' }]);
    });
    const withTenant = jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(query));
    const notifications = {
      create: jest.fn(),
      resolveForResource: opts.resolveFails
        ? jest.fn().mockRejectedValue(new Error('connection reset'))
        : jest.fn().mockResolvedValue(3),
    };
    const svc = new IssuesService(
      { query, withTenant } as unknown as DatabaseService,
      {} as unknown as AiClientService,
      notifications as unknown as NotificationsService,
      {} as unknown as StorageService,
      RiskEntitySync.disabled,
      webhooksStub(),
      new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
      projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
    );
    const reminders = new IssueRemindersService({ query, withTenant } as unknown as DatabaseService, svc);
    const cancelledReminders = () => calls.filter(c => c.text.includes('DELETE FROM issue_reminders') && c.text.includes('sent_at IS NULL'));
    return { svc, reminders, calls, notifications, cancelledReminders };
  }
  const ybv = { id: 'issue-ybv', createdBy: 'creator', assignedTo: 'assignee', issueNumber: 'YBV-STR-0001', title: 'Sleeve for conduits', priority: 'critical' };

  describe('closing paths close every pending notification and cancel scheduled reminders', () => {
    it('verify: the creator resolving the issue', async () => {
      const { svc, notifications, cancelledReminders } = build({ ...ybv, status: 'pending_verification' });
      await svc.verify('c', 'p', 'issue-ybv', 'creator', { decision: 'resolve' });
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-ybv');
      expect(cancelledReminders()).toHaveLength(1);
      // The assignee is still told, informationally, that it was resolved.
      expect(notifications.create).toHaveBeenCalledWith('c', expect.objectContaining({ type: 'issue_resolved', actionRequired: false }));
    });

    it('verify: a rejected corrective action does NOT close anything (the issue is reopened, not finished)', async () => {
      const { svc, notifications, cancelledReminders } = build({ ...ybv, status: 'pending_verification' });
      await svc.verify('c', 'p', 'issue-ybv', 'creator', { decision: 'reopen', comment: 'Sleeve is still missing at grid C4.' });
      expect(notifications.resolveForResource).not.toHaveBeenCalled();
      expect(cancelledReminders()).toHaveLength(0);
    });

    it('close: sign-off by a permitted approver', async () => {
      const { svc, notifications, cancelledReminders } = build({ ...ybv, status: 'resolved' });
      await svc.close('c', 'p', 'issue-ybv', 'manager', 'company_admin');
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-ybv');
      expect(cancelledReminders()).toHaveLength(1);
    });

    it('bulkClose: every closed issue', async () => {
      const { svc, notifications } = build({ ...ybv, status: 'resolved' });
      // bulkClose reads its targets in one query; answer it directly.
      const db = (svc as unknown as { db: { withTenant: jest.Mock } }).db;
      db.withTenant.mockImplementationOnce(async () => ({ closed: 2, issueIds: ['issue-a', 'issue-b'], skipped: 0 }));
      await svc.bulkClose('c', 'p', 'manager', 'company_admin', { issueIds: ['issue-a', 'issue-b'] });
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-a');
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-b');
    });

    it('forceStatus: an administrator forcing the issue to closed', async () => {
      const { svc, notifications } = build({ ...ybv, status: 'in_progress' });
      await svc.forceStatus('c', 'p', 'issue-ybv', 'admin', { status: 'closed' });
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-ybv');
    });

    it('update: parking the issue as void', async () => {
      const { svc, notifications } = build({ ...ybv, status: 'in_progress' });
      await svc.update('c', 'p', 'issue-ybv', 'creator', { status: 'void' });
      expect(notifications.resolveForResource).toHaveBeenCalledWith('c', 'issue', 'issue-ybv');
    });

    it('a failure closing notifications never fails the closure itself (the escalation sweep picks it up)', async () => {
      const { svc } = build({ ...ybv, status: 'pending_verification' }, { resolveFails: true });
      await expect(svc.verify('c', 'p', 'issue-ybv', 'creator', { decision: 'resolve' })).resolves.toBeDefined();
    });
  });

  describe('a resolved or closed issue cannot come back', () => {
    for (const status of ['resolved', 'closed']) {
      it(`forceStatus refuses to move a ${status} issue back to an open status, even for an administrator`, async () => {
        const { svc, calls } = build({ ...ybv, status });
        for (const target of ['reopened', 'open', 'in_progress', 'waiting_for_information'] as const) {
          await expect(svc.forceStatus('c', 'p', 'issue-ybv', 'creator', { status: target }))
            .rejects.toMatchObject({ response: { code: 'ISSUE_CLOSED' } });
        }
        expect(calls.some(c => c.text.includes('UPDATE issues'))).toBe(false);
      });

      it(`update refuses to park or reassign a ${status} issue`, async () => {
        const { svc, notifications, calls } = build({ ...ybv, status });
        await expect(svc.update('c', 'p', 'issue-ybv', 'creator', { status: 'waiting_for_information' })).rejects.toBeInstanceOf(BadRequestException);
        await expect(svc.update('c', 'p', 'issue-ybv', 'creator', { assignedTo: '00000000-0000-0000-0000-000000000009' })).rejects.toBeInstanceOf(BadRequestException);
        expect(notifications.create).not.toHaveBeenCalled();
        expect(calls.some(c => c.text.includes('UPDATE issues'))).toBe(false);
      });

      it(`scheduling a reminder on a ${status} issue is refused`, async () => {
        const { reminders } = build({ ...ybv, status });
        await expect(reminders.scheduleReminder('c', 'p', 'issue-ybv', 'creator', { message: 'chase', scheduledFor: new Date(Date.now() + 3600_000).toISOString() }))
          .rejects.toMatchObject({ response: { code: 'ISSUE_FINISHED' } });
      });
    }

    it('moving between finished statuses (resolved to closed) is still allowed', async () => {
      const { svc } = build({ ...ybv, status: 'resolved' });
      await expect(svc.forceStatus('c', 'p', 'issue-ybv', 'admin', { status: 'closed' })).resolves.toBeDefined();
    });

    it('editing the description of a closed issue is still allowed', async () => {
      const { svc } = build({ ...ybv, status: 'closed' });
      await expect(svc.update('c', 'p', 'issue-ybv', 'creator', { description: 'Sleeve installed at grid C4; photo attached.' })).resolves.toBeDefined();
    });
  });

  it('manual reminders and warnings skip resolved issues as well as closed and void ones', async () => {
    const { reminders, calls } = build({ ...ybv, status: 'resolved' });
    await reminders.broadcastReminder('c', 'p', 'manager', { message: 'Please close out your items' });
    await reminders.userReminder('c', 'p', 'manager', { userId: 'assignee', message: 'Please close out your items' });
    await reminders.warnUser('c', 'p', 'manager', { userId: 'assignee' });
    const scans = calls.filter(c => c.text.includes('FROM issues') && c.text.includes('status NOT IN'));
    expect(scans).toHaveLength(2);
    for (const scan of scans) expect(scan.text).toContain("status NOT IN ('resolved', 'closed', 'void')");
    // warnUser's scan applies the shared issueOverdue() rule, which carries the same exclusion.
    expect(calls.some(c => c.text.includes('SELECT id, deadline FROM issues i'))).toBe(true);
    expect(calls.some(c => c.text.includes("i.status NOT IN ('resolved','closed','void')"))).toBe(true);
  });
});
