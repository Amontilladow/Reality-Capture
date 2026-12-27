import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { insertedColumns, updatedColumns } from '../../test-utils/sql-columns';
import { RfisService } from './rfis.service';
import { RfiAttachmentsService } from './rfi-attachments.service';
import { RfiCommentsService } from './rfi-comments.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { StorageService } from '../storage/storage.service';
import type { RiskService } from '../risk/risk.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import type { CreateRfiDto } from './dto/create-rfi.dto';
import type { UpdateRfiDto } from './dto/update-rfi.dto';

// Generic tagged-template mock for this.db.withTenant's `sql` callback;
// records every call (reconstructed text + interpolated values) and lets
// each test supply a responder keyed off substrings of the query text.
// Mirrors issues.service.spec.ts's own makeQuery/withTenant convention
// exactly (see describe('forward')/describe('forceStatus') there):
// RfisService never calls this.db.query() directly, only this.db.withTenant(),
// so a single shared query mock forwarded through withTenant covers every
// method under test here.
function makeQuery(responder: (text: string, values: unknown[]) => unknown[] | undefined) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    calls.push({ text, values });
    return Promise.resolve(responder(text, values) ?? []);
  });
  return { query: query as unknown as DatabaseService['query'], calls };
}

function makeService(responder: (text: string, values: unknown[]) => unknown[] | undefined, risk?: { removeEntityNode?: jest.Mock; recalculateForEntity?: jest.Mock }) {
  const { query, calls } = makeQuery(responder);
  const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
  // paginate() is plain synchronous JS, not a DB call; stub it with the
  // same shape DatabaseService.paginate returns.
  const paginate = jest.fn((rows: unknown[], page: number, perPage: number) => ({
    data: rows, total: rows.length, page, perPage, totalPages: Math.ceil(rows.length / perPage) || 1,
  }));
  const db = { withTenant, paginate };
  const notifications = { create: jest.fn() };
  // A real ProjectAuthorizationService wrapping the same mock db; its own
  // queries (project_members role lookup, project_permission_grants lookup)
  // are the exact same two queries canManageRfiReview() used to run inline,
  // so they're still intercepted transparently by each test's own
  // substring-matching `responder`, same as before this was extracted out.
  const projectAuth = new ProjectAuthorizationService(db as unknown as DatabaseService);
  const svc = new RfisService(
    db as unknown as DatabaseService,
    notifications as unknown as NotificationsService,
    projectAuth,
    risk ? new RiskEntitySync(risk as unknown as RiskService) : RiskEntitySync.disabled,
  );
  return { svc, calls, notifications, db };
}

describe('RfisService', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';
  const rfiId = 'rfi-1';

  // ══════════════════════════════════════════════════════════════════════
  // Numbering + create()
  // ══════════════════════════════════════════════════════════════════════
  describe('create', () => {
    function makeCreateService(existingCountForDiscipline: number) {
      return makeService((text) => {
        if (text.includes('SELECT code, org_code FROM projects')) {
          return [{ code: 'p162', orgCode: 'csc' }];
        }
        if (text.includes('SELECT COUNT(*) AS n FROM rfis WHERE project_id')) {
          return [{ n: String(existingCountForDiscipline) }];
        }
        if (text.includes('INSERT INTO rfis')) {
          return [{
            id: 'rfi-new', rfiNumber: 'P162-CSC-RFI-STR-0186', subject: 'Test subject',
            status: 'open', discipline: 'structural',
          }];
        }
        return undefined;
      });
    }

    it('formats the RFI number as {ProjectCode}-{OrgCode}-RFI-{DisciplineCode}-{seq}, zero-padded to 4 digits', async () => {
      const { svc, calls } = makeCreateService(185);

      await svc.create(companyId, projectId, 'user-1', {
        subject: 'Beam clash at gridline C4',
        question: 'Please confirm the correct beam depth.',
        discipline: 'structural',
      } as CreateRfiDto);

      const insertCall = calls.find((c) => c.text.includes('INSERT INTO rfis'));
      expect(insertCall).toBeDefined();
      expect(insertedColumns(insertCall!).rfi_number).toBe('P162-CSC-RFI-STR-0186');
    });

    it("defaults status to 'open' when the dto doesn't set initialStatus", async () => {
      const { svc, calls } = makeCreateService(0);

      const result = await svc.create(companyId, projectId, 'user-1', {
        subject: 'Beam clash at gridline C4',
        question: 'Please confirm the correct beam depth.',
        discipline: 'structural',
      } as CreateRfiDto);

      const insertCall = calls.find((c) => c.text.includes('INSERT INTO rfis'));
      // status is a bound parameter (dto.initialStatus ?? 'open'); see the
      // Upload-RFI quick-create path in RfisService.create().
      expect(insertedColumns(insertCall!).status).toBe('open');
      expect(result.status).toBe('open');
    });

    it('derives the *Level column from a legacy boolean when only the boolean is provided, keeping both in sync', async () => {
      const { svc, calls } = makeCreateService(0);

      await svc.create(companyId, projectId, 'user-1', {
        subject: 'Beam clash at gridline C4',
        question: 'Please confirm the correct beam depth.',
        discipline: 'structural',
        costImpact: true,
        timeImpact: false,
      } as CreateRfiDto);

      const insertCall = calls.find((c) => c.text.includes('INSERT INTO rfis'));
      expect(insertedColumns(insertCall!).cost_impact).toBe(true);   // cost_impact (bool)
      expect(insertedColumns(insertCall!).cost_impact_level).toBe('yes'); // cost_impact_level (derived)
      expect(insertedColumns(insertCall!).time_impact).toBe(false);  // time_impact (bool)
      expect(insertedColumns(insertCall!).time_impact_level).toBe('no');  // time_impact_level (derived)
    });

    it('derives the legacy boolean from the *Level column when only the level is provided, keeping both in sync', async () => {
      const { svc, calls } = makeCreateService(0);

      await svc.create(companyId, projectId, 'user-1', {
        subject: 'Beam clash at gridline C4',
        question: 'Please confirm the correct beam depth.',
        discipline: 'structural',
        costImpactLevel: 'potential',
        timeImpactLevel: 'yes',
      } as CreateRfiDto);

      const insertCall = calls.find((c) => c.text.includes('INSERT INTO rfis'));
      expect(insertedColumns(insertCall!).cost_impact_level).toBe('potential'); // cost_impact_level
      expect(insertedColumns(insertCall!).cost_impact).toBe(false);         // cost_impact bool ('potential' !== 'yes')
      expect(insertedColumns(insertCall!).time_impact_level).toBe('yes');        // time_impact_level
      expect(insertedColumns(insertCall!).time_impact).toBe(true);          // time_impact bool
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // findAll: new filter params
  // ══════════════════════════════════════════════════════════════════════
  describe('findAll', () => {
    function findAllRows() {
      return [{ id: 'rfi-1', subject: 'A', fullCount: '1' }];
    }

    it('resolves without throwing when discipline is set', async () => {
      const { svc } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));
      await expect(svc.findAll(companyId, projectId, { discipline: 'structural' })).resolves.toBeDefined();
    });

    it('resolves without throwing when costImpactLevel is set', async () => {
      const { svc } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));
      await expect(svc.findAll(companyId, projectId, { costImpactLevel: 'potential' })).resolves.toBeDefined();
    });

    it('resolves without throwing when timeImpactLevel is set', async () => {
      const { svc } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));
      await expect(svc.findAll(companyId, projectId, { timeImpactLevel: 'tbd' })).resolves.toBeDefined();
    });

    it('resolves without throwing when assignedTo is set', async () => {
      const { svc } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));
      await expect(svc.findAll(companyId, projectId, { assignedTo: 'user-9' })).resolves.toBeDefined();
    });

    it('resolves without throwing when dateFrom/dateTo are set', async () => {
      const { svc } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));
      await expect(svc.findAll(companyId, projectId, {
        dateFrom: '2026-01-01T00:00:00.000Z', dateTo: '2026-12-31T23:59:59.000Z',
      })).resolves.toBeDefined();
    });

    it('passes every new filter value into the query args, not just accepting them silently', async () => {
      const { svc, calls } = makeService((text) => (text.includes('FROM rfis r') ? findAllRows() : undefined));

      await svc.findAll(companyId, projectId, {
        discipline: 'structural', costImpactLevel: 'yes', timeImpactLevel: 'tbd',
        assignedTo: 'user-9', dateFrom: '2026-01-01T00:00:00.000Z', dateTo: '2026-12-31T23:59:59.000Z',
      });

      const listCall = calls.find((c) => c.text.includes('FROM rfis r'));
      expect(listCall).toBeDefined();
      expect(listCall!.values).toContain('structural');
      expect(listCall!.values).toContain('yes');
      expect(listCall!.values).toContain('tbd');
      expect(listCall!.values).toContain('user-9');
      expect(listCall!.values).toContain('2026-01-01T00:00:00.000Z');
      expect(listCall!.values).toContain('2026-12-31T23:59:59.000Z');
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Subcontractor cross-company isolation (owner's RBAC sprint, "critical");
  // one subcontractor account must never read another's RFIs, even on the
  // same project. findAll()/getSummary() narrow to viewer-owned rows when
  // the viewer is themselves a subcontractor project member; a
  // non-subcontractor viewer (any company role) is completely unaffected.
  // ══════════════════════════════════════════════════════════════════════
  describe('subcontractor isolation', () => {
    it('findAll: a non-subcontractor viewer is not isolated at all -- no viewerId check query, full results pass through', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'document_controller' }];
        if (text.includes('FROM rfis r')) return [{ id: 'rfi-1', fullCount: '1' }];
        return undefined;
      });
      await svc.findAll(companyId, projectId, {}, 'viewer-1');
      const listCall = calls.find((c) => c.text.includes('FROM rfis r'));
      // isolateToViewer resolves false: the clause is present but inert
      // (its OR branch never excludes a row with a non-matching created_by).
      expect(listCall!.values).toContain(false);
    });

    it('findAll: a subcontractor viewer gets created_by scoped into the query as true + their own id', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'subcontractor' }];
        if (text.includes('FROM rfis r')) return [{ id: 'rfi-1', fullCount: '1' }];
        return undefined;
      });
      await svc.findAll(companyId, projectId, {}, 'sub-user-1');
      const listCall = calls.find((c) => c.text.includes('FROM rfis r'));
      expect(listCall!.values).toContain(true);
      expect(listCall!.values).toContain('sub-user-1');
    });

    it('getSummary: a subcontractor viewer gets the same created_by isolation applied to the count query', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'subcontractor' }];
        if (text.includes('FROM rfis')) return [{ total: '1', open: '1', answered: '0', overdue: '0' }];
        return undefined;
      });
      await svc.getSummary(companyId, projectId, 'subcontractor', 'sub-user-1');
      const summaryCall = calls.find((c) => c.text.includes('COUNT(*) AS total'));
      expect(summaryCall!.values).toContain(true);
      expect(summaryCall!.values).toContain('sub-user-1');
    });

    it('findOne: a subcontractor viewer gets 404 (not 403) reading another subcontractor-raised RFI they did not create', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'subcontractor' }];
        if (text.includes('FROM rfis r')) {
          return [{ id: 'rfi-1', raisedByOrganizationSlot: 'subcontractor', createdBy: 'other-sub-user' }];
        }
        return undefined;
      });
      await expect(svc.findOne(companyId, projectId, 'rfi-1', 'sub-user-1')).rejects.toThrow('RFI rfi-1 not found.');
    });

    it('findOne: a subcontractor viewer CAN read their own subcontractor-raised RFI', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'subcontractor' }];
        if (text.includes('FROM rfis r')) {
          return [{ id: 'rfi-1', raisedByOrganizationSlot: 'subcontractor', createdBy: 'sub-user-1' }];
        }
        return undefined;
      });
      await expect(svc.findOne(companyId, projectId, 'rfi-1', 'sub-user-1')).resolves.toMatchObject({ id: 'rfi-1' });
    });

    it('findOne: a subcontractor viewer CAN still read a main-contractor-raised RFI (window 1, read-only, unaffected)', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'subcontractor' }];
        if (text.includes('FROM rfis r')) {
          return [{ id: 'rfi-2', raisedByOrganizationSlot: 'main_contractor', createdBy: 'main-contractor-user' }];
        }
        return undefined;
      });
      await expect(svc.findOne(companyId, projectId, 'rfi-2', 'sub-user-1')).resolves.toMatchObject({ id: 'rfi-2' });
    });

    it('findOne: an internal (non-subcontractor) viewer reads any RFI regardless of who raised it', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('SELECT role FROM project_members')) return [{ role: 'document_controller' }];
        if (text.includes('FROM rfis r')) {
          return [{ id: 'rfi-1', raisedByOrganizationSlot: 'subcontractor', createdBy: 'some-sub-user' }];
        }
        return undefined;
      });
      await expect(svc.findOne(companyId, projectId, 'rfi-1', 'internal-user-1')).resolves.toMatchObject({ id: 'rfi-1' });
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // submit(): draft -> submitted
  // ══════════════════════════════════════════════════════════════════════
  describe('submit', () => {
    it("the creator, with no permission grant at all, can submit their own draft RFI", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-1', status: 'draft', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('query_stamp IS NOT NULL')) {
          return [{ n: '0' }];
        }
        if (text.includes('query_stamp = ')) {
          return [{ id: rfiId, status: 'submitted', queryStamp: 'P1-ORG-RFI-CIV-0001-Q-001', assignedTo: null }];
        }
        return undefined;
      });

      const result = await svc.submit(companyId, projectId, rfiId, 'user-1', 'member' as CompanyRole);

      expect(result.status).toBe('submitted');
      expect(result.queryStamp).toBe('P1-ORG-RFI-CIV-0001-Q-001');

      const updateCall = calls.find((c) => c.text.includes('query_stamp = '));
      expect(updatedColumns(updateCall!).query_stamp).toBe('P1-ORG-RFI-CIV-0001-Q-001');

      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(auditCall).toBeDefined();
      expect(insertedColumns(auditCall!).action).toBe('rfi.submitted');

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('a non-creator with no grant, no project_lead role, and no super_admin role is rejected with ForbiddenException', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'draft', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        if (text.includes('SELECT role FROM project_members')) {
          return [{ role: 'member' }];
        }
        if (text.includes('SELECT id FROM project_permission_grants')) {
          return [];
        }
        return undefined;
      });

      await expect(svc.submit(companyId, projectId, rfiId, 'user-other', 'member' as CompanyRole)).rejects.toThrow(ForbiddenException);
    });

    it("throws BadRequestException when called on a non-'draft' RFI, even for the creator", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-1', status: 'submitted', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(svc.submit(companyId, projectId, rfiId, 'user-1', 'member' as CompanyRole)).rejects.toThrow(BadRequestException);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // requestClarification()
  // ══════════════════════════════════════════════════════════════════════
  describe('requestClarification', () => {
    it("moves a 'submitted' RFI to 'awaiting_clarification' and writes the audit row", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'submitted', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes("awaiting_clarification")) {
          return [{ id: rfiId, status: 'awaiting_clarification' }];
        }
        return undefined;
      });

      const result = await svc.requestClarification(companyId, projectId, rfiId, 'user-reviewer', { reason: 'Need more info' });

      expect(result.status).toBe('awaiting_clarification');
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe('rfi.clarification_requested');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_clarification_requested' }));
    });

    it("throws BadRequestException from a terminal status such as 'closed'", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(
        svc.requestClarification(companyId, projectId, rfiId, 'user-reviewer', { reason: 'Need more info' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // respond()
  // ══════════════════════════════════════════════════════════════════════
  describe('respond', () => {
    it("moves an 'awaiting_clarification' RFI to 'responded' and writes TWO distinct audit rows", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'awaiting_clarification', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('answer_stamp IS NOT NULL')) {
          return [{ n: '0' }];
        }
        if (text.includes('answer_stamp = ')) {
          return [{ id: rfiId, status: 'responded', answerStamp: 'P1-ORG-RFI-CIV-0001-A-001', answer: 'Use 450mm depth', assignedTo: null }];
        }
        return undefined;
      });

      const result = await svc.respond(companyId, projectId, rfiId, 'user-reviewer', { answer: 'Use 450mm depth' });

      expect(result.status).toBe('responded');
      expect(result.answerStamp).toBe('P1-ORG-RFI-CIV-0001-A-001');

      const auditCalls = calls.filter((c) => c.text.includes('INSERT INTO audit_log'));
      expect(auditCalls).toHaveLength(2);
      expect(insertedColumns(auditCalls[0]).action).toBe('rfi.response_submitted');
      expect(insertedColumns(auditCalls[1]).action).toBe('rfi.answer_stamp_generated');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_responded' }));
    });

    it("throws BadRequestException from a terminal status such as 'closed'", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(svc.respond(companyId, projectId, rfiId, 'user-reviewer', { answer: 'Use 450mm depth' })).rejects.toThrow(BadRequestException);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // close()
  // ══════════════════════════════════════════════════════════════════════
  describe('close', () => {
    it("closes a 'responded' RFI and writes the 'rfi.closed' audit row", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      const result = await svc.close(companyId, projectId, rfiId, 'user-reviewer');

      expect(result.status).toBe('closed');
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe('rfi.closed');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_closed' }));
    });

    it('throws BadRequestException when the RFI is already in a terminal status', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(svc.close(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(BadRequestException);
    });

    // Owner's org-category RBAC sprint: "Engineering Manager may act at any
    // stage... never that a later stage can be performed before the stages
    // that must precede it." OrgCategoryPermissionService/CategoryActionGuard
    // only decide whether the ROUTE may be called at all (and bypass
    // unconditionally for engineering_manager): close()'s own status
    // precondition below is enforced entirely inside the service method,
    // which has no role/category parameter whatsoever to special-case. The
    // same terminal-status rejection above therefore applies identically no
    // matter who calls it, Engineering Manager included; there is no code
    // path by which a role could skip it.
    it('no caller, including Engineering Manager, can close an already-closed RFI -- the status check has no role to special-case', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'void', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });
      // close() takes no companyRole/category argument; an Engineering
      // Manager calling it hits the exact same code path as anyone else.
      await expect(svc.close(companyId, projectId, rfiId, 'engineering-manager-user')).rejects.toThrow(BadRequestException);
    });

    it('stamps closed_by/closed_at and the chosen organizationSlot -- the fields that have existed since migration 001 but were never written to before this', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed', closedBy: 'user-reviewer', closedAsOrganizationSlot: 'ldc' }];
        }
        return undefined;
      });

      await svc.close(companyId, projectId, rfiId, 'user-reviewer', 'ldc');

      const updateCall = calls.find((c) => c.text.includes('closed_at'));
      expect(updatedColumns(updateCall!).closed_by).toBe('user-reviewer');
      expect(updatedColumns(updateCall!).closed_as_organization_slot).toBe('ldc');
      expect(updatedColumns(updateCall!).closed_by_external_email).toBeNull();
    });

    it('records the external actor email instead when closed through the external front door', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      await svc.close(companyId, projectId, rfiId, 'system-user-1', 'pmc', { recipientEmail: 'consultant@example.com', organizationSlot: 'pmc' });

      const updateCall = calls.find((c) => c.text.includes('closed_at'));
      expect(updatedColumns(updateCall!).closed_as_organization_slot).toBe('pmc');
      expect(updatedColumns(updateCall!).closed_by_external_email).toBe('consultant@example.com');
    });

    it('leaves organizationSlot/externalActor null when the caller supplies neither -- the historical/backward-compatible case', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      await svc.close(companyId, projectId, rfiId, 'user-reviewer');

      const updateCall = calls.find((c) => c.text.includes('closed_at'));
      expect(updatedColumns(updateCall!).closed_as_organization_slot).toBeNull();
      expect(updatedColumns(updateCall!).closed_by_external_email).toBeNull();
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // reopen(): the owner's rule, "RFI must be closed, can never be reopened".
  // The method stays only to answer an old client with a clear 409; it never
  // writes, audits or notifies.
  // ══════════════════════════════════════════════════════════════════════
  describe('reopen', () => {
    it("refuses a 'closed' RFI with 409 Conflict and changes nothing", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        return undefined;
      });

      await expect(svc.reopen(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(ConflictException);
      await expect(svc.reopen(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(/can never be reopened/);
      expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
      expect(calls.some((c) => c.text.includes('INSERT INTO audit_log'))).toBe(false);
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('refuses every other status the same way, so no status is a back door', async () => {
      for (const status of ['responded', 'void', 'open', 'under_review']) {
        const { svc, calls } = makeService((text) => {
          if (text.includes('FROM rfis r')) {
            return [{ id: rfiId, createdBy: 'user-owner', status, rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
          }
          return undefined;
        });
        await expect(svc.reopen(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(ConflictException);
        expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
      }
    });

    it('still answers 404 for an RFI that is not in this project', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.reopen(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(NotFoundException);
    });

    // Every other door that writes rfis.status refuses a closed RFI, so none of
    // them can stand in for reopen. (close() itself is covered in its own
    // describe above; external respond/review call these same methods.)
    it('no workflow transition moves a closed RFI to any other status', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-1', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });
      await expect(svc.submit(companyId, projectId, rfiId, 'user-1', 'member' as CompanyRole)).rejects.toThrow(BadRequestException);
      await expect(svc.requestClarification(companyId, projectId, rfiId, 'user-1', { reason: 'r' })).rejects.toThrow(BadRequestException);
      await expect(svc.respond(companyId, projectId, rfiId, 'user-1', { answer: 'a' })).rejects.toThrow(BadRequestException);
      await expect(svc.submitForReview(companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
      await expect(svc.decideReview(companyId, projectId, rfiId, 'user-1', { decision: 'rejected', comment: 'c' })).rejects.toThrow(BadRequestException);
      await expect(svc.close(companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status: 'open' } as unknown as UpdateRfiDto)).rejects.toThrow(BadRequestException);
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status: 'void' } as UpdateRfiDto)).rejects.toThrow(ConflictException);
      expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // update(): the general field edit never changes the status, so it can't
  // close an RFI around close() or move a closed RFI back to open.
  // ══════════════════════════════════════════════════════════════════════
  describe('update', () => {
    const closedRow = { id: rfiId, createdBy: 'user-owner', status: 'closed', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' };

    it.each(['open', 'answered', 'closed', 'responded', ''])("refuses a body that sets status '%s' with 400 and writes nothing", async (status: string) => {
      const { svc, calls } = makeService((text) => (text.includes('FROM rfis r') ? [closedRow] : undefined));
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status } as UpdateRfiDto)).rejects.toThrow(BadRequestException);
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status } as UpdateRfiDto)).rejects.toThrow(/status can't be changed by editing/);
      expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
    });

    it('refuses a status even when it equals the current one (clients never send it)', async () => {
      const { svc, calls } = makeService((text) => (text.includes('FROM rfis r') ? [closedRow] : undefined));
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status: 'closed', subject: 'New' } as unknown as UpdateRfiDto)).rejects.toThrow(BadRequestException);
      expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
    });

    it('still edits the other fields of a closed RFI, and the UPDATE has no status column at all', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) return [closedRow];
        if (text.includes('UPDATE rfis SET')) return [{ ...closedRow, subject: 'New subject' }];
        return undefined;
      });

      const result = await svc.update(companyId, projectId, rfiId, 'user-1', { subject: 'New subject' } as UpdateRfiDto);

      expect(result.status).toBe('closed');
      const updateCall = calls.find((c) => c.text.includes('UPDATE rfis SET'));
      expect(updateCall!.text).toMatch(/status\s*=\s*CASE WHEN (\?|\$\d+) THEN 'void' ELSE status END/);
      expect(updateCall!.text).not.toMatch(/status\s*=\s*COALESCE/);
      expect(updateCall!.values).not.toContain(true);
      expect(updateCall!.text).not.toMatch(/answered_(at|by)\s*=/);
      expect(updateCall!.values).toContain('New subject');
    });

    it('voids an RFI that is not closed, one way', async () => {
      const openRow = { ...closedRow, status: 'submitted' };
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) return [openRow];
        if (text.includes('UPDATE rfis SET')) return [{ ...openRow, status: 'void' }];
        return undefined;
      });
      const result = await svc.update(companyId, projectId, rfiId, 'user-1', { status: 'void' } as UpdateRfiDto);
      expect(result.status).toBe('void');
      const updateCall = calls.find((c) => c.text.includes('UPDATE rfis SET'));
      expect(updateCall!.values).toContain(true);
    });

    it('refuses to void a closed RFI with 409 and writes nothing', async () => {
      const { svc, calls } = makeService((text) => (text.includes('FROM rfis r') ? [closedRow] : undefined));
      await expect(svc.update(companyId, projectId, rfiId, 'user-1', { status: 'void' } as UpdateRfiDto)).rejects.toThrow(ConflictException);
      expect(calls.some((c) => c.text.includes('UPDATE rfis'))).toBe(false);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // submitForReview(): new: the previously-missing "PMC/client reviews
  // the answer" transition into 'under_review'.
  // ══════════════════════════════════════════════════════════════════════
  describe('submitForReview', () => {
    it("moves a 'responded' RFI to 'under_review' and writes the 'rfi.review_submitted' audit row", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes("UPDATE rfis SET status = 'under_review'")) {
          return [{ id: rfiId, status: 'under_review' }];
        }
        return undefined;
      });

      const result = await svc.submitForReview(companyId, projectId, rfiId, 'user-reviewer');

      expect(result.status).toBe('under_review');
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe('rfi.review_submitted');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_review_submitted' }));
    });

    it("also accepts the legacy 'answered' status, workflow-equivalent to 'responded'", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'answered', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes("UPDATE rfis SET status = 'under_review'")) {
          return [{ id: rfiId, status: 'under_review' }];
        }
        return undefined;
      });

      await expect(svc.submitForReview(companyId, projectId, rfiId, 'user-reviewer')).resolves.toMatchObject({ status: 'under_review' });
    });

    it("throws BadRequestException from a non-responded status such as 'submitted'", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'submitted', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(svc.submitForReview(companyId, projectId, rfiId, 'user-reviewer')).rejects.toThrow(BadRequestException);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // decideReview(): new: approve closes the RFI, reject sends it back to
  // 'awaiting_clarification' (see the service's own comment for why).
  // ══════════════════════════════════════════════════════════════════════
  describe('decideReview', () => {
    it("approves an 'under_review' RFI, moving it to 'closed' and writing 'rfi.review_approved'", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'under_review', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      const result = await svc.decideReview(companyId, projectId, rfiId, 'user-reviewer', { decision: 'approved' });

      expect(result.status).toBe('closed');
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe('rfi.review_approved');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_review_approved' }));
    });

    it("rejects an 'under_review' RFI, moving it to 'awaiting_clarification' and recording the comment in audit metadata", async () => {
      const { svc, calls, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'under_review', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'awaiting_clarification' }];
        }
        return undefined;
      });

      const result = await svc.decideReview(companyId, projectId, rfiId, 'user-reviewer', { decision: 'rejected', comment: 'Depth still unclear' });

      expect(result.status).toBe('awaiting_clarification');
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe('rfi.review_rejected');
      expect(insertedColumns(auditCall!).metadata).toContain('Depth still unclear');
      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ type: 'rfi_review_rejected' }));
    });

    it("throws BadRequestException when called on anything other than 'under_review'", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'responded', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj' }];
        }
        return undefined;
      });

      await expect(
        svc.decideReview(companyId, projectId, rfiId, 'user-reviewer', { decision: 'approved' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('stamps closed_by/closed_as_organization_slot on approval, the same attribution close() writes', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'under_review', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      await svc.decideReview(companyId, projectId, rfiId, 'user-reviewer', { decision: 'approved', organizationSlot: 'client' });

      const updateCall = calls.find((c) => c.text.includes('closed_at'));
      expect(updatedColumns(updateCall!).closed_by).toBe('user-reviewer');
      expect(updatedColumns(updateCall!).closed_as_organization_slot).toBe('client');
      expect(updatedColumns(updateCall!).closed_by_external_email).toBeNull();
    });

    it("never trusts the external caller's own dto.organizationSlot -- sources it from the token's externalActor instead, the same rule commentExternal() already applies", async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, createdBy: 'user-owner', status: 'under_review', rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', assignedTo: null }];
        }
        if (text.includes('closed_at')) {
          return [{ id: rfiId, status: 'closed' }];
        }
        return undefined;
      });

      // A malicious/mistaken external request body claims 'ldc', but the
      // link was actually issued for 'pmc'; the token's own attribution
      // must win.
      await svc.decideReview(
        companyId, projectId, rfiId, 'system-user-1',
        { decision: 'approved', organizationSlot: 'ldc' },
        { recipientEmail: 'consultant@example.com', organizationSlot: 'pmc' },
      );

      const updateCall = calls.find((c) => c.text.includes('closed_at'));
      expect(updatedColumns(updateCall!).closed_as_organization_slot).toBe('pmc');
      expect(updatedColumns(updateCall!).closed_by_external_email).toBe('consultant@example.com');
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Drawing impact: new: a third impact field (structurally identical to
  // cost/time impact) plus follow-up tracking (owner, applied/not-applied)
  // and the Reports rollup that surfaces it.
  // ══════════════════════════════════════════════════════════════════════
  describe('getKpiBreakdown', () => {
    it('buckets counts by drawing_impact_level and splits the non-no total into applied/notApplied', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('GROUP BY drawing_impact_level')) {
          return [
            { drawingImpactLevel: 'no', count: '10', appliedCount: '0' },
            { drawingImpactLevel: 'yes', count: '3', appliedCount: '1' },
            { drawingImpactLevel: 'potential', count: '2', appliedCount: '2' },
          ];
        }
        return undefined;
      });

      const result = await svc.getKpiBreakdown(companyId, projectId);

      expect(result.byDrawingImpact).toEqual({ no: 10, yes: 3, potential: 2, tbd: 0 });
      expect(result.drawingUpdateStatus).toEqual({ totalRequiringDrawingUpdate: 5, applied: 3, notApplied: 2 });
    });

    it('returns all-zero buckets when the project has no RFIs at all', async () => {
      const { svc } = makeService(() => []);

      const result = await svc.getKpiBreakdown(companyId, projectId);

      expect(result.byDrawingImpact).toEqual({ no: 0, yes: 0, potential: 0, tbd: 0 });
      expect(result.drawingUpdateStatus).toEqual({ totalRequiringDrawingUpdate: 0, applied: 0, notApplied: 0 });
    });
  });

  describe('getDrawingUpdatesNotApplied', () => {
    it('queries only non-no, not-yet-applied RFIs', async () => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('drawing_update_owner_name')) {
          return [{ id: rfiId, rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj', drawingImpactLevel: 'yes', drawingUpdateOwnerName: 'Jane Doe' }];
        }
        return undefined;
      });

      const result = await svc.getDrawingUpdatesNotApplied(companyId, projectId);

      expect(result).toHaveLength(1);
      const listCall = calls.find((c) => c.text.includes('drawing_update_owner_name'));
      expect(listCall!.text).toContain("AND r.drawing_impact_level != 'no' AND r.drawing_update_applied = false");
    });
  });

  // markDrawingApplied/NotApplied/SentToSite/NotSentToSite share one body
  // (setDrawingMilestone); each row is one public method.
  describe('markDrawing* milestones', () => {
    const cases = [
      { method: 'markDrawingApplied', column: 'drawing_update_applied', field: 'drawingUpdateApplied', done: true, action: 'rfi.drawing_update_applied', recalc: true },
      { method: 'markDrawingNotApplied', column: 'drawing_update_applied', field: 'drawingUpdateApplied', done: false, action: 'rfi.drawing_update_unapplied', recalc: true },
      { method: 'markDrawingSentToSite', column: 'drawing_update_sent_to_site', field: 'drawingUpdateSentToSite', done: true, action: 'rfi.drawing_sent_to_site', recalc: false },
      { method: 'markDrawingNotSentToSite', column: 'drawing_update_sent_to_site', field: 'drawingUpdateSentToSite', done: false, action: 'rfi.drawing_not_sent_to_site', recalc: false },
    ] as const;

    function milestoneService(rfiRow: Record<string, unknown>, field: string, done: boolean) {
      const risk = { recalculateForEntity: jest.fn().mockResolvedValue(undefined) };
      const made = makeService((text) => {
        if (text.includes('FROM rfis r')) return [{ id: rfiId, subject: 'Subj', ...rfiRow }];
        if (text.includes('UPDATE rfis SET')) return [{ id: rfiId, [field]: done }];
        return undefined;
      }, risk);
      return { ...made, risk };
    }

    it.each(cases)('$method sets $column = $done, stamps or clears _at/_by and writes $action', async ({ method, column, field, done, action, recalc }) => {
      const { svc, calls, risk } = milestoneService({ drawingImpactLevel: 'yes', [field]: !done }, field, done);

      const result = await svc[method](companyId, projectId, rfiId, 'user-1');

      expect(result[field]).toBe(done);
      const updateCall = calls.find((c) => c.text.includes('UPDATE rfis SET'));
      const cols = updatedColumns(updateCall!);
      expect(cols[column]).toBe(done);
      expect(cols[`${column}_by`]).toBe(done ? 'user-1' : null);
      expect(updateCall!.text).toContain(`${column}_at = CASE WHEN ?::boolean THEN NOW() END`);
      const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
      expect(insertedColumns(auditCall!).action).toBe(action);
      if (recalc) expect(risk.recalculateForEntity).toHaveBeenCalledWith(companyId, projectId, 'rfi', rfiId);
      else expect(risk.recalculateForEntity).not.toHaveBeenCalled();
    });

    // The audit entry records the RFI's real state before the call, not a
    // hardcoded flip: repeating a mark logs previousValue === newValue.
    it.each(cases)('$method audits the RFI\'s actual previous value', async ({ method, field, done }) => {
      for (const previous of [true, false]) {
        const { svc, calls } = milestoneService({ drawingImpactLevel: 'yes', [field]: previous }, field, done);
        await svc[method](companyId, projectId, rfiId, 'user-1');
        const auditCall = calls.find((c) => c.text.includes('INSERT INTO audit_log'));
        expect(JSON.parse(insertedColumns(auditCall!).changes as string)).toEqual({ previousValue: previous, newValue: done });
      }
    });

    it.each(cases)("$method rejects a 'no'-impact RFI rather than silently flipping a flag nothing reads", async ({ method }) => {
      const { svc, calls } = milestoneService({ drawingImpactLevel: 'no' }, 'x', true);
      await expect(svc[method](companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
      expect(calls.some((c) => c.text.includes('UPDATE rfis SET'))).toBe(false);
    });
  });

  describe('remindDrawingUpdate', () => {
    it('notifies drawing_update_owner_id when one is set', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{
            id: rfiId, rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj',
            drawingImpactLevel: 'yes', drawingUpdateApplied: false,
            drawingUpdateOwnerId: 'user-owner', assignedTo: 'user-assignee',
          }];
        }
        return undefined;
      });

      await svc.remindDrawingUpdate(companyId, projectId, rfiId, 'user-1');

      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({
        userId: 'user-owner',
        type: 'rfi_drawing_update_reminder',
        resourceType: 'rfi',
        resourceId: rfiId,
      }));
    });

    it('falls back to assigned_to when no drawing_update_owner_id is set', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{
            id: rfiId, rfiNumber: 'P1-ORG-RFI-CIV-0001', subject: 'Subj',
            drawingImpactLevel: 'yes', drawingUpdateApplied: false,
            drawingUpdateOwnerId: null, assignedTo: 'user-assignee',
          }];
        }
        return undefined;
      });

      await svc.remindDrawingUpdate(companyId, projectId, rfiId, 'user-1');

      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({ userId: 'user-assignee' }));
    });

    it('rejects with a clear error instead of silently no-opping when neither owner nor assignee is set', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{
            id: rfiId, subject: 'Subj', drawingImpactLevel: 'yes', drawingUpdateApplied: false,
            drawingUpdateOwnerId: null, assignedTo: null,
          }];
        }
        return undefined;
      });

      await expect(svc.remindDrawingUpdate(companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it("rejects a 'no'-impact RFI", async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, subject: 'Subj', drawingImpactLevel: 'no' }];
        }
        return undefined;
      });

      await expect(svc.remindDrawingUpdate(companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
    });

    it('rejects an already-applied drawing update', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM rfis r')) {
          return [{ id: rfiId, subject: 'Subj', drawingImpactLevel: 'yes', drawingUpdateApplied: true }];
        }
        return undefined;
      });

      await expect(svc.remindDrawingUpdate(companyId, projectId, rfiId, 'user-1')).rejects.toThrow(BadRequestException);
    });
  });

  // The presigned PUT getAttachmentUploadUrl() hands out has no enforced
  // size limit; dto.sizeBytes there is only ever a declared value. Real
  // enforcement is this HEAD-based check against the object actually
  // sitting in storage, run here in addAttachment() before it's persisted.
  //
  // H-1 fix (KNOWN_ISSUES_AND_REMEDIATION.md): addAttachment(), getAttachments(),
  // deleteAttachment(), and getComments() previously scoped only by
  // company_id; @RequireProjectPermission at the controller confirms the
  // caller has the permission on the URL's :projectId, but never that rfiId
  // actually belongs to that project, so a user authorized for a different
  // project in the same company could reach any RFI's attachments/comments
  // by guessing its UUID. All four now call findOne() first (project_id =
  // projectId AND company_id = companyId), the same boundary addComment()
  // already used correctly.
  describe('addAttachment', () => {
    // findOne()'s SELECT is query call #0 (truthy row = project check
    // passes); the real INSERT is query call #1; the size-enforcement
    // tests below index into calls[1], not calls[0], for that reason.
    function makeAttachmentService(opts: { actualSizeBytes: number | null; wrongProject?: boolean }) {
      const findOneRow = { id: rfiId, projectId, companyId, raisedByOrganizationSlot: null, createdBy: null };
      const insertedRow = { id: 'attachment-1' };
      const query = jest.fn()
        .mockResolvedValueOnce(opts.wrongProject ? [] : [findOneRow]) // findOne()
        .mockResolvedValue([insertedRow]); // every subsequent call (the INSERT)
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const getObjectSize = jest.fn().mockResolvedValue(opts.actualSizeBytes);
      const deleteIfExists = jest.fn().mockResolvedValue(undefined);
      const db = { withTenant };
      const storage = { getObjectSize, deleteIfExists };
      const rfis = new RfisService(
        db as unknown as DatabaseService,
        {} as unknown as NotificationsService,
        {} as unknown as ProjectAuthorizationService,
        RiskEntitySync.disabled,
      );
      const svc = new RfiAttachmentsService(db as unknown as DatabaseService, storage as unknown as StorageService, rfis);
      return { svc, query, getObjectSize, deleteIfExists };
    }

    it('registers an attachment whose real uploaded size is within the 5MB limit', async () => {
      const { svc, query } = makeAttachmentService({ actualSizeBytes: 1024 });

      await svc.addAttachment(companyId, projectId, rfiId, 'user-1', {
        storageKey: 'company-1/rfi-attachments/project-1/key-1.pdf', filename: 'spec.pdf', sizeBytes: 1,
      });
      expect(query.mock.calls[1]).toContain(1024); // the verified size, not the declared 1
      expect(query.mock.calls[1]).not.toContain(1);
    });

    it('rejects and cleans up an attachment whose real size exceeds the 5MB limit, regardless of the declared size', async () => {
      const { svc, deleteIfExists } = makeAttachmentService({ actualSizeBytes: 6 * 1024 * 1024 });

      await expect(svc.addAttachment(companyId, projectId, rfiId, 'user-1', {
        storageKey: 'company-1/rfi-attachments/project-1/key-1.pdf', filename: 'spec.pdf', sizeBytes: 1,
      })).rejects.toThrow(BadRequestException);

      expect(deleteIfExists).toHaveBeenCalledWith('company-1/rfi-attachments/project-1/key-1.pdf');
    });

    it('rejects registration when the declared storage key was never actually uploaded', async () => {
      const { svc, deleteIfExists } = makeAttachmentService({ actualSizeBytes: null });

      await expect(svc.addAttachment(companyId, projectId, rfiId, 'user-1', {
        storageKey: 'company-1/rfi-attachments/project-1/key-1.pdf', filename: 'spec.pdf', sizeBytes: 1024,
      })).rejects.toThrow(BadRequestException);

      expect(deleteIfExists).not.toHaveBeenCalled();
    });

    it("rejects an attachment for an RFI that belongs to a different project in the caller's company (H-1)", async () => {
      const { svc, getObjectSize } = makeAttachmentService({ actualSizeBytes: 1024, wrongProject: true });

      await expect(svc.addAttachment(companyId, projectId, 'other-projects-rfi', 'user-1', {
        storageKey: 'company-1/rfi-attachments/project-1/key-1.pdf', filename: 'spec.pdf', sizeBytes: 1,
      })).rejects.toThrow(NotFoundException);

      expect(getObjectSize).not.toHaveBeenCalled(); // never reached past the project check
    });
  });

  // The real production bug this covers: delete()/bulkDelete() never told
  // the Risk Engine an RFI was gone, so its risk node (if any), signals
  // and graph edges survived forever -- including through a full Risk
  // Intelligence "Refresh", which only ever upserts from RFIs that still
  // exist and never removes one for an RFI that doesn't.
  describe('delete — risk node removal', () => {
    it('delete: removes the RFI\'s risk graph node after a successful delete', async () => {
      const risk = { removeEntityNode: jest.fn().mockResolvedValue(undefined) };
      const { svc } = makeService((text) => (text.includes('DELETE FROM rfis') ? { count: 1 } as unknown as unknown[] : undefined), risk);

      await svc.delete(companyId, projectId, rfiId);

      expect(risk.removeEntityNode).toHaveBeenCalledWith(companyId, 'rfi', rfiId);
    });

    it('delete: a risk node removal failure never fails or blocks the delete itself', async () => {
      const risk = { removeEntityNode: jest.fn().mockRejectedValue(new Error('graph exploded')) };
      const { svc } = makeService((text) => (text.includes('DELETE FROM rfis') ? { count: 1 } as unknown as unknown[] : undefined), risk);

      await expect(svc.delete(companyId, projectId, rfiId)).resolves.toEqual({ message: 'RFI deleted.' });
    });

    it('bulkDelete: removes the risk graph node for every requested id, even ones not actually deleted', async () => {
      const risk = { removeEntityNode: jest.fn().mockResolvedValue(undefined) };
      const { svc } = makeService((text) => (text.includes('DELETE FROM rfis') ? { count: 2 } as unknown as unknown[] : undefined), risk);

      await svc.bulkDelete(companyId, projectId, ['rfi-1', 'rfi-2', 'rfi-3']);

      expect(risk.removeEntityNode).toHaveBeenCalledTimes(3);
      expect(risk.removeEntityNode).toHaveBeenCalledWith(companyId, 'rfi', 'rfi-3');
    });
  });

  describe('getAttachments / deleteAttachment / getComments project-scoping (H-1)', () => {
    function makeService(opts: { wrongProject?: boolean }) {
      const findOneRow = { id: rfiId, projectId, companyId, raisedByOrganizationSlot: null, createdBy: null };
      const query = jest.fn().mockResolvedValueOnce(opts.wrongProject ? [] : [findOneRow]); // findOne()
      const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
      const db = { withTenant };
      const resolveUrls = jest.fn().mockResolvedValue(new Map());
      const storage = { resolveUrls };
      const rfis = new RfisService(
        db as unknown as DatabaseService,
        {} as unknown as NotificationsService,
        {} as unknown as ProjectAuthorizationService,
        RiskEntitySync.disabled,
      );
      const attachments = new RfiAttachmentsService(db as unknown as DatabaseService, storage as unknown as StorageService, rfis);
      const comments = new RfiCommentsService(db as unknown as DatabaseService, {} as unknown as NotificationsService, rfis);
      return { attachments, comments, query };
    }

    it('rejects listing attachments for an RFI in a different project', async () => {
      const { attachments } = makeService({ wrongProject: true });
      await expect(attachments.getAttachments(companyId, projectId, 'other-projects-rfi')).rejects.toThrow(NotFoundException);
    });

    it('lists attachments for an RFI that really is in this project', async () => {
      const { attachments, query } = makeService({});
      query.mockResolvedValueOnce([]); // the attachments SELECT, after findOne()
      const result = await attachments.getAttachments(companyId, projectId, rfiId);
      expect(result).toEqual([]);
    });

    it('rejects deleting an attachment for an RFI in a different project', async () => {
      const { attachments } = makeService({ wrongProject: true });
      await expect(attachments.deleteAttachment(companyId, projectId, 'other-projects-rfi', 'attachment-1')).rejects.toThrow(NotFoundException);
    });

    it('deletes an attachment for an RFI that really is in this project', async () => {
      const { attachments, query } = makeService({});
      query.mockResolvedValueOnce({ count: 1 }); // the DELETE, after findOne()
      const result = await attachments.deleteAttachment(companyId, projectId, rfiId, 'attachment-1');
      expect(result).toEqual({ message: 'Attachment deleted.' });
    });

    it('rejects listing comments for an RFI in a different project', async () => {
      const { comments } = makeService({ wrongProject: true });
      await expect(comments.getComments(companyId, projectId, 'other-projects-rfi')).rejects.toThrow(NotFoundException);
    });

    it('lists comments for an RFI that really is in this project', async () => {
      const { comments, query } = makeService({});
      query.mockResolvedValueOnce([{ id: 'comment-1' }]); // the comments SELECT, after findOne()
      const result = await comments.getComments(companyId, projectId, rfiId);
      expect(result).toEqual([{ id: 'comment-1' }]);
    });
  });
});
