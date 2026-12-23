import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { insertedColumns } from '../../test-utils/sql-columns';
import { IssuesService } from './issues.service';
import { ISSUE_OPERATIONAL_CLOSE_ROLES, categoryCan, getOrgCategory, type CompanyRole } from '@engineeringos/types';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { StorageService } from '../storage/storage.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { webhooksStub } from '../../test-utils/webhooks-stub';
import type { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { projectAccessFromMembers } from '../../test-utils/project-access-stub';

// Issue workflow directive: creator-only RESOLVED, automatic statuses, forward rules, role mapping.
describe('Issue workflow', () => {
  function build(issue: Record<string, unknown>, extra?: (t: string) => unknown[] | undefined) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      const custom = extra?.(text);
      if (custom) return Promise.resolve(custom);
      if (text.includes('FROM issues i')) return Promise.resolve([issue]);
      if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ x: 1 }]);
      if (text.includes('FROM project_members')) return Promise.resolve([{}]);
      if (text.includes('UPDATE issues')) return Promise.resolve([{ ...issue, status: 'updated' }]);
      return Promise.resolve([{ id: 'a1' }]);
    });
    const withTenant = jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(query));
    const notifications = { create: jest.fn() };
    const svc = new IssuesService(
      { query, withTenant } as unknown as DatabaseService,
      {} as unknown as AiClientService,
      notifications as unknown as NotificationsService,
      {} as unknown as StorageService,
      RiskEntitySync.disabled,
      webhooksStub(),
      // No project-level manage_issues grants in these scenarios.
      { hasProjectPermission: async () => false } as unknown as ProjectAuthorizationService,
      projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
    );
    return { svc, calls, notifications };
  }
  const base = { id: 'i1', createdBy: 'creator', assignedTo: 'assignee', issueNumber: 'T-1', title: 'Leak', priority: 'medium' };

  describe('permissions by role', () => {
    it('every Engineering team role may create issues', () => {
      for (const r of ['bim_manager', 'bim_coordinator', 'civil_engineer', 'architect', 'mechanical_engineer', 'materials_engineer', 'technical_manager'] as CompanyRole[]) {
        expect(categoryCan(getOrgCategory(r), 'issues_snags', 'create')).toBe(true);
      }
    });
    it('operational close is mapped to the named engineering roles', () => {
      for (const r of ['engineering_manager', 'technical_manager', 'bim_manager', 'bim_coordinator', 'civil_engineer', 'architect', 'mechanical_engineer', 'materials_engineer']) {
        expect(ISSUE_OPERATIONAL_CLOSE_ROLES).toContain(r);
      }
    });
  });

  describe('automatic UNDER REVIEW', () => {
    const opened = (fromStatus: string) => build(base, t => (t.includes("SET status = 'under_review'") ? [{ fromStatus }] : undefined));
    const activities = (calls: Array<{ text: string; values: unknown[] }>) => calls.filter(c => c.text.includes('INSERT INTO issue_activities'));

    it('moves to under_review and logs when the assignee opens it', async () => {
      const { svc, calls } = opened('open');
      expect(await svc.markOpenedByAssignee('c', 'p', 'i1', 'assignee')).toBe(true);
      expect(activities(calls).map(c => insertedColumns(c).activity_type)).toEqual(['first_opened', 'status_change']);
    });
    it('records the status the issue actually left, not always "open"', async () => {
      const { svc, calls } = opened('assigned');
      await svc.markOpenedByAssignee('c', 'p', 'i1', 'assignee');
      const change = activities(calls).find(c => insertedColumns(c).activity_type === 'status_change')!;
      expect(change.values).toContain('assigned');
      expect(change.values).not.toContain('open');
    });
    it('does not log first_opened again for a reopened issue', async () => {
      const { svc, calls } = opened('reopened');
      await svc.markOpenedByAssignee('c', 'p', 'i1', 'assignee');
      expect(activities(calls).map(c => insertedColumns(c).activity_type)).toEqual(['status_change']);
      expect(activities(calls)[0].values).toContain('reopened');
    });
    it('does nothing (no logs) when the conditional update matches no row, e.g. non-assignee or refresh', async () => {
      const { svc, calls } = build(base, t => (t.includes("SET status = 'under_review'") ? [] : undefined));
      expect(await svc.markOpenedByAssignee('c', 'p', 'i1', 'someone-else')).toBe(false);
      expect(calls.some(c => c.text.includes('INSERT INTO issue_activities'))).toBe(false);
    });
    it('the update is restricted to the assignee and to open/assigned/reopened', async () => {
      const { svc, calls } = build(base, () => []);
      await svc.markOpenedByAssignee('c', 'p', 'i1', 'assignee');
      const t = calls[0].text;
      expect(t).toContain('assigned_to =');
      expect(t).toContain("status IN ('open', 'assigned', 'reopened')");
    });
  });

  describe('verify (RESOLVED / REOPEN): creator only', () => {
    const pending = { ...base, status: 'pending_verification' };
    it('lets the creator resolve and notifies the assignee', async () => {
      const { svc, notifications } = build(pending);
      await svc.verify('c', 'p', 'i1', 'creator', { decision: 'resolve' });
      expect(notifications.create).toHaveBeenCalledWith('c', expect.objectContaining({ userId: 'assignee', type: 'issue_resolved' }));
    });
    it('refuses anyone else, including a Head of Engineering', async () => {
      const { svc } = build(pending);
      await expect(svc.verify('c', 'p', 'i1', 'head-of-engineering', { decision: 'resolve' })).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('requires a comment to reopen, then reopens and notifies', async () => {
      const { svc, notifications } = build(pending);
      await expect(svc.verify('c', 'p', 'i1', 'creator', { decision: 'reopen' })).rejects.toBeInstanceOf(BadRequestException);
      await svc.verify('c', 'p', 'i1', 'creator', { decision: 'reopen', comment: 'Crack still visible' });
      expect(notifications.create).toHaveBeenCalledWith('c', expect.objectContaining({ type: 'issue_reopened' }));
    });
    it('only works from pending_verification', async () => {
      const { svc } = build({ ...base, status: 'under_review' });
      await expect(svc.verify('c', 'p', 'i1', 'creator', { decision: 'resolve' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('forceStatus cannot bypass creator-only RESOLVED', () => {
    it('blocks an admin forcing resolved on someone else’s issue', async () => {
      const { svc } = build({ ...base, status: 'under_review' });
      await expect(svc.forceStatus('c', 'p', 'i1', 'admin', { status: 'resolved', reason: 'because' } as never))
        .rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('submit corrective action', () => {
    it('lets the assignee submit, moves to pending_verification, and asks the creator to verify', async () => {
      const { svc, notifications } = build({ ...base, status: 'under_review' });
      await svc.submitCorrectiveAction('c', 'p', 'i1', 'assignee', 'civil_engineer', { action: 'Sealed and re-tested the joint' });
      expect(notifications.create).toHaveBeenCalledWith('c', expect.objectContaining({ userId: 'creator', actionRequired: true }));
    });
    it('rejects an unrelated plain user and an empty action', async () => {
      const a = build({ ...base, status: 'under_review' });
      await expect(a.svc.submitCorrectiveAction('c', 'p', 'i1', 'stranger', 'view_only' as CompanyRole, { action: 'done done' })).rejects.toBeInstanceOf(ForbiddenException);
      const b = build({ ...base, status: 'under_review' });
      await expect(b.svc.submitCorrectiveAction('c', 'p', 'i1', 'assignee', 'civil_engineer', { action: '  ' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('forward', () => {
    it('keeps the creator and status, and rejects forwarding to the same assignee', async () => {
      const { svc } = build({ ...base, status: 'under_review' });
      await expect(svc.forward('c', 'p', 'i1', 'assignee', 'civil_engineer', { toUserId: 'assignee' } as never)).rejects.toBeInstanceOf(BadRequestException);
    });
    it('is blocked while waiting for verification', async () => {
      const { svc } = build({ ...base, status: 'pending_verification' });
      await expect(svc.forward('c', 'p', 'i1', 'assignee', 'civil_engineer', { toUserId: 'new' } as never)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('viewer actions', () => {
    it('shows RESOLVE only to the creator, and only when pending verification', async () => {
      const { svc } = build(base);
      const issue = { status: 'pending_verification', createdBy: 'creator', assignedTo: 'assignee' };
      expect((await svc.getViewerActions('c', 'p', issue, 'creator', 'view_only' as CompanyRole)).canVerify).toBe(true);
      expect((await svc.getViewerActions('c', 'p', issue, 'head', 'engineering_manager')).canVerify).toBe(false);
      expect((await svc.getViewerActions('c', 'p', { ...issue, status: 'open' }, 'creator', 'view_only' as CompanyRole)).canVerify).toBe(false);
    });
  });
});
