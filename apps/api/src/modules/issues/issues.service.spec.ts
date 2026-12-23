import { NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { insertedColumns } from '../../test-utils/sql-columns';
import { IssuesService } from './issues.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import type { DatabaseService } from '../../database/database.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { StorageService } from '../storage/storage.service';
import type { CreateIssueDto } from './dto/create-issue.dto';
import { RiskEntitySync } from '../risk/risk-side-effects';
import { webhooksStub } from '../../test-utils/webhooks-stub';
import { projectAccessFromMembers } from '../../test-utils/project-access-stub';

describe('IssuesService view-state / screenshot behavior', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';
  const issueId = 'issue-1';

  function makeService(opts: {
    issueRow?: Record<string, unknown> | undefined;
    getReadUrl?: jest.Mock;
    getUploadUrl?: jest.Mock;
    generateKey?: jest.Mock;
  }) {
    const db = { withTenant: jest.fn().mockResolvedValue(opts.issueRow ? [opts.issueRow] : []) };
    const aiClient = {};
    const notifications = {};
    const storage = {
      getReadUrl: opts.getReadUrl ?? jest.fn().mockResolvedValue('https://presigned.example/read'),
      getUploadUrl: opts.getUploadUrl ?? jest.fn().mockResolvedValue({ uploadUrl: 'https://presigned.example/put', storageKey: 'key' }),
      generateKey: opts.generateKey ?? jest.fn().mockReturnValue('company-1/issues/123.png'),
    };
    return new IssuesService(
      db as unknown as DatabaseService,
      aiClient as unknown as AiClientService,
      notifications as unknown as NotificationsService,
      storage as unknown as StorageService,
      RiskEntitySync.disabled,
      webhooksStub(),
      new ProjectAuthorizationService(db as unknown as DatabaseService),
      projectAccessFromMembers(db as unknown as DatabaseService),
    );
  }

  describe('findOne', () => {
    it('resolves a screenshotUrl when the issue has a stored screenshot key', async () => {
      const getReadUrl = jest.fn().mockResolvedValue('https://presigned.example/read?sig=abc');
      const svc = makeService({
        issueRow: { id: issueId, title: 'Broken conduit', screenshotStorageKey: 'company-1/issues/456.png' },
        getReadUrl,
      });

      const result = await svc.findOne(companyId, projectId, issueId);

      expect(getReadUrl).toHaveBeenCalledWith('company-1/issues/456.png');
      expect(result.screenshotUrl).toBe('https://presigned.example/read?sig=abc');
    });

    it('does not call storage and has no screenshotUrl when no screenshot was captured', async () => {
      const getReadUrl = jest.fn();
      const svc = makeService({
        issueRow: { id: issueId, title: 'No screenshot here', screenshotStorageKey: null },
        getReadUrl,
      });

      const result = await svc.findOne(companyId, projectId, issueId);

      expect(getReadUrl).not.toHaveBeenCalled();
      expect(result.screenshotUrl).toBeUndefined();
    });

    it('throws NotFoundException for a missing issue', async () => {
      const svc = makeService({ issueRow: undefined });
      await expect(svc.findOne(companyId, projectId, 'missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getScreenshotUploadUrl', () => {
    it('generates an issues-namespaced key and requests a PNG upload URL', async () => {
      const generateKey = jest.fn().mockReturnValue('company-1/issues/999.png');
      const getUploadUrl = jest.fn().mockResolvedValue({ uploadUrl: 'https://presigned.example/put', storageKey: 'company-1/issues/999.png' });
      // issueRow is repurposed here as whatever row the project-ownership
      // check's SELECT should find; makeService()'s withTenant mock
      // doesn't care about the row's shape, only that it's truthy.
      const svc = makeService({ generateKey, getUploadUrl, issueRow: { id: projectId } });

      const result = await svc.getScreenshotUploadUrl(companyId, projectId);

      expect(generateKey).toHaveBeenCalledWith(companyId, projectId, 'issues', expect.stringMatching(/\.png$/));
      expect(getUploadUrl).toHaveBeenCalledWith('company-1/issues/999.png', 'image/png', expect.any(Number));
      expect(result).toEqual({ uploadUrl: 'https://presigned.example/put', storageKey: 'company-1/issues/999.png' });
    });
  });

  // Ticket 2a: issue numbering moved from {projectCode}-{typeCode}-{seq},
  // sequenced per (project, issue type), to {projectCode}-{disciplineCode}-{seq},
  // sequenced per (project, discipline).
  describe('create — discipline-based issue numbering', () => {
    function makeQueryMock(existingCountForDiscipline: number) {
      const calls: Array<{ text: string; values: unknown[] }> = [];
      const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        calls.push({ text, values });

        if (text.includes('SELECT id FROM projects')) {
          return Promise.resolve([{ id: 'project-1' }]);
        }
        if (text.includes('SELECT code FROM projects')) {
          return Promise.resolve([{ code: 'twr' }]);
        }
        if (text.includes('SELECT COUNT(*) AS n FROM issues')) {
          return Promise.resolve([{ n: String(existingCountForDiscipline) }]);
        }
        if (text.includes('SELECT 1 FROM issues')) {
          return Promise.resolve([{ '?column?': 1 }]); // assertIssueInProject's ownership check, run from create()'s own addActivity call
        }
        if (text.includes('INSERT INTO issues')) {
          return Promise.resolve([{
            id: 'issue-1', title: 'Cracked beam', discipline: 'MEP', category: null,
            issueType: 'defect', status: 'open', priority: 'medium',
            description: null, issueNumber: null,
          }]);
        }
        if (text.includes('INSERT INTO issue_activities')) {
          return Promise.resolve([{ id: 'activity-1' }]);
        }
        // e.g. addActivity's `UPDATE issues SET updated_at = NOW() ...`
        return Promise.resolve([]);
      });
      return { query: query as unknown as DatabaseService['query'], calls };
    }

    function makeCreateService(existingCountForDiscipline: number) {
      const { query, calls } = makeQueryMock(existingCountForDiscipline);
      // generateIssueNumber/create/addActivity all now go through withTenant;
      // forward its callback to the same query mock so the existing text-keyed
      // responses still apply.
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const db = { query, withTenant };
      const ingestIssue = jest.fn();
      const aiClient = { ingestIssue };
      const notifications = { create: jest.fn() };
      const storage = {};
      const svc = new IssuesService(
        db as unknown as DatabaseService,
        aiClient as unknown as AiClientService,
        notifications as unknown as NotificationsService,
        storage as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db as unknown as DatabaseService),
        projectAccessFromMembers(db as unknown as DatabaseService),
      );
      return { svc, calls, ingestIssue };
    }

    it('formats the number as {projectCode}-{disciplineCode}-{seq}, zero-padded to 4 digits', async () => {
      const { svc, ingestIssue } = makeCreateService(3);

      await svc.create('company-1', 'project-1', 'user-1', {
        issueType: 'defect',
        title: 'Cracked beam',
        discipline: 'MEP',
        deadline: '2026-09-01T00:00:00.000Z',
      } as CreateIssueDto);

      expect(ingestIssue).toHaveBeenCalledWith(
        expect.objectContaining({ issueNumber: 'TWR-MEP-0004' }),
      );
    });

    it('counts existing issues scoped by (project, discipline) rather than (project, issue type)', async () => {
      const { svc, calls } = makeCreateService(0);

      await svc.create('company-1', 'project-1', 'user-1', {
        issueType: 'rfi',
        title: 'Need clarification',
        discipline: 'STR',
        deadline: '2026-09-01T00:00:00.000Z',
      } as CreateIssueDto);

      const countCall = calls.find(c => c.text.includes('SELECT COUNT(*) AS n FROM issues'));
      expect(countCall).toBeDefined();
      // values = [projectId, discipline, companyId]; notably not issueType ('rfi')
      expect(countCall!.values).toEqual(['project-1', 'STR', 'company-1']);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Ticket 2b: workflow actions
  // ══════════════════════════════════════════════════════════════════════

  // Generic tagged-template mock for this.db.query; records every call
  // (text + interpolated values) and lets each test supply a responder
  // keyed off substrings of the query text, same style as the discipline-
  // numbering tests above.
  function makeQuery(responder: (text: string, values: unknown[]) => unknown[] | undefined) {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      calls.push({ text, values });
      // assertIssueInProject's ownership check (H-1 fix) runs ahead of
      // addActivity/addCapture/etc. in several flows this shared helper
      // backs (create/forward/close/forceStatus/attachments): default it
      // to "found" here so every existing test's own responder doesn't
      // need to know about a query it isn't testing; a test that DOES want
      // to exercise this specific check can still override it by handling
      // 'SELECT 1 FROM issues' in its own responder.
      const defaulted = text.includes('SELECT 1 FROM issues') ? [{ '?column?': 1 }] : [];
      return Promise.resolve(responder(text, values) ?? defaulted);
    });
    return { query: query as unknown as DatabaseService['query'], calls };
  }

  describe('create/update — assignee must be a project member (F4)', () => {
    const baseCreateDto: CreateIssueDto = {
      issueType: 'defect', title: 'Cracked beam', discipline: 'MEP',
      deadline: '2026-12-01T00:00:00.000Z', assignedTo: 'user-outsider',
    };

    it('create() rejects assigning to a user who is not a project member', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('SELECT id FROM projects')) return [{ id: 'project-1' }];
        if (text.includes('FROM project_members')) return []; // not a member
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      await expect(svc.create('company-1', 'project-1', 'user-1', baseCreateDto)).rejects.toThrow(BadRequestException);
    });

    it('create() proceeds past the membership check when the assignee is a project member', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('SELECT id FROM projects')) return [{ id: 'project-1' }];
        if (text.includes('FROM project_members')) return [{}]; // is a member
        if (text.includes('SELECT code FROM projects')) return [{ code: 'TWR' }];
        if (text.includes('SELECT COUNT(*) AS n FROM issues')) return [{ n: '0' }];
        if (text.includes('INSERT INTO issues')) return [{ id: 'issue-1', status: 'open' }];
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        { ingestIssue: jest.fn() } as unknown as AiClientService,
        { create: jest.fn() } as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      await expect(svc.create('company-1', 'project-1', 'user-1', baseCreateDto)).resolves.toMatchObject({ id: 'issue-1' });
    });

    it('update() rejects reassigning to a user who is not a project member', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) return [{ id: 'issue-1', status: 'open' }];
        if (text.includes('FROM project_members')) return []; // not a member
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      await expect(svc.update('company-1', 'project-1', 'issue-1', 'user-1', { assignedTo: 'user-outsider' }))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('forward', () => {
    it('reassigns the issue, logs a forward activity with from/to values, and notifies the new assignee, when called by the current assignee', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', assignedTo: 'user-1', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001', title: 'Leak', status: 'open' }];
        }
        if (text.includes('FROM project_members')) {
          return [{}]; // F4: 'user-new' is a member of this project
        }
        if (text.includes('UPDATE issues SET assigned_to')) {
          return [{ id: 'issue-1', assignedTo: 'user-new', issueNumber: 'TWR-MEP-0001', title: 'Leak' }];
        }
        if (text.includes('INSERT INTO issue_activities')) {
          return [{ id: 'activity-1' }];
        }
        return undefined;
      });
      // findOne(), the reassignment UPDATE, and addActivity() all now go through
      // withTenant; forward its callback to the same text-keyed query mock.
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const notifications = { create: jest.fn() };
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

      // Caller ('user-1') is the issue's current assignee.
      const result = await svc.forward('company-1', 'project-1', 'issue-1', 'user-1', 'site_engineer' as CompanyRole, {
        toUserId: 'user-new', comment: 'please pick this up',
      });

      expect(result.assignedTo).toBe('user-new');

      const activityCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      expect(activityCall).toBeDefined();
      expect(insertedColumns(activityCall!).activity_type).toBe('forward');
      expect(insertedColumns(activityCall!).from_value).toBe('user-1');
      expect(insertedColumns(activityCall!).to_value).toBe('user-new');

      expect(notifications.create).toHaveBeenCalledWith('company-1', expect.objectContaining({
        userId: 'user-new', type: 'issue_assigned',
      }));
    });

    it('allows the creator to forward an issue that is still unassigned', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', assignedTo: null, createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001', title: 'Leak', status: 'open' }];
        }
        if (text.includes('FROM project_members')) {
          return [{}]; // F4: 'user-new' is a member of this project
        }
        if (text.includes('UPDATE issues SET assigned_to')) {
          return [{ id: 'issue-1', assignedTo: 'user-new' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        { create: jest.fn() } as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.forward('company-1', 'project-1', 'issue-1', 'user-creator', 'site_engineer' as CompanyRole, { toUserId: 'user-new' }))
        .resolves.toMatchObject({ assignedTo: 'user-new' });
    });

    it('rejects a forward attempt from someone who is neither the current assignee, the creator of an unassigned issue, nor an admin', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', assignedTo: 'user-1', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001', title: 'Leak', status: 'open' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      // Caller is neither the current assignee ('user-1') nor the creator, and holds no admin role.
      await expect(svc.forward('company-1', 'project-1', 'issue-1', 'user-bystander', 'site_engineer' as CompanyRole, { toUserId: 'user-new' }))
        .rejects.toThrow(ForbiddenException);
    });

    it('allows a company_admin to forward an issue they neither created nor are assigned to', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', assignedTo: 'user-1', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001', title: 'Leak', status: 'open' }];
        }
        if (text.includes('FROM project_members')) {
          return [{}]; // F4: 'user-new' is a member of this project
        }
        if (text.includes('UPDATE issues SET assigned_to')) {
          return [{ id: 'issue-1', assignedTo: 'user-new' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        { create: jest.fn() } as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.forward('company-1', 'project-1', 'issue-1', 'user-admin', 'company_admin', { toUserId: 'user-new' }))
        .resolves.toMatchObject({ assignedTo: 'user-new' });
    });

    it('rejects forwarding to a user who is not a member of this project, even when the caller is otherwise authorized', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', assignedTo: 'user-1', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001', title: 'Leak', status: 'open' }];
        }
        if (text.includes('FROM project_members')) {
          return []; // 'user-outsider' has no project_members row for this project
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        { create: jest.fn() } as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.forward('company-1', 'project-1', 'issue-1', 'user-1', 'site_engineer' as CompanyRole, { toUserId: 'user-outsider' }))
        .rejects.toThrow(BadRequestException);
    });
  });

  describe('close (F5 -- requires evidence + a permitted-approver role)', () => {
    it('closes an issue when called by a permitted approver (engineering_manager) with evidence attached, logging the evidence capture on the activity row', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('FROM issue_captures')) {
          return [{ captureId: 'capture-1' }];
        }
        if (text.includes('UPDATE issues SET')) {
          return [{ id: 'issue-1', status: 'closed' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      const result = await svc.close('company-1', 'project-1', 'issue-1', 'user-admin', 'engineering_manager');

      expect(result.status).toBe('closed');
      const updateCall = calls.find(c => c.text.includes('UPDATE issues SET') && c.text.includes('closed_by'));
      expect(updateCall).toBeDefined();
      const activityCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      expect(insertedColumns(activityCall!).activity_type).toBe('status_change');
      expect(insertedColumns(activityCall!).to_value).toBe('closed');
      expect(insertedColumns(activityCall!).capture_id).toBe('capture-1');
    });

    it("rejects closing when the caller is not a permitted approver, even when they created the issue -- self-closing one's own work is no longer allowed", async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.close('company-1', 'project-1', 'issue-1', 'user-creator', 'site_engineer' as CompanyRole))
        .rejects.toThrow(ForbiddenException);
    });

    it("allows the project's own project_lead to close, even with no company-wide engineering_manager+ title", async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('FROM issue_captures')) {
          return [{ captureId: 'capture-1' }];
        }
        if (text.includes('SELECT role FROM project_members')) {
          return [{ role: 'project_lead' }];
        }
        if (text.includes('UPDATE issues SET')) {
          return [{ id: 'issue-1', status: 'closed' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const db = { query, withTenant } as unknown as DatabaseService;
      const svc = new IssuesService(
        db,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db),
        projectAccessFromMembers(db),
      );

      // 'site_engineer' alone (no company-wide title) would normally be
      // rejected; see the previous test; but this user is specifically
      // this project's project_lead, confirmed via the project_members
      // lookup above.
      const result = await svc.close('company-1', 'project-1', 'issue-1', 'user-lead', 'site_engineer' as CompanyRole);

      expect(result.status).toBe('closed');
      expect(calls.some(c => c.text.includes('SELECT role FROM project_members'))).toBe(true);
    });

    // RBAC Phase 6: the previous two tests cover the two ALLOW paths
    // (company-role-weight threshold, and project_lead via a real
    // ProjectAuthorizationService): this is the complementary real-world
    // DENY path with a live ProjectAuthorizationService wired in (not just
    // the "projectAuth is undefined" stand-in the very first close() test
    // above uses): below-threshold company role, not this project's
    // project_lead, and no manage_issues grant either.
    it('rejects closing when the caller is below the company-role threshold, is not this project\'s lead, and holds no manage_issues grant', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('SELECT role FROM project_members')) {
          return [{ role: 'surveyor' }]; // a real member, just not the project_lead
        }
        if (text.includes('SELECT id FROM project_permission_grants')) {
          return []; // no manage_issues grant
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const db = { query, withTenant } as unknown as DatabaseService;
      const svc = new IssuesService(
        db,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db),
        projectAccessFromMembers(db),
      );

      await expect(svc.close('company-1', 'project-1', 'issue-1', 'user-surveyor', 'site_engineer' as CompanyRole))
        .rejects.toThrow(ForbiddenException);
    });

    it('rejects closing when no evidence capture has been attached, even for a permitted approver', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('FROM issue_captures')) {
          return []; // no evidence attached
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.close('company-1', 'project-1', 'issue-1', 'user-admin', 'company_admin'))
        .rejects.toThrow(BadRequestException);
    });

    it('allows a company_admin to close an issue they did not create, once evidence exists', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'resolved', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('FROM issue_captures')) {
          return [{ captureId: 'capture-9' }];
        }
        if (text.includes("UPDATE issues SET")) {
          return [{ id: 'issue-1', status: 'closed' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.close('company-1', 'project-1', 'issue-1', 'user-admin', 'company_admin'))
        .resolves.toMatchObject({ status: 'closed' });
    });

    it('is a no-op returning the existing row when the issue is already closed', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'closed', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      // Even a non-approver caller doesn't get a 403 here; closing an
      // already-closed issue never reaches the authorization/evidence checks.
      const result = await svc.close('company-1', 'project-1', 'issue-1', 'user-bystander', 'site_engineer' as CompanyRole);
      expect(result.status).toBe('closed');
    });
  });

  describe('forceStatus', () => {
    it('sets status directly and logs a status_force activity (not status_change) for a non-closing transition', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'in_progress' }];
        }
        if (text.includes('UPDATE issues SET')) {
          return [{ id: 'issue-1', status: 'reopened' }];
        }
        return undefined;
      });
      // findOne() and the status UPDATE both now go through withTenant; forward
      // its callback to the same text-keyed query mock.
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      const result = await svc.forceStatus('company-1', 'project-1', 'issue-1', 'user-1', { status: 'reopened' });

      expect(result.status).toBe('reopened');
      const activityCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      expect(insertedColumns(activityCall!).activity_type).toBe('status_force');
      expect(insertedColumns(activityCall!).from_value).toBe('in_progress');
      expect(insertedColumns(activityCall!).to_value).toBe('reopened');
    });

    it('rejects forcing status to closed when no evidence capture has been attached (F5)', async () => {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'open' }];
        }
        if (text.includes('FROM issue_captures')) {
          return []; // no evidence attached
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await expect(svc.forceStatus('company-1', 'project-1', 'issue-1', 'user-admin', { status: 'closed' }))
        .rejects.toThrow(BadRequestException);
    });

    it('force-closes with evidence present and logs the evidence capture on the status_force activity row (F5)', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'open' }];
        }
        if (text.includes('FROM issue_captures')) {
          return [{ captureId: 'capture-5' }];
        }
        if (text.includes('UPDATE issues SET')) {
          return [{ id: 'issue-1', status: 'closed' }];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      const result = await svc.forceStatus('company-1', 'project-1', 'issue-1', 'user-admin', { status: 'closed' });
      expect(result.status).toBe('closed');
      const activityCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      expect(insertedColumns(activityCall!).capture_id).toBe('capture-5');
    });
  });

  describe('bulkClose (F5 -- requires evidence + a permitted-approver role)', () => {
    it('closes only the targeted, not-already-closed issues that have evidence attached, logging one status_change activity each with its evidence capture', async () => {
      const sqlCalls: Array<{ text: string; values: unknown[] }> = [];
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        sqlCalls.push({ text, values });
        if (text.includes('FROM issues i')) {
          return Promise.resolve([
            { id: 'issue-1', status: 'open', issueNumber: 'A-1', evidenceCaptureId: 'capture-1' },
            { id: 'issue-2', status: 'assigned', issueNumber: 'A-2', evidenceCaptureId: 'capture-2' },
          ]);
        }
        return Promise.resolve([]);
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.bulkClose('company-1', 'project-1', 'user-admin', 'company_admin', { issueIds: ['issue-1', 'issue-2'] });

      expect(result).toEqual({ closed: 2, issueIds: ['issue-1', 'issue-2'], skipped: 0 });
      const activityInserts = sqlCalls.filter(c => c.text.includes('INSERT INTO issue_activities'));
      expect(activityInserts).toHaveLength(2);
      expect(activityInserts[0].text).toContain('status_change');
      expect(activityInserts[0].values).toEqual(['issue-1', 'company-1', 'open', 'capture-1', 'user-admin']);
      expect(activityInserts[1].values).toEqual(['issue-2', 'company-1', 'assigned', 'capture-2', 'user-admin']);
    });

    it('skips targeted issues that have no evidence attached, without failing the rest of the batch', async () => {
      const sql = jest.fn().mockResolvedValueOnce([
        { id: 'issue-1', status: 'open', issueNumber: 'A-1', evidenceCaptureId: 'capture-1' },
        { id: 'issue-2', status: 'open', issueNumber: 'A-2', evidenceCaptureId: null }, // no evidence
      ]).mockResolvedValue([]);
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.bulkClose('company-1', 'project-1', 'user-admin', 'company_admin', { issueIds: ['issue-1', 'issue-2'] });
      expect(result).toEqual({ closed: 1, issueIds: ['issue-1'], skipped: 1 });
    });

    it('a non-admin caller closes nothing -- bulk-close is restricted to the permitted-approver roles, same as single-issue close()', async () => {
      const sql = jest.fn().mockResolvedValue([]); // the SQL's own `AND ${isAdmin}` filter excludes everything for a non-admin
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.bulkClose('company-1', 'project-1', 'user-1', 'site_engineer' as CompanyRole, { issueIds: ['issue-1', 'issue-2', 'issue-3'] });
      expect(result).toEqual({ closed: 0, issueIds: [], skipped: 3 });
    });

    it('lets a company_admin bulk-close an issue with evidence regardless of who created it', async () => {
      const sqlCalls: Array<{ text: string; values: unknown[] }> = [];
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        sqlCalls.push({ text, values });
        if (text.includes('FROM issues i')) {
          return Promise.resolve([{ id: 'issue-1', status: 'open', issueNumber: 'A-1', evidenceCaptureId: 'capture-1' }]);
        }
        return Promise.resolve([]);
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.bulkClose('company-1', 'project-1', 'user-admin', 'company_admin', { issueIds: ['issue-1'] });
      expect(result).toEqual({ closed: 1, issueIds: ['issue-1'], skipped: 0 });
      const selectCall = sqlCalls.find(c => c.text.includes('FROM issues i'));
      expect(selectCall!.values).toContain(true); // the interpolated `${isAdmin}`
    });

    it('returns closed: 0 when no targeted issues are open', async () => {
      const sql = jest.fn().mockResolvedValue([]);
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.bulkClose('company-1', 'project-1', 'user-admin', 'company_admin', { issueIds: ['issue-9'] });
      expect(result).toEqual({ closed: 0, issueIds: [], skipped: 1 });
    });
  });

  describe('delete — permission checks (role weight, not a hardcoded role array)', () => {
    function makeDeleteSvc() {
      const { query } = makeQuery((text) => {
        if (text.includes('FROM issues i')) {
          return [{ id: 'issue-1', status: 'open', createdBy: 'user-creator', issueNumber: 'TWR-MEP-0001' }];
        }
        if (text.includes('DELETE FROM issues')) {
          return { count: 1 } as unknown as unknown[];
        }
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      return new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );
    }

    it('allows the creator to delete their own issue regardless of role', async () => {
      const svc = makeDeleteSvc();
      await expect(svc.delete('company-1', 'project-1', 'issue-1', 'user-creator', 'site_engineer' as CompanyRole)).resolves.toBeDefined();
    });

    it('rejects a non-creator below engineering_manager weight', async () => {
      const svc = makeDeleteSvc();
      await expect(svc.delete('company-1', 'project-1', 'issue-1', 'user-other', 'site_engineer' as CompanyRole))
        .rejects.toThrow(ForbiddenException);
    });

    // Regression: a literal ['company_admin','engineering_manager'] array
    // silently excluded every role that outranks engineering_manager, same
    // bug the comment on isPermittedApprover (F5, above) already called out
    // for this exact pattern. super_admin (weight 100) and technical_director
    // (weight 80) both outrank engineering_manager (weight 70) and must be
    // able to delete an issue they didn't create.
    it.each(['super_admin', 'technical_director', 'company_admin', 'engineering_manager'])(
      'allows a non-creator with role %s to delete',
      async (role) => {
        const svc = makeDeleteSvc();
        await expect(svc.delete('company-1', 'project-1', 'issue-1', 'user-other', role as CompanyRole)).resolves.toBeDefined();
      },
    );
  });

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
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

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
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.userReminder('company-1', 'project-1', 'user-1', { userId: 'user-b', message: 'Reminder' });

      expect(result).toEqual({ remindersSent: 1 });
      const reminderInsert = sqlCalls.find(c => c.text.includes('INSERT INTO issue_reminders'));
      expect(reminderInsert!.values).toContain('user-b');
    });
  });

  describe('attachments', () => {
    // Every getAttachmentUploadUrl test needs a project-ownership check to
    // pass before it can reach the extension/size validation being tested;
    // this stands in for a project row existing under the caller's company.
    function makeProjectOkDb() {
      return { withTenant: jest.fn().mockResolvedValue([{ id: 'project-1' }]) } as unknown as DatabaseService;
    }

    it('getAttachmentUploadUrl rejects a disallowed extension', async () => {
      const svc = new IssuesService(
        makeProjectOkDb(),
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(makeProjectOkDb()),
        projectAccessFromMembers(makeProjectOkDb()),
      );
      await expect(svc.getAttachmentUploadUrl('company-1', 'project-1', {
        filename: 'malware.exe', sizeBytes: 1000,
      })).rejects.toThrow(BadRequestException);
    });

    it('getAttachmentUploadUrl rejects a file over the 5MB cap', async () => {
      const svc = new IssuesService(
        makeProjectOkDb(),
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(makeProjectOkDb()),
        projectAccessFromMembers(makeProjectOkDb()),
      );
      await expect(svc.getAttachmentUploadUrl('company-1', 'project-1', {
        filename: 'report.pdf', sizeBytes: 6 * 1024 * 1024,
      })).rejects.toThrow(BadRequestException);
    });

    it('getAttachmentUploadUrl accepts an allowed extension within the size cap', async () => {
      const generateKey = jest.fn().mockReturnValue('company-1/issues/project-1/uuid.pdf');
      const getUploadUrl = jest.fn().mockResolvedValue({ uploadUrl: 'https://presigned.example/put', storageKey: 'company-1/issues/project-1/uuid.pdf' });
      const svc = new IssuesService(
        makeProjectOkDb(),
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        { generateKey, getUploadUrl } as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(makeProjectOkDb()),
        projectAccessFromMembers(makeProjectOkDb()),
      );

      const result = await svc.getAttachmentUploadUrl('company-1', 'project-1', { filename: 'report.pdf', sizeBytes: 1024 });

      expect(result).toEqual({ uploadUrl: 'https://presigned.example/put', storageKey: 'company-1/issues/project-1/uuid.pdf' });
    });

    it('addAttachment stores the storage key (not a raw URL) on a new issue_activities row, using the verified size', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('SELECT 1 FROM issues')) {
          return [{ id: 'issue-1' }];
        }
        if (text.includes('INSERT INTO issue_activities')) {
          return [{ id: 'activity-1', attachmentUrl: 'company-1/issues/project-1/uuid.pdf' }];
        }
        return undefined;
      });
      // addAttachment() now goes through withTenant; forward its callback to
      // the same text-keyed query mock.
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      // Real object size (1024) intentionally matches the client-declared
      // sizeBytes below; the point of this test isn't that they differ,
      // it's that the INSERT's persisted value comes from storage, not the DTO
      // (see the next test for the case where they actually diverge).
      const getObjectSize = jest.fn().mockResolvedValue(1024);
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        { getObjectSize } as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await svc.addAttachment('company-1', 'project-1', 'issue-1', 'user-1', {
        storageKey: 'company-1/issues/project-1/uuid.pdf', filename: 'report.pdf', sizeBytes: 1024,
      });

      expect(getObjectSize).toHaveBeenCalledWith('company-1/issues/project-1/uuid.pdf');
      const insertCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      // values = [issueId, companyId, content, storageKey, filename, sizeBytes, userId]
      expect(insertCall!.values).toContain('company-1/issues/project-1/uuid.pdf');
      expect(insertCall!.values).toContain('report.pdf');
      expect(insertCall!.values).toContain(1024);
    });

    it('addAttachment persists the actual storage size, not a client-declared one that understates it', async () => {
      const { query, calls } = makeQuery((text) => {
        if (text.includes('SELECT 1 FROM issues')) return [{ id: 'issue-1' }];
        if (text.includes('INSERT INTO issue_activities')) return [{ id: 'activity-1' }];
        return undefined;
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      // Client declared 1 KB; the object actually sitting in storage is 2 MB.
      const getObjectSize = jest.fn().mockResolvedValue(2 * 1024 * 1024);
      const svc = new IssuesService(
        { query, withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        { getObjectSize } as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ query, withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ query, withTenant } as unknown as DatabaseService),
      );

      await svc.addAttachment('company-1', 'project-1', 'issue-1', 'user-1', {
        storageKey: 'company-1/issues/project-1/uuid.pdf', filename: 'report.pdf', sizeBytes: 1024,
      });

      const insertCall = calls.find(c => c.text.includes('INSERT INTO issue_activities'));
      expect(insertCall!.values).toContain(2 * 1024 * 1024);
      expect(insertCall!.values).not.toContain(1024);
    });

    it('addAttachment rejects and cleans up an attachment whose real size exceeds the 5MB cap', async () => {
      const deleteIfExists = jest.fn().mockResolvedValue(undefined);
      const getObjectSize = jest.fn().mockResolvedValue(6 * 1024 * 1024);
      const db = { withTenant: jest.fn().mockResolvedValue([{ id: 'issue-1' }]) };
      const svc = new IssuesService(
        db as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        { getObjectSize, deleteIfExists } as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db as unknown as DatabaseService),
        projectAccessFromMembers(db as unknown as DatabaseService),
      );

      await expect(svc.addAttachment('company-1', 'project-1', 'issue-1', 'user-1', {
        storageKey: 'company-1/issues/project-1/uuid.pdf', filename: 'report.pdf', sizeBytes: 1024,
      })).rejects.toThrow(BadRequestException);

      expect(deleteIfExists).toHaveBeenCalledWith('company-1/issues/project-1/uuid.pdf');
    });

    it('addAttachment rejects an attachment for an issue that does not exist under this company', async () => {
      const db = { withTenant: jest.fn().mockResolvedValue([]) };
      const getObjectSize = jest.fn();
      const svc = new IssuesService(
        db as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        { getObjectSize } as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db as unknown as DatabaseService),
        projectAccessFromMembers(db as unknown as DatabaseService),
      );

      await expect(svc.addAttachment('company-1', 'project-1', 'someone-elses-issue', 'user-1', {
        storageKey: 'company-1/issues/project-1/uuid.pdf', filename: 'report.pdf', sizeBytes: 1024,
      })).rejects.toThrow(NotFoundException);

      expect(getObjectSize).not.toHaveBeenCalled();
    });

    // Follow-up fix: getActivities() previously returned attachment_url
    // (the raw storage key) as-is, with nothing to turn it into a
    // fetchable link. It now resolves a separate `attachmentReadUrl`
    // field via storage.getReadUrl(), mirroring findOne()'s
    // screenshotStorageKey -> screenshotUrl split.
    describe('getActivities — attachment read URL resolution', () => {
      it('adds attachmentReadUrl for an activity that has an attachment', async () => {
        const withTenant = jest.fn().mockResolvedValue([
          { id: 'activity-1', activityType: 'comment', attachmentUrl: 'company-1/issues/project-1/uuid.pdf', attachmentName: 'report.pdf' },
        ]);
        const getReadUrl = jest.fn().mockResolvedValue('https://presigned.example/read?sig=xyz');
        const svc = new IssuesService(
          { withTenant } as unknown as DatabaseService,
          {} as unknown as AiClientService,
          {} as unknown as NotificationsService,
          { getReadUrl } as unknown as StorageService,
          RiskEntitySync.disabled,
          webhooksStub(),
          new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
          projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
        );

        const result = await svc.getActivities('company-1', 'project-1', 'issue-1');

        expect(getReadUrl).toHaveBeenCalledWith('company-1/issues/project-1/uuid.pdf');
        expect(result[0]).toMatchObject({
          attachmentUrl: 'company-1/issues/project-1/uuid.pdf', // raw storage key, left as-is
          attachmentReadUrl: 'https://presigned.example/read?sig=xyz', // usable link
        });
      });

      it('does not call storage and has no attachmentReadUrl for an activity without an attachment', async () => {
        const withTenant = jest.fn().mockResolvedValue([
          { id: 'activity-2', activityType: 'comment', attachmentUrl: null },
        ]);
        const getReadUrl = jest.fn();
        const svc = new IssuesService(
          { withTenant } as unknown as DatabaseService,
          {} as unknown as AiClientService,
          {} as unknown as NotificationsService,
          { getReadUrl } as unknown as StorageService,
          RiskEntitySync.disabled,
          webhooksStub(),
          new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
          projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
        );

        const result = await svc.getActivities('company-1', 'project-1', 'issue-1');

        expect(getReadUrl).not.toHaveBeenCalled();
        expect(result[0]).toEqual({ id: 'activity-2', activityType: 'comment', attachmentUrl: null });
        expect((result[0] as Record<string, unknown>).attachmentReadUrl).toBeUndefined();
      });
    });
  });

  // H-1 regression (KNOWN_ISSUES_AND_REMEDIATION.md): these five routes
  // used to scope their issue lookup only by company_id, so a user
  // authorized for Project A could read/write Project B's issue
  // sub-resources by supplying Project B's own issueId while calling the
  // route under /projects/:projectA-id/issues/... . assertIssueInProject
  // (added above findOne) closes this; each test below proves both
  // halves: the cross-project call is rejected, and the same call under
  // the resource's real project still succeeds.
  describe('H-1: same-company cross-project access is rejected on sub-resource routes', () => {
    const REAL_PROJECT = 'project-A';
    const OTHER_PROJECT = 'project-B';
    const ISSUE_ID = 'issue-1';

    // Mirrors assertIssueInProject's own query shape: only returns a row
    // when the project id matches the one the issue actually belongs to.
    function makeProjectScopedDb(extra: (text: string) => unknown[] | undefined = () => undefined) {
      const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        if (text.includes('SELECT 1 FROM issues')) {
          return Promise.resolve(values.includes(REAL_PROJECT) ? [{ '?column?': 1 }] : []);
        }
        // assertLinkedResourcesInProject's own capture check (addCapture);
        // same REAL_PROJECT-gated shape as the issues branch above.
        if (text.includes('FROM captures')) {
          return Promise.resolve(values.includes(REAL_PROJECT) ? [{ '?column?': 1 }] : []);
        }
        const extraResult = extra(text);
        if (extraResult) return Promise.resolve(extraResult);
        return Promise.resolve([]);
      });
      const db = { withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query)) } as unknown as DatabaseService;
      return { db, query };
    }

    function makeSvc(db: DatabaseService, storage: Partial<StorageService> = {}) {
      return new IssuesService(
        db,
        {} as unknown as AiClientService,
        { create: jest.fn() } as unknown as NotificationsService,
        storage as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db),
        projectAccessFromMembers(db),
      );
    }

    // Positive case first in each test: ISSUE_ID belongs to
    // REAL_PROJECT (the mock DB only returns a row when the call's
    // projectId argument is REAL_PROJECT), so that call must succeed.
    // Negative case: the identical issueId, requested under OTHER_PROJECT
    // (as if the caller is a member of a different project and is probing
    // or has guessed this issueId), must be rejected.
    it('getActivities: succeeds under the issue\'s real project, rejects the same issueId under another project', async () => {
      const { db } = makeProjectScopedDb();
      const svc = makeSvc(db, { getReadUrl: jest.fn() });

      await expect(svc.getActivities('company-1', REAL_PROJECT, ISSUE_ID)).resolves.toEqual([]);
      await expect(svc.getActivities('company-1', OTHER_PROJECT, ISSUE_ID)).rejects.toThrow(NotFoundException);
    });

    it('addActivity: succeeds under the issue\'s real project, rejects the same issueId under another project', async () => {
      const { db } = makeProjectScopedDb();
      const svc = makeSvc(db);

      // sql mock has no INSERT branch -> resolves to undefined, proving it
      // got past the auth check rather than that anything meaningful came back.
      await expect(svc.addActivity('company-1', REAL_PROJECT, ISSUE_ID, 'user-1', { activityType: 'status_change', fromValue: 'open', toValue: 'in_progress' }))
        .resolves.toBeUndefined();
      await expect(svc.addActivity('company-1', OTHER_PROJECT, ISSUE_ID, 'user-1', { activityType: 'comment', content: 'hi' }))
        .rejects.toThrow(NotFoundException);
    });

    it('getEvidence: succeeds under the issue\'s real project, rejects the same issueId under another project', async () => {
      const { db } = makeProjectScopedDb();
      const svc = makeSvc(db, { resolveUrls: jest.fn().mockResolvedValue(new Map()) });

      await expect(svc.getEvidence('company-1', REAL_PROJECT, ISSUE_ID)).resolves.toEqual([]);
      await expect(svc.getEvidence('company-1', OTHER_PROJECT, ISSUE_ID)).rejects.toThrow(NotFoundException);
    });

    it('addCapture: succeeds under the issue\'s real project, rejects the same issueId under another project', async () => {
      const { db } = makeProjectScopedDb();
      const svc = makeSvc(db);

      await expect(svc.addCapture('company-1', REAL_PROJECT, ISSUE_ID, 'user-1', 'capture-1')).resolves.toBeUndefined();
      await expect(svc.addCapture('company-1', OTHER_PROJECT, ISSUE_ID, 'user-1', 'capture-1')).rejects.toThrow(NotFoundException);
    });

    // H-1 follow-up: the issue itself can be in the right project while the
    // *capture* being attached as evidence belongs to a different one in
    // the same company; a parent-only check (the test above) doesn't
    // cover this case.
    it('addCapture: rejects a same-company capture that belongs to a different project, and writes no link', async () => {
      const insertSpy = jest.fn();
      const query = jest.fn((strings: TemplateStringsArray) => {
        const text = strings.join('?');
        if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ '?column?': 1 }]);
        if (text.includes('FROM captures')) return Promise.resolve([]); // capture exists, but not in this project
        if (text.includes('INSERT INTO issue_captures')) { insertSpy(); return Promise.resolve([{ id: 'link-1' }]); }
        return Promise.resolve([]);
      });
      const db = { withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query)) } as unknown as DatabaseService;
      const svc = makeSvc(db);

      await expect(svc.addCapture('company-1', REAL_PROJECT, ISSUE_ID, 'user-1', 'capture-from-other-project')).rejects.toThrow(NotFoundException);
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it('addAttachment: succeeds under the issue\'s real project, rejects the same issueId under another project', async () => {
      const { db } = makeProjectScopedDb((text) => (text.includes('INSERT INTO issue_activities') ? [{ id: 'activity-1' }] : undefined));
      const svc = makeSvc(db, { getObjectSize: jest.fn().mockResolvedValue(1024) });
      const dto = { storageKey: 'company-1/issues/project-A/uuid.pdf', filename: 'report.pdf', sizeBytes: 1024 };

      await expect(svc.addAttachment('company-1', REAL_PROJECT, ISSUE_ID, 'user-1', dto)).resolves.toBeDefined();
      await expect(svc.addAttachment('company-1', OTHER_PROJECT, ISSUE_ID, 'user-1', dto)).rejects.toThrow(NotFoundException);
    });
  });

  describe('addActivity -- notifying the assignee on a plain comment', () => {
    function makeService(existingIssue: Record<string, unknown>) {
      const calls: Array<{ text: string; values: unknown[] }> = [];
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        calls.push({ text, values });
        if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ '?column?': 1 }]); // assertIssueInProject's ownership check
        if (text.includes('INSERT INTO issue_activities')) return Promise.resolve([{ id: 'activity-1', content: 'Following up' }]);
        if (text.includes('UPDATE issues SET updated_at')) return Promise.resolve([]);
        if (text.includes('SELECT project_id, assigned_to, issue_number, title FROM issues')) return Promise.resolve([existingIssue]);
        return Promise.resolve([]);
      });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const notifications = { create: jest.fn() };
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        notifications as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );
      return { svc, calls, notifications };
    }

    it('notifies the current assignee when someone else comments', async () => {
      const { svc, notifications } = makeService({
        projectId: 'project-1', assignedTo: 'user-assignee', issueNumber: 'A-1', title: 'Leak',
      });

      await svc.addActivity('company-1', 'project-1', 'issue-1', 'user-commenter', { activityType: 'comment', content: 'Following up' });

      expect(notifications.create).toHaveBeenCalledWith('company-1', expect.objectContaining({
        userId: 'user-assignee', type: 'issue_comment', resourceType: 'issue', resourceId: 'issue-1',
      }));
    });

    it('does not notify when the assignee comments on their own issue', async () => {
      const { svc, notifications } = makeService({
        projectId: 'project-1', assignedTo: 'user-assignee', issueNumber: 'A-1', title: 'Leak',
      });

      await svc.addActivity('company-1', 'project-1', 'issue-1', 'user-assignee', { activityType: 'comment', content: 'On it' });

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('does not notify when the issue is unassigned', async () => {
      const { svc, notifications } = makeService({
        projectId: 'project-1', assignedTo: null, issueNumber: 'A-1', title: 'Leak',
      });

      await svc.addActivity('company-1', 'project-1', 'issue-1', 'user-commenter', { activityType: 'comment', content: 'Anyone?' });

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('does not look up the issue or notify for non-comment activity types', async () => {
      const { svc, calls, notifications } = makeService({ projectId: 'project-1', assignedTo: 'user-assignee' });

      await svc.addActivity('company-1', 'project-1', 'issue-1', 'user-1', { activityType: 'status_change', fromValue: 'open', toValue: 'closed' });

      expect(notifications.create).not.toHaveBeenCalled();
      expect(calls.some((c) => c.text.includes('SELECT project_id, assigned_to, issue_number, title FROM issues'))).toBe(false);
    });
  });

  describe('scheduleReminder', () => {
    function makeService(issueRow: Record<string, unknown>) {
      const db = { withTenant: jest.fn() };
      const svc = new IssuesService(
        db as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService(db as unknown as DatabaseService),
        projectAccessFromMembers(db as unknown as DatabaseService),
      );
      jest.spyOn(svc, 'findOne').mockResolvedValue(issueRow as never);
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
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      const result = await svc.listPendingReminders('company-1', 'project-1', 'issue-1');
      expect(result).toEqual(rows);
    });

    it('throws NotFoundException when cancelling a reminder that does not exist or was already sent', async () => {
      const sql = jest.fn().mockResolvedValue({ count: 0 });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      await expect(svc.cancelScheduledReminder('company-1', 'project-1', 'issue-1', 'reminder-1')).rejects.toThrow(NotFoundException);
    });

    it('succeeds when a pending reminder is cancelled', async () => {
      const sql = jest.fn().mockResolvedValue({ count: 1 });
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(sql));
      const svc = new IssuesService(
        { withTenant } as unknown as DatabaseService,
        {} as unknown as AiClientService,
        {} as unknown as NotificationsService,
        {} as unknown as StorageService,
        RiskEntitySync.disabled,
        webhooksStub(),
        new ProjectAuthorizationService({ withTenant } as unknown as DatabaseService),
        projectAccessFromMembers({ withTenant } as unknown as DatabaseService),
      );

      await expect(svc.cancelScheduledReminder('company-1', 'project-1', 'issue-1', 'reminder-1')).resolves.toEqual({ message: 'Scheduled reminder cancelled.' });
    });
  });
});

// H-1 follow-up: create()/update() accept several optional cross-resource
// references (building/level/location/element/capture/drawing) that were
// never checked against this project; a user authorized for Project A
// could attach Project B's building/level/location/element/capture/drawing
// to an issue in Project A by supplying its id, and findOne() would then
// display that other project's names/IFC metadata on an issue the
// Project-A user can see.
describe('IssuesService create/update cross-resource project-scoping (H-1)', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';
  const issueId = 'issue-1';

  function makeSvc(query: jest.Mock) {
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
    const db = { withTenant };
    return new IssuesService(
      db as unknown as DatabaseService,
      { ingestIssue: jest.fn() } as unknown as AiClientService,
      { create: jest.fn() } as unknown as NotificationsService,
      {} as unknown as StorageService,
      RiskEntitySync.disabled,
      webhooksStub(),
      new ProjectAuthorizationService(db as unknown as DatabaseService),
      projectAccessFromMembers(db as unknown as DatabaseService),
    );
  }

  it('create: rejects a same-company elementId that belongs to a different project, and writes no issue', async () => {
    const insertSpy = jest.fn();
    const query = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FROM projects')) return Promise.resolve([{ id: projectId }]); // assertProjectBelongsToCompany
      if (text.includes('FROM bim_elements')) return Promise.resolve([]); // element exists, but not in this project
      if (text.includes('INSERT INTO issues')) { insertSpy(); return Promise.resolve([{ id: 'issue-new' }]); }
      return Promise.resolve([]);
    });
    const svc = makeSvc(query);

    await expect(svc.create(companyId, projectId, 'user-1', {
      issueType: 'defect', title: 'Title', discipline: 'MEP', deadline: '2026-12-01',
      elementId: 'element-from-other-project',
    } as CreateIssueDto)).rejects.toThrow(NotFoundException);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it('create: accepts an elementId that really is in this project', async () => {
    const query = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FROM projects')) return Promise.resolve([{ id: projectId }]);
      if (text.includes('FROM bim_elements')) return Promise.resolve([{ '?column?': 1 }]);
      if (text.includes('SELECT code FROM projects')) return Promise.resolve([{ code: 'PRJ' }]);
      if (text.includes('SELECT COUNT')) return Promise.resolve([{ n: '0' }]);
      if (text.includes('INSERT INTO issues')) return Promise.resolve([{ id: 'issue-new', issueNumber: 'PRJ-MEP-0001' }]);
      if (text.includes('SELECT 1 FROM issues')) return Promise.resolve([{ '?column?': 1 }]); // assertIssueInProject, inside addActivity()
      if (text.includes('INSERT INTO issue_activities')) return Promise.resolve([{ id: 'activity-1' }]);
      return Promise.resolve([]);
    });
    const svc = makeSvc(query);

    const result = await svc.create(companyId, projectId, 'user-1', {
      issueType: 'defect', title: 'Title', discipline: 'MEP', deadline: '2026-12-01',
      elementId: 'element-1',
    } as CreateIssueDto);
    expect(result).toEqual(expect.objectContaining({ id: 'issue-new' }));
  });

  it('update: rejects a same-company locationId that belongs to a different project, and writes no update', async () => {
    const updateSpy = jest.fn();
    const query = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('SELECT i.*') || text.includes('FROM issues i')) {
        return Promise.resolve([{ id: issueId, projectId, companyId, status: 'open' }]); // findOne()
      }
      if (text.includes('FROM locations')) return Promise.resolve([]); // location exists, but not in this project
      if (text.includes('UPDATE issues')) { updateSpy(); return Promise.resolve([{ id: issueId }]); }
      return Promise.resolve([]);
    });
    const svc = makeSvc(query);

    await expect(svc.update(companyId, projectId, issueId, 'user-1', {
      locationId: 'location-from-other-project',
    })).rejects.toThrow(NotFoundException);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});
