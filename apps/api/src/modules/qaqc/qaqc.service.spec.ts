import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { QaqcService } from './qaqc.service';
import type { DatabaseService } from '../../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { StorageService } from '../storage/storage.service';
import type { RiskService } from '../risk/risk.service';
import { RiskEntitySync } from '../risk/risk-side-effects';
import type { CreateQaqcRecordDto } from './dto/create-qaqc-record.dto';

// Same generic tagged-template mock convention as rfis.service.spec.ts's
// own makeQuery/makeService (see that file's comment for the full
// rationale): QaqcService never calls this.db.query() directly, only
// this.db.withTenant(), so one shared query mock forwarded through
// withTenant covers every method under test here.
function makeQuery(responder: (text: string, values: unknown[]) => unknown[] | undefined) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    calls.push({ text, values });
    // assertQaqcInProject's ownership check (H-1 fix) runs ahead of every
    // attachment/capture method below; default it to "found" so each
    // test's own responder doesn't need to know about a query it isn't
    // testing; a test can still override by handling this text itself.
    // assertCaptureInProject (H-1 follow-up, linkCapture) and
    // assertLocationInProject (H-1 follow-up, create) get the same
    // "found" default for the same reason.
    const defaulted =
      text.includes('SELECT 1 FROM qaqc_records') ? [{ '?column?': 1 }] :
      text.includes('FROM captures') ? [{ '?column?': 1 }] :
      text.includes('FROM locations') ? [{ id: 'location-1' }] :
      [];
    return Promise.resolve(responder(text, values) ?? defaulted);
  });
  return { query: query as unknown as DatabaseService['query'], calls };
}

function makeService(responder: (text: string, values: unknown[]) => unknown[] | undefined, withRisk = true) {
  const { query, calls } = makeQuery(responder);
  const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
  const paginate = jest.fn((rows: unknown[], page: number, perPage: number) => ({
    data: rows, total: rows.length, page, perPage, totalPages: Math.ceil(rows.length / perPage) || 1,
  }));
  const db = { withTenant, paginate };
  const notifications = { create: jest.fn() };
  const storage = {
    generateKey: jest.fn((_c: string, _p: string, _t: string, filename: string) => `qaqc-attachments/${filename}`),
    getUploadUrl: jest.fn(async (key: string) => ({ uploadUrl: `https://upload/${key}` })),
    getObjectSize: jest.fn(async (): Promise<number | null> => 1000),
    deleteIfExists: jest.fn(),
    resolveUrls: jest.fn(async (keys: string[]) => new Map(keys.map((k) => [k, `https://read/${k}`]))),
    download: jest.fn(async () => Buffer.from('x')),
  };
  const risk = { recalculateForEntity: jest.fn(), removeEntityNode: jest.fn() };
  const svc = new QaqcService(
    db as unknown as DatabaseService,
    notifications as unknown as NotificationsService,
    storage as unknown as StorageService,
    withRisk ? new RiskEntitySync(risk as unknown as RiskService) : RiskEntitySync.disabled,
  );
  return { svc, calls, notifications, storage, risk, db };
}

describe('QaqcService', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';
  const qaqcId = 'qaqc-1';

  // ══════════════════════════════════════════════════════════════════════
  // Numbering + create()
  // ══════════════════════════════════════════════════════════════════════
  describe('create', () => {
    it("formats the record number as {TYPE}-{seq}, zero-padded to 3 digits, scoped per (project, record_type)", async () => {
      const { svc, calls } = makeService((text, values) => {
        if (text.includes('MAX(substring(record_number')) {
          // values: [projectId, recordType]; confirm the highest-sequence query is scoped by both.
          expect(values).toEqual([projectId, 'ncr']);
          return [{ lastSeq: '4' }];
        }
        if (text.includes('INSERT INTO qaqc_records')) {
          return [{ id: 'qaqc-new', recordNumber: 'NCR-005', recordType: 'ncr', subject: 'Test', issuedBy: 'user-1' }];
        }
        return undefined;
      });

      const result = await svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'Found a crack.', discipline: 'structural',
      } as CreateQaqcRecordDto);

      expect(result.recordNumber).toBe('NCR-005');
      expect(calls.find((c) => c.text.includes('INSERT INTO qaqc_records'))!.values).toContain('NCR-005');
    });

    it.each([
      ['ncr', 2, 'NCR-003', 'qa_qc_manager'],
      ['sor', 0, 'SOR-001', 'qa_qc_manager'],
      ['wir', 5, 'WIR-006', 'construction_manager'],
      ['mir', 11, 'MIR-012', 'construction_manager'],
    ])('%s gets its own independent sequence (never a shared counter): %i existing -> %s', async (recordType, existing, expectedNumber, issuerRole) => {
      const { svc, calls } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: String(existing) }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'q1', recordNumber: expectedNumber, recordType }];
        return undefined;
      });

      const result = await svc.create(companyId, projectId, 'user-1', issuerRole as CompanyRole, {
        recordType, subject: 'A', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto);

      expect(result.recordNumber).toBe(expectedNumber);
      expect(calls.find((c) => c.text.includes('INSERT INTO qaqc_records'))!.values).toContain(expectedNumber);
    });

    it('notifies the assignee when one is given', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) {
          return [{ id: 'qaqc-new', recordNumber: 'NCR-001', recordType: 'ncr', subject: 'Cracked slab' }];
        }
        return undefined;
      });

      await svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'd', discipline: 'structural', assignedTo: 'user-2',
      } as CreateQaqcRecordDto);

      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({
        userId: 'user-2', type: 'ncr_assigned', resourceType: 'qaqc_record',
      }));
    });

    it('does not notify when no assignee is given', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: 'NCR-001', recordType: 'ncr' }];
        return undefined;
      });

      await svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto);

      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('triggers risk recalculation for a new NCR', async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: 'NCR-001', recordType: 'ncr' }];
        return undefined;
      });

      await svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto);

      expect(risk.recalculateForEntity).toHaveBeenCalledWith(companyId, projectId, 'ncr', 'qaqc-new');
    });

    // Only NCR is risk-worthy (risk.service.ts's RISK_WORTHY_NODE_TYPES);
    // SOR/WIR/MIR must never reach the Risk Engine at all.
    it.each(['sor', 'wir', 'mir'] as const)(
      'does NOT trigger risk recalculation for a new %s',
      async (recordType) => {
        const { svc, risk } = makeService((text) => {
          if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
          if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: `${recordType.toUpperCase()}-001`, recordType }];
          return undefined;
        });
        const issuerRole = recordType === 'sor' ? 'qa_qc_manager' : 'construction_manager';

        await svc.create(companyId, projectId, 'user-1', issuerRole, {
          recordType, subject: 'x', description: 'd', discipline: 'structural',
        } as CreateQaqcRecordDto);

        expect(risk.recalculateForEntity).not.toHaveBeenCalled();
      },
    );

    it('a risk recalculation failure never fails or blocks the create itself', async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: 'NCR-001', recordType: 'ncr' }];
        return undefined;
      });
      risk.recalculateForEntity.mockRejectedValue(new Error('graph exploded'));

      await expect(svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).resolves.toMatchObject({ id: 'qaqc-new' });
    });

    it('is a no-op (does not throw) when no RiskService is supplied at all', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: 'NCR-001', recordType: 'ncr' }];
        return undefined;
      }, false);

      await expect(svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'ncr', subject: 'Cracked slab', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).resolves.toMatchObject({ id: 'qaqc-new' });
    });

    // ── Per-type issuer role (role swap: NCR/SOR issued by QAQC, WIR/MIR
    // issued by the construction team) ─────────────────────────────────────
    it.each(['construction_manager', 'project_manager', 'technical_director'])(
      '%s CANNOT create an NCR -- only QAQC-in-charge, the Engineering Manager (or admin) can',
      async (role) => {
        const { svc } = makeService(() => undefined);
        await expect(svc.create(companyId, projectId, 'user-1', role as CompanyRole, {
          recordType: 'ncr', subject: 'x', description: 'd', discipline: 'structural',
        } as CreateQaqcRecordDto)).rejects.toBeInstanceOf(ForbiddenException);
      },
    );

    it('engineering_manager CANNOT create an SOR -- the added right is NCRs only', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.create(companyId, projectId, 'user-1', 'engineering_manager', {
        recordType: 'sor', subject: 'x', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('qa_qc_manager CANNOT create a WIR -- only the construction team (or admin) can', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'wir', subject: 'x', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('qa_qc_manager CANNOT create a MIR -- only the construction team (or admin) can', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', {
        recordType: 'mir', subject: 'x', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each(['company_admin', 'super_admin'])('%s can create any record type regardless of the explicit role lists', async (adminRole) => {
      const { svc } = makeService((text) => {
        if (text.includes('MAX(substring(record_number')) return [{ lastSeq: '0' }];
        if (text.includes('INSERT INTO qaqc_records')) return [{ id: 'qaqc-new', recordNumber: 'WIR-001', recordType: 'wir' }];
        return undefined;
      });
      await expect(svc.create(companyId, projectId, 'user-1', adminRole as CompanyRole, {
        recordType: 'wir', subject: 'x', description: 'd', discipline: 'structural',
      } as CreateQaqcRecordDto)).resolves.toMatchObject({ id: 'qaqc-new' });
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Step 1: respond()
  // ══════════════════════════════════════════════════════════════════════
  describe('respond', () => {
    function recordRow(status: string, overrides: Record<string, unknown> = {}) {
      return { id: qaqcId, recordType: 'ncr', recordNumber: 'NCR-001', subject: 'Cracked slab', status, issuedBy: 'user-1', ...overrides };
    }

    it.each(['open', 'reopened'])('moves a %s record to pending_confirmation, stamping response/respondedBy/respondedAt', async (fromStatus) => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow(fromStatus)];
        if (text.includes('UPDATE qaqc_records')) return [recordRow('pending_confirmation', { response: 'Fixed and re-poured.' })];
        return undefined;
      });

      const result = await svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'Fixed and re-poured.' });
      expect(result.status).toBe('pending_confirmation');
    });

    it('does NOT close the record -- status is pending_confirmation, not closed', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow('open')];
        if (text.includes('UPDATE qaqc_records')) return [recordRow('pending_confirmation')];
        return undefined;
      });

      const result = await svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'Fixed.' });
      expect(result.status).not.toBe('closed');
    });

    it.each(['pending_confirmation', 'closed'])('rejects responding to a record in status %s', async (status) => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow(status)];
        return undefined;
      });

      await expect(svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'x' }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFoundException for a record that does not exist under this company/project', async () => {
      const { svc } = makeService(() => []);
      await expect(svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'x' }))
        .rejects.toBeInstanceOf(NotFoundException);
    });

    it('notifies the original issuer that a response is pending their confirmation', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow('open')];
        if (text.includes('UPDATE qaqc_records')) return [recordRow('pending_confirmation')];
        return undefined;
      });

      await svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'Fixed.' });

      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({
        userId: 'user-1', type: 'ncr_responded', resourceType: 'qaqc_record',
      }));
    });

    it('re-triggers risk recalculation on respond', async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow('open')];
        if (text.includes('UPDATE qaqc_records')) return [recordRow('pending_confirmation')];
        return undefined;
      });

      await svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'Fixed.' });
      expect(risk.recalculateForEntity).toHaveBeenCalledWith(companyId, projectId, 'ncr', qaqcId);
    });

    // ── Per-type responder role (role swap: NCR/SOR responded to by the
    // construction team, WIR/MIR responded to by QAQC-in-charge) ──────────
    it('qa_qc_manager CANNOT respond to an NCR -- only the construction team (or admin) can', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [recordRow('open')];
        return undefined;
      });
      await expect(svc.respond(companyId, projectId, qaqcId, 'user-2', 'qa_qc_manager', { response: 'x' }))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it.each(['construction_manager', 'project_manager', 'technical_director', 'engineering_manager'])(
      '%s CANNOT respond to a WIR -- only QAQC-in-charge (or admin) can',
      async (role) => {
        const { svc } = makeService((text) => {
          if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) {
            return [{ id: qaqcId, recordType: 'wir', recordNumber: 'WIR-001', status: 'open', issuedBy: 'user-1' }];
          }
          return undefined;
        });
        await expect(svc.respond(companyId, projectId, qaqcId, 'user-2', role as CompanyRole, { response: 'x' }))
          .rejects.toBeInstanceOf(ForbiddenException);
      },
    );

    it('qa_qc_manager CAN respond to a WIR', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) {
          return [{ id: qaqcId, recordType: 'wir', recordNumber: 'WIR-001', status: 'open', issuedBy: 'user-1' }];
        }
        if (text.includes('UPDATE qaqc_records')) return [{ id: qaqcId, recordType: 'wir', status: 'pending_confirmation' }];
        return undefined;
      });
      const result = await svc.respond(companyId, projectId, qaqcId, 'user-2', 'qa_qc_manager', { response: 'Inspected, passed.' });
      expect(result.status).toBe('pending_confirmation');
    });

    it.each(['company_admin', 'super_admin'])('%s can respond to any record type regardless of the explicit role lists', async (adminRole) => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) {
          return [{ id: qaqcId, recordType: 'wir', recordNumber: 'WIR-001', status: 'open', issuedBy: 'user-1' }];
        }
        if (text.includes('UPDATE qaqc_records')) return [{ id: qaqcId, recordType: 'wir', status: 'pending_confirmation' }];
        return undefined;
      });
      await expect(svc.respond(companyId, projectId, qaqcId, 'user-2', adminRole as CompanyRole, { response: 'x' }))
        .resolves.toMatchObject({ status: 'pending_confirmation' });
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Step 2: confirm()
  // ══════════════════════════════════════════════════════════════════════
  describe('confirm', () => {
    function pendingRow(overrides: Record<string, unknown> = {}) {
      return { id: qaqcId, recordType: 'ncr', recordNumber: 'NCR-001', subject: 'Cracked slab', status: 'pending_confirmation', issuedBy: 'user-1', respondedBy: 'user-2', ...overrides };
    }

    it('confirming moves status to closed and stamps confirmedBy/confirmedAt', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow()];
        if (text.includes('UPDATE qaqc_records')) return [pendingRow({ status: 'closed', confirmedBy: 'user-3', confirmedAt: '2025-01-01' })];
        return undefined;
      });

      const result = await svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' });
      expect(result.status).toBe('closed');
      expect(result.confirmedBy).toBe('user-3');
    });

    it('rejecting moves status to reopened, NOT closed, and stores the comment', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow()];
        if (text.includes('UPDATE qaqc_records')) return [pendingRow({ status: 'reopened', confirmationComment: 'Crack still visible.' })];
        return undefined;
      });

      const result = await svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'rejected', comment: 'Crack still visible.' });
      expect(result.status).toBe('reopened');
      expect(result.status).not.toBe('closed');
    });

    it('lets the supervision consultant confirm a WIR, but never an NCR', async () => {
      const wir = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow({ recordType: 'wir', recordNumber: 'WIR-001' })];
        if (text.includes('UPDATE qaqc_records')) return [pendingRow({ recordType: 'wir', status: 'closed' })];
        return undefined;
      });
      const result = await wir.svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' }, 'resident_engineer');
      expect(result.status).toBe('closed');

      const ncr = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow()];
        return undefined;
      });
      await expect(ncr.svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' }, 'resident_engineer'))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects confirming a record that is not pending_confirmation', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow({ status: 'open' })];
        return undefined;
      });

      await expect(svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('a record can be responded to again after being reopened', async () => {
      // Confirms the reopened status isn't a dead end; respond() accepts
      // 'open' or 'reopened' as its source statuses (see the respond()
      // describe block above for the full assertion of that behavior).
      const { svc } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) {
          return [{ id: qaqcId, recordType: 'ncr', status: 'reopened', issuedBy: 'user-1' }];
        }
        if (text.includes('UPDATE qaqc_records')) return [{ id: qaqcId, recordType: 'ncr', status: 'pending_confirmation' }];
        return undefined;
      });

      const result = await svc.respond(companyId, projectId, qaqcId, 'user-2', 'construction_manager', { response: 'Fixed again.' });
      expect(result.status).toBe('pending_confirmation');
    });

    it('throws NotFoundException for a record that does not exist under this company/project', async () => {
      const { svc } = makeService(() => []);
      await expect(svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' }))
        .rejects.toBeInstanceOf(NotFoundException);
    });

    // Owner's org-category RBAC sprint, segregation-of-duties fix: the same
    // user who responded cannot also confirm their own response; applies
    // to every record type, not just WIR/MIR (see this check's own comment
    // in qaqc.service.ts for why).
    it('rejects self-confirmation -- the same user who responded cannot also confirm it', async () => {
      const { svc, db } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) {
          return [pendingRow({ respondedBy: 'user-2' })];
        }
        return undefined;
      });
      await expect(svc.confirm(companyId, projectId, qaqcId, 'user-2', { decision: 'confirmed' }))
        .rejects.toBeInstanceOf(ForbiddenException);
      // Only findOne()'s own withTenant call happened; no UPDATE was attempted.
      expect(db.withTenant).toHaveBeenCalledTimes(1);
    });

    it('notifies the responder on confirmation', async () => {
      const { svc, notifications } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow()];
        if (text.includes('UPDATE qaqc_records')) return [pendingRow({ status: 'closed' })];
        return undefined;
      });

      await svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' });

      expect(notifications.create).toHaveBeenCalledWith(companyId, expect.objectContaining({
        userId: 'user-2', type: 'ncr_closed', resourceType: 'qaqc_record',
      }));
    });

    it("re-triggers risk recalculation on confirm (so a now-closed record stops contributing an open-record signal)", async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('FROM qaqc_records q') && text.includes('WHERE q.id')) return [pendingRow()];
        if (text.includes('UPDATE qaqc_records')) return [pendingRow({ status: 'closed' })];
        return undefined;
      });

      await svc.confirm(companyId, projectId, qaqcId, 'user-3', { decision: 'confirmed' });
      expect(risk.recalculateForEntity).toHaveBeenCalledWith(companyId, projectId, 'ncr', qaqcId);
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Generic document attachments
  // ══════════════════════════════════════════════════════════════════════
  describe('attachments', () => {
    it('getAttachmentUploadUrl rejects a disallowed extension', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.getAttachmentUploadUrl(companyId, projectId, { filename: 'virus.exe', sizeBytes: 100 }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('getAttachmentUploadUrl rejects a file over the size cap', async () => {
      const { svc } = makeService(() => undefined);
      await expect(svc.getAttachmentUploadUrl(companyId, projectId, { filename: 'photo.jpg', sizeBytes: 999_999_999 }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('getAttachmentUploadUrl accepts an allowed extension within the size cap', async () => {
      const { svc } = makeService(() => undefined);
      const result = await svc.getAttachmentUploadUrl(companyId, projectId, { filename: 'photo.jpg', sizeBytes: 1000 });
      expect(result.storageKey).toContain('qaqc-attachments/');
    });

    it('addAttachment stores the storage key using the verified (not client-declared) size', async () => {
      const { svc, storage } = makeService((text) => {
        if (text.includes('INSERT INTO qaqc_attachments')) {
          return [{ id: 'att-1', qaqcId, storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'photo.jpg', sizeBytes: 1000, kind: 'issue' }];
        }
        return undefined;
      });
      storage.getObjectSize.mockResolvedValue(1000);

      const result = await svc.addAttachment(companyId, projectId, qaqcId, 'user-1', {
        storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'photo.jpg', sizeBytes: 1, // deliberately wrong declared size
      });
      expect(result.sizeBytes).toBe(1000);
    });

    it('addAttachment rejects and cleans up when the real uploaded size exceeds the cap', async () => {
      const { svc, storage } = makeService(() => undefined);
      storage.getObjectSize.mockResolvedValue(999_999_999);

      await expect(svc.addAttachment(companyId, projectId, qaqcId, 'user-1', { storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'photo.jpg', sizeBytes: 1 }))
        .rejects.toBeInstanceOf(BadRequestException);
      expect(storage.deleteIfExists).toHaveBeenCalledWith('company-1/qaqc-attachments/project-1/k1.jpg');
    });

    it('addAttachment rejects registration when the declared storage key was never actually uploaded', async () => {
      const { svc, storage } = makeService(() => undefined);
      storage.getObjectSize.mockResolvedValue(null);

      await expect(svc.addAttachment(companyId, projectId, qaqcId, 'user-1', { storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'photo.jpg', sizeBytes: 1 }))
        .rejects.toBeInstanceOf(BadRequestException);
    });

    it('defaults kind to "issue" and documentType to null when omitted', async () => {
      const { svc } = makeService((text, values) => {
        if (text.includes('INSERT INTO qaqc_attachments')) {
          // kind and document_type are the last two interpolated values in the INSERT
          expect(values[values.length - 2]).toBe('issue');
          expect(values[values.length - 1]).toBeNull();
          return [{ id: 'att-1', kind: 'issue' }];
        }
        return undefined;
      });
      await svc.addAttachment(companyId, projectId, qaqcId, 'user-1', { storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'photo.jpg', sizeBytes: 1000 });
    });

    it('stores an explicit documentType when given', async () => {
      const { svc } = makeService((text, values) => {
        if (text.includes('INSERT INTO qaqc_attachments')) {
          expect(values[values.length - 1]).toBe('method_statement');
          return [{ id: 'att-1', documentType: 'method_statement' }];
        }
        return undefined;
      });
      await svc.addAttachment(companyId, projectId, qaqcId, 'user-1', {
        storageKey: 'company-1/qaqc-attachments/project-1/k1.jpg', filename: 'ms.pdf', sizeBytes: 1000, documentType: 'method_statement',
      });
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Quick photo picker: links a Capture (mirrors issue_captures)
  // ══════════════════════════════════════════════════════════════════════
  describe('linkCapture', () => {
    it('links an already-uploaded capture with kind defaulted to "issue"', async () => {
      const { svc } = makeService((text, values) => {
        if (text.includes('INSERT INTO qaqc_captures')) {
          expect(values).toEqual([qaqcId, 'capture-1', companyId, 'issue', null, 'user-1', null]);
          return [{ id: 'link-1', qaqcId, captureId: 'capture-1', kind: 'issue' }];
        }
        return undefined;
      });

      const result = await svc.linkCapture(companyId, projectId, qaqcId, 'user-1', { captureId: 'capture-1' });
      expect(result.kind).toBe('issue');
    });

    it('links a response-time photo with kind "response"', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('INSERT INTO qaqc_captures')) {
          return [{ id: 'link-2', qaqcId, captureId: 'capture-2', kind: 'response' }];
        }
        return undefined;
      });

      const result = await svc.linkCapture(companyId, projectId, qaqcId, 'user-2', { captureId: 'capture-2', kind: 'response' });
      expect(result.kind).toBe('response');
    });
  });

  // ══════════════════════════════════════════════════════════════════════
  // Reports KPI shape
  // ══════════════════════════════════════════════════════════════════════
  describe('getKpiBreakdown', () => {
    it('splits counts by record_type, status, and priority independently across all four types', async () => {
      const { svc } = makeService((text) => {
        if (text.includes('GROUP BY record_type, status, priority')) {
          return [
            { recordType: 'ncr', status: 'open', priority: 'high', count: '3' },
            { recordType: 'sor', status: 'closed', priority: 'low', count: '2' },
            { recordType: 'wir', status: 'pending_confirmation', priority: 'medium', count: '1' },
            { recordType: 'mir', status: 'reopened', priority: 'critical', count: '1' },
          ];
        }
        return undefined;
      });

      const result = await svc.getKpiBreakdown(companyId, projectId);
      expect(result.byRecordType).toEqual({ ncr: 3, sor: 2, wir: 1, mir: 1 });
      expect(result.byStatus).toEqual({ open: 3, closed: 2, pending_confirmation: 1, reopened: 1 });
      expect(result.byPriority).toEqual({ high: 3, low: 2, medium: 1, critical: 1 });
    });
  });

  describe('getOpenList', () => {
    it('excludes only closed records -- pending_confirmation and reopened both still count as open', async () => {
      const { svc } = makeService((text) => {
        if (text.includes("q.status <> 'closed'")) {
          return [{ id: 'q1', status: 'pending_confirmation' }, { id: 'q2', status: 'reopened' }];
        }
        return undefined;
      });

      const result = await svc.getOpenList(companyId, projectId);
      expect(result).toHaveLength(2);
    });
  });

  // H-1 regression (KNOWN_ISSUES_AND_REMEDIATION.md): addAttachment/
  // getAttachments/deleteAttachment/linkCapture/getLinkedCaptures used to
  // scope their record lookup only by company_id; a user authorized for
  // Project A could read/write Project B's QAQC record sub-resources by
  // supplying Project B's own qaqcId. Each test proves both halves: the
  // real project succeeds, the wrong one is rejected.
  describe('H-1: same-company cross-project access is rejected on sub-resource routes', () => {
    const REAL_PROJECT = 'project-A';
    const OTHER_PROJECT = 'project-B';

    function makeScopedService(extra: (text: string) => unknown[] | undefined = () => undefined) {
      return makeService((text, values) => {
        if (text.includes('SELECT 1 FROM qaqc_records')) {
          return values.includes(REAL_PROJECT) ? [{ '?column?': 1 }] : [];
        }
        return extra(text);
      });
    }

    it('addAttachment: succeeds under the real project, rejects the same qaqcId under another project', async () => {
      const { svc, storage } = makeScopedService((text) => (text.includes('INSERT INTO qaqc_attachments') ? [{ id: 'att-1' }] : undefined));
      storage.getObjectSize.mockResolvedValue(1000);
      const dto = { storageKey: 'company-1/qaqc-attachments/project-A/k1.jpg', filename: 'photo.jpg', sizeBytes: 1000 };

      await expect(svc.addAttachment(companyId, REAL_PROJECT, qaqcId, 'user-1', dto)).resolves.toBeDefined();
      await expect(svc.addAttachment(companyId, OTHER_PROJECT, qaqcId, 'user-1', dto)).rejects.toThrow(NotFoundException);
    });

    it('getAttachments: succeeds under the real project, rejects the same qaqcId under another project', async () => {
      const { svc } = makeScopedService();

      await expect(svc.getAttachments(companyId, REAL_PROJECT, qaqcId)).resolves.toEqual([]);
      await expect(svc.getAttachments(companyId, OTHER_PROJECT, qaqcId)).rejects.toThrow(NotFoundException);
    });

    it('deleteAttachment: succeeds under the real project, rejects the same qaqcId under another project', async () => {
      const { svc, db } = makeScopedService();
      // DELETE reports a row count, not an array; stub the DELETE
      // specifically so the "real project" case succeeds.
      const originalWithTenant = db.withTenant as jest.Mock;
      originalWithTenant.mockImplementation((_companyId: string, fn: (sql: unknown) => unknown) => {
        const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
          const text = strings.join('?');
          if (text.includes('SELECT 1 FROM qaqc_records')) return Promise.resolve(values.includes(REAL_PROJECT) ? [{ '?column?': 1 }] : []);
          if (text.includes('DELETE FROM qaqc_attachments')) return Promise.resolve({ count: 1 });
          return Promise.resolve([]);
        });
        return fn(sql);
      });

      await expect(svc.deleteAttachment(companyId, REAL_PROJECT, qaqcId, 'att-1')).resolves.toBeDefined();
      await expect(svc.deleteAttachment(companyId, OTHER_PROJECT, qaqcId, 'att-1')).rejects.toThrow(NotFoundException);
    });

    it('linkCapture: succeeds under the real project, rejects the same qaqcId under another project', async () => {
      const { svc } = makeScopedService((text) => (text.includes('INSERT INTO qaqc_captures') ? [{ id: 'link-1' }] : undefined));
      const dto = { captureId: 'capture-1' };

      await expect(svc.linkCapture(companyId, REAL_PROJECT, qaqcId, 'user-1', dto)).resolves.toBeDefined();
      await expect(svc.linkCapture(companyId, OTHER_PROJECT, qaqcId, 'user-1', dto)).rejects.toThrow(NotFoundException);
    });

    it('getLinkedCaptures: succeeds under the real project, rejects the same qaqcId under another project', async () => {
      const { svc } = makeScopedService();

      await expect(svc.getLinkedCaptures(companyId, REAL_PROJECT, qaqcId)).resolves.toEqual([]);
      await expect(svc.getLinkedCaptures(companyId, OTHER_PROJECT, qaqcId)).rejects.toThrow(NotFoundException);
    });

    // H-1 follow-up: the QAQC record itself can be in the right project
    // while the *capture* being linked belongs to a different one in the
    // same company; a parent-only check (the test above) doesn't cover
    // this case.
    it('linkCapture: rejects a same-company capture that belongs to a different project, and writes no link', async () => {
      const insertSpy = jest.fn();
      const { svc } = makeService((text, values) => {
        if (text.includes('SELECT 1 FROM qaqc_records')) return values.includes(REAL_PROJECT) ? [{ '?column?': 1 }] : [];
        if (text.includes('FROM captures')) return []; // capture exists, but not in this project
        if (text.includes('INSERT INTO qaqc_captures')) { insertSpy(); return [{ id: 'link-1' }]; }
        return undefined;
      });

      await expect(svc.linkCapture(companyId, REAL_PROJECT, qaqcId, 'user-1', { captureId: 'capture-from-other-project' })).rejects.toThrow(NotFoundException);
      expect(insertSpy).not.toHaveBeenCalled();
    });

    // H-1 follow-up: create() never checked that an optional locationId
    // belongs to this project before persisting it.
    it('create: rejects a same-company location that belongs to a different project, and writes no record', async () => {
      const insertSpy = jest.fn();
      const { svc } = makeService((text) => {
        if (text.includes('FROM locations')) return []; // location exists, but not in this project
        if (text.includes('INSERT INTO qaqc_records')) { insertSpy(); return [{ id: 'qaqc-new' }]; }
        return undefined;
      });
      const dto = {
        recordType: 'ncr', subject: 'Subject', description: 'Desc',
        discipline: 'structural', locationId: 'location-from-other-project',
      } as CreateQaqcRecordDto;

      await expect(svc.create(companyId, projectId, 'user-1', 'qa_qc_manager', dto)).rejects.toThrow(NotFoundException);
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });

  // The real production bug this covers: delete() never told the Risk
  // Engine an NCR was gone, so its risk node (if any), signals and graph
  // edges survived forever -- including through a full Risk Intelligence
  // "Refresh", which only ever upserts from NCRs that still exist and
  // never removes one for an NCR that doesn't.
  describe('delete — risk node removal', () => {
    it('removes the record\'s risk graph node after a successful delete', async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('SELECT storage_key')) return [];
        if (text.includes('DELETE FROM qaqc_records')) return { count: 1 } as unknown as unknown[];
        return undefined;
      });

      await svc.delete(companyId, projectId, qaqcId);

      expect(risk.removeEntityNode).toHaveBeenCalledWith(companyId, 'ncr', qaqcId);
    });

    it('a risk node removal failure never fails or blocks the delete itself', async () => {
      const { svc, risk } = makeService((text) => {
        if (text.includes('SELECT storage_key')) return [];
        if (text.includes('DELETE FROM qaqc_records')) return { count: 1 } as unknown as unknown[];
        return undefined;
      });
      risk.removeEntityNode.mockRejectedValue(new Error('graph exploded'));

      await expect(svc.delete(companyId, projectId, qaqcId)).resolves.toMatchObject({ message: 'QAQC record deleted.' });
    });
  });
});
