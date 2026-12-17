import { NotFoundException, BadRequestException } from '@nestjs/common';
import { DrawingsService } from './drawings.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { IssuesService } from '../issues/issues.service';
import type { RiskService } from '../risk/risk.service';
import { RiskEntitySync } from '../risk/risk-side-effects';

describe('DrawingsService pin page_number', () => {
  const companyId = 'company-1';
  const drawingId = 'drawing-1';

  function makeService(opts: {
    drawingRow?: Record<string, unknown> | undefined;
    withTenantResult?: Record<string, unknown>[];
    insertedPin?: Record<string, unknown>;
  }) {
    const query = jest.fn().mockResolvedValue(opts.insertedPin ? [opts.insertedPin] : []);
    // createPin() makes two withTenant calls (the drawing lookup, then the
    // locations INSERT). getPins() also makes two, since the H-1 fix added
    // assertDrawingInProject's own ownership-check query ahead of the real
    // pins SELECT. Distinguish by which opts key the test actually set:
    // a createPin test sets 'drawingRow' (even to undefined, to test the
    // not-found path) and leaves withTenantResult unset; a getPins test is
    // the opposite; it never touches drawingRow, so call 1 only needs a
    // generic truthy row to satisfy the ownership check, and call 2 returns
    // the real withTenantResult.
    const isCreatePinTest = 'drawingRow' in opts;
    let callCount = 0;
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => {
      callCount += 1;
      if (callCount === 1) {
        if (isCreatePinTest) return Promise.resolve(opts.drawingRow !== undefined ? [opts.drawingRow] : []);
        return Promise.resolve([{ '?column?': 1 }]); // assertDrawingInProject's ownership check
      }
      if (opts.withTenantResult !== undefined) return Promise.resolve(opts.withTenantResult);
      return fn(query);
    });
    const db = { withTenant, query } as unknown as DatabaseService;
    const storage = { resolveUrls: jest.fn().mockResolvedValue(new Map()) };
    const issues = { create: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
    return {
      svc: new DrawingsService(db, storage as unknown as StorageService, issues as unknown as IssuesService, RiskEntitySync.disabled),
      withTenant,
      query,
      issues,
    };
  }

  describe('createPin', () => {
    it('defaults pageNumber to 1 when the caller does not specify one', async () => {
      const { svc, query } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-1', name: 'Untitled pin', posXNorm: 0.5, posYNorm: 0.5,
          pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', { posXNorm: 0.5, posYNorm: 0.5 });

      expect(result.pageNumber).toBe(1);
      const insertSql = (query.mock.calls[0][0] as TemplateStringsArray).join('');
      expect(insertSql).toContain('page_number');
      // Values passed alongside the template: [..., posXNorm, posYNorm, pageNumber(=1), ...]
      expect(query.mock.calls[0]).toContain(1);
    });

    it('persists a specific pageNumber when the caller places a pin on a later page', async () => {
      const { svc } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-2', name: 'Untitled pin', posXNorm: 0.2, posYNorm: 0.3,
          pageNumber: 3, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', { posXNorm: 0.2, posYNorm: 0.3, pageNumber: 3 });

      expect(result.pageNumber).toBe(3);
    });

    it('throws NotFoundException for a drawing that does not exist', async () => {
      const { svc } = makeService({ drawingRow: undefined });
      await expect(svc.createPin(companyId, 'project-1', 'missing', 'user-1', { posXNorm: 0, posYNorm: 0 })).rejects.toThrow(NotFoundException);
    });

    it('forwards assignedTo straight through to the auto-created Issue', async () => {
      const { svc, issues } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-3', name: 'Untitled pin', posXNorm: 0.5, posYNorm: 0.5,
          pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', {
        posXNorm: 0.5, posYNorm: 0.5, assignedTo: 'user-engineer',
      });

      expect(issues.create).toHaveBeenCalledWith(
        companyId, undefined, 'user-1',
        expect.objectContaining({ assignedTo: 'user-engineer' }),
      );
      expect(result.assignedTo).toBe('user-engineer');
    });

    it('leaves assignedTo undefined when the caller does not specify one', async () => {
      const { svc, issues } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-4', name: 'Untitled pin', posXNorm: 0.5, posYNorm: 0.5,
          pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', { posXNorm: 0.5, posYNorm: 0.5 });

      expect(issues.create).toHaveBeenCalledWith(
        companyId, undefined, 'user-1',
        expect.objectContaining({ assignedTo: undefined }),
      );
      expect(result.assignedTo).toBeUndefined();
    });

    it('defaults purpose to "issue" and creates a linked Issue when the caller does not specify one', async () => {
      const { svc, issues } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-5', name: 'Untitled pin', posXNorm: 0.5, posYNorm: 0.5,
          pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', { posXNorm: 0.5, posYNorm: 0.5 });

      expect(issues.create).toHaveBeenCalled();
      expect(result.linkedRecord).toEqual({ type: 'issue', id: 'issue-1' });
      expect(result.purpose).toBe('issue');
    });

    it('skips Issue creation entirely for a camera_location pin, returning linkedRecord: undefined', async () => {
      const { svc, issues, query } = makeService({
        drawingRow: { id: drawingId, levelId: 'level-1' },
        insertedPin: {
          id: 'pin-6', name: 'Camera spot', posXNorm: 0.5, posYNorm: 0.5,
          pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '2026-08-03T00:00:00Z',
        },
      });

      const result = await svc.createPin(companyId, 'project-1', drawingId, 'user-1', {
        posXNorm: 0.5, posYNorm: 0.5, purpose: 'camera_location',
      });

      expect(issues.create).not.toHaveBeenCalled();
      expect(result.linkedRecord).toBeUndefined();
      expect(result.assignedTo).toBeUndefined();
      expect(result.purpose).toBe('camera_location');
      const insertSql = (query.mock.calls[0][0] as TemplateStringsArray).join('');
      expect(insertSql).toContain('pin_purpose');
      expect(query.mock.calls[0]).toContain('camera_location');
    });
  });

  describe('getPins', () => {
    it('includes pageNumber on every returned pin', async () => {
      const { svc } = makeService({
        withTenantResult: [
          { locationId: 'pin-1', name: 'A', posXNorm: 0.1, posYNorm: 0.1, pageNumber: 1, captureCount: 0 },
          { locationId: 'pin-2', name: 'B', posXNorm: 0.4, posYNorm: 0.6, pageNumber: 2, captureCount: 0 },
        ],
      });

      const pins = await svc.getPins(companyId, 'project-1', drawingId);

      expect(pins.map((p: Record<string, unknown>) => p.pageNumber)).toEqual([1, 2]);
    });

    it("takes the linked issue's assignee when a pin has both an issue and (somehow) a snag id, and falls back to the snag's assignee otherwise", async () => {
      const { svc } = makeService({
        withTenantResult: [
          { locationId: 'pin-1', name: 'A', posXNorm: 0.1, posYNorm: 0.1, pageNumber: 1, captureCount: 0, linkedIssueId: 'issue-1', linkedIssueAssignedTo: 'user-a', linkedSnagId: null, linkedSnagAssignedTo: null },
          { locationId: 'pin-2', name: 'B', posXNorm: 0.4, posYNorm: 0.6, pageNumber: 1, captureCount: 0, linkedIssueId: null, linkedIssueAssignedTo: null, linkedSnagId: 'snag-1', linkedSnagAssignedTo: 'user-b' },
        ],
      });

      const pins = await svc.getPins(companyId, 'project-1', drawingId);

      expect(pins.map((p: Record<string, unknown>) => p.assignedTo)).toEqual(['user-a', 'user-b']);
    });

    it('passes pin_purpose straight through as purpose, so Floor Plans and the Buildlense Captures plan page can each filter the other out', async () => {
      const { svc } = makeService({
        withTenantResult: [
          { locationId: 'pin-1', name: 'A', posXNorm: 0.1, posYNorm: 0.1, pageNumber: 1, captureCount: 0, pinPurpose: 'issue' },
          { locationId: 'pin-2', name: 'B', posXNorm: 0.4, posYNorm: 0.6, pageNumber: 1, captureCount: 0, pinPurpose: 'camera_location' },
        ],
      });

      const pins = await svc.getPins(companyId, 'project-1', drawingId);

      expect(pins.map((p: Record<string, unknown>) => p.purpose)).toEqual(['issue', 'camera_location']);
    });
  });
});

// getUploadUrl() never had a client-declared size to check (it only takes a
// filename); create() is the sole place where a drawing's storage key is
// ever persisted, so real size enforcement happens there against the
// object actually sitting in storage. Also covers the project-ownership
// check that was previously entirely absent (drawings.controller.ts has no
// @RequireProjectPermission gate at all).
describe('DrawingsService upload enforcement', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';

  function makeUploadService(opts: {
    projectExists?: boolean;
    actualSizeBytes: number | null;
  }) {
    const projectExists = opts.projectExists ?? true;
    const withTenant = jest.fn()
      .mockResolvedValueOnce(projectExists ? [{ id: projectId }] : [])
      .mockResolvedValueOnce([{ id: 'drawing-1', title: 'Level 3 Plan' }]);
    const db = { withTenant };
    const getObjectSize = jest.fn().mockResolvedValue(opts.actualSizeBytes);
    const deleteIfExists = jest.fn().mockResolvedValue(undefined);
    const generateKey = jest.fn().mockReturnValue('company-1/drawings/project-1/plan.pdf');
    const getUploadUrl = jest.fn().mockResolvedValue({ uploadUrl: 'https://presigned.example/put' });
    const storage = { getObjectSize, deleteIfExists, generateKey, getUploadUrl };
    const issues = {};
    const svc = new DrawingsService(
      db as unknown as DatabaseService,
      storage as unknown as StorageService,
      issues as unknown as IssuesService,
      RiskEntitySync.disabled,
    );
    return { svc, getObjectSize, deleteIfExists, getUploadUrl };
  }

  describe('getUploadUrl', () => {
    it("rejects a project that does not belong to the caller's company", async () => {
      const { svc, getUploadUrl } = makeUploadService({ projectExists: false, actualSizeBytes: 1024 });
      await expect(svc.getUploadUrl(companyId, 'someone-elses-project', 'plan.pdf')).rejects.toThrow(NotFoundException);
      expect(getUploadUrl).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    const baseDto = { title: 'Level 3 Plan', storageKey: 'company-1/drawings/project-1/plan.pdf' };

    it('registers a drawing whose real uploaded size is within the 100 MB limit', async () => {
      const { svc, deleteIfExists } = makeUploadService({ actualSizeBytes: 10 * 1024 * 1024 });
      const drawing = await svc.create(companyId, projectId, 'user-1', baseDto);
      expect(drawing).toEqual({ id: 'drawing-1', title: 'Level 3 Plan' });
      expect(deleteIfExists).not.toHaveBeenCalled();
    });

    it('rejects and deletes an uploaded drawing that exceeds the 100 MB limit', async () => {
      const { svc, deleteIfExists } = makeUploadService({ actualSizeBytes: 101 * 1024 * 1024 });
      await expect(svc.create(companyId, projectId, 'user-1', baseDto)).rejects.toThrow(BadRequestException);
      expect(deleteIfExists).toHaveBeenCalledWith(baseDto.storageKey);
    });

    it('rejects registration when the declared storage key was never actually uploaded', async () => {
      const { svc, deleteIfExists } = makeUploadService({ actualSizeBytes: null });
      await expect(svc.create(companyId, projectId, 'user-1', baseDto)).rejects.toThrow(BadRequestException);
      expect(deleteIfExists).not.toHaveBeenCalled();
    });

    it("rejects registration against a project that does not belong to the caller's company", async () => {
      const { svc, getObjectSize } = makeUploadService({ projectExists: false, actualSizeBytes: 1024 });
      await expect(svc.create(companyId, 'someone-elses-project', 'user-1', baseDto)).rejects.toThrow(NotFoundException);
      expect(getObjectSize).not.toHaveBeenCalled();
    });
  });
});

// H-1 regression (KNOWN_ISSUES_AND_REMEDIATION.md): findOne/linkCapture/
// unlinkCapture/getPins used to scope their drawing lookup only by
// company_id; a user authorized for Project A could fetch Project B's
// drawing (findOne hands back a live presigned download URL) or mutate its
// pins by supplying Project B's own drawingId. Each test below proves both
// halves: the real project succeeds, the wrong one is rejected.
describe('DrawingsService H-1: same-company cross-project access is rejected', () => {
  const companyId = 'company-1';
  const drawingId = 'drawing-1';
  const REAL_PROJECT = 'project-A';
  const OTHER_PROJECT = 'project-B';

  // Only returns a row when the query's bound values include REAL_PROJECT;
  //, i.e. the drawing belongs to REAL_PROJECT, so a lookup
  // under OTHER_PROJECT must come back empty.
  function makeProjectScopedDb(extra: (text: string) => unknown[] | undefined = () => undefined) {
    const query = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('FROM drawings')) {
        return Promise.resolve(values.includes(REAL_PROJECT) ? [{ id: drawingId, projectId: REAL_PROJECT, storageKey: 'key.pdf', captureLinks: [] }] : []);
      }
      // assertCaptureInProject's own ownership check (linkCapture): same
      // REAL_PROJECT-gated shape as the drawings branch above.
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

  function makeSvc(db: DatabaseService, storage: Partial<StorageService> = {}, risk?: { removeEntityNode: jest.Mock }) {
    return new DrawingsService(db, storage as unknown as StorageService, {} as unknown as IssuesService, risk ? new RiskEntitySync(risk as unknown as RiskService) : RiskEntitySync.disabled);
  }

  it('findOne: succeeds under the real project, rejects the same drawingId under another project', async () => {
    const { db } = makeProjectScopedDb();
    const svc = makeSvc(db, { getReadUrl: jest.fn().mockResolvedValue('https://presigned.example/read') });

    await expect(svc.findOne(companyId, REAL_PROJECT, drawingId)).resolves.toMatchObject({ id: drawingId });
    await expect(svc.findOne(companyId, OTHER_PROJECT, drawingId)).rejects.toThrow(NotFoundException);
  });

  it('linkCapture: succeeds under the real project, rejects the same drawingId under another project', async () => {
    const { db } = makeProjectScopedDb((text) => (text.includes('INSERT INTO capture_drawing_links') ? [{ id: 'link-1' }] : undefined));
    const svc = makeSvc(db);
    const dto = { captureId: 'capture-1', posXNorm: 0.5, posYNorm: 0.5 };

    await expect(svc.linkCapture(companyId, REAL_PROJECT, drawingId, 'user-1', dto)).resolves.toBeDefined();
    await expect(svc.linkCapture(companyId, OTHER_PROJECT, drawingId, 'user-1', dto)).rejects.toThrow(NotFoundException);
  });

  // H-1 follow-up: the drawing itself can be in the right project while the
  // *capture* being linked belongs to a different one in the same company;
  // a parent-only check (the test above) doesn't cover this case. This
  // mock, unlike makeProjectScopedDb, keys off the table queried rather
  // than which project id was bound, so it can tell "the drawing is fine"
  // apart from "this particular capture is not."
  it('linkCapture: rejects a same-company capture that belongs to a different project, and writes no link', async () => {
    const insertSpy = jest.fn();
    const query = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FROM drawings')) return Promise.resolve([{ id: drawingId }]);
      if (text.includes('FROM captures')) return Promise.resolve([]); // capture exists, but not in this project
      if (text.includes('INSERT INTO capture_drawing_links')) { insertSpy(); return Promise.resolve([{ id: 'link-1' }]); }
      return Promise.resolve([]);
    });
    const db = { withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query)) } as unknown as DatabaseService;
    const svc = makeSvc(db);
    const dto = { captureId: 'capture-from-other-project', posXNorm: 0.5, posYNorm: 0.5 };

    await expect(svc.linkCapture(companyId, REAL_PROJECT, drawingId, 'user-1', dto)).rejects.toThrow(NotFoundException);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it('unlinkCapture: succeeds under the real project, rejects the same drawingId under another project', async () => {
    const { db } = makeProjectScopedDb((text) => (text.includes('DELETE FROM capture_drawing_links') ? [] as unknown[] : undefined));
    // The DELETE itself reports a row count, not an array; stub it directly.
    (db.withTenant as jest.Mock).mockImplementation((_companyId: string, fn: (sql: unknown) => unknown) => {
      const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        if (text.includes('FROM drawings')) {
          return Promise.resolve(values.includes(REAL_PROJECT) ? [{ id: drawingId }] : []);
        }
        if (text.includes('DELETE FROM capture_drawing_links')) return Promise.resolve({ count: 1 });
        return Promise.resolve([]);
      });
      return fn(sql);
    });
    const svc = makeSvc(db);

    await expect(svc.unlinkCapture(companyId, REAL_PROJECT, drawingId, 'capture-1')).resolves.toBeDefined();
    await expect(svc.unlinkCapture(companyId, OTHER_PROJECT, drawingId, 'capture-1')).rejects.toThrow(NotFoundException);
  });

  // The real production bug this covers: delete() never told the Risk
  // Engine a drawing was gone, so its risk node (if any), signals and
  // graph edges survived forever -- including through a full Risk
  // Intelligence "Refresh", which only ever upserts from drawings that
  // still exist and never removes one for a drawing that doesn't.
  it('delete: removes the drawing\'s risk graph node after a successful delete', async () => {
    const db = {
      withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => {
        const sql = jest.fn((strings: TemplateStringsArray) => {
          const text = strings.join('?');
          if (text.includes('SELECT storage_key')) return Promise.resolve([{ storageKey: null, thumbnailKey: null }]);
          if (text.includes('DELETE FROM drawings')) return Promise.resolve({ count: 1 });
          return Promise.resolve([]);
        });
        return fn(sql);
      }),
    } as unknown as DatabaseService;
    const risk = { removeEntityNode: jest.fn().mockResolvedValue(undefined) };
    const svc = makeSvc(db, {}, risk);

    await svc.delete(companyId, REAL_PROJECT, drawingId);

    expect(risk.removeEntityNode).toHaveBeenCalledWith(companyId, 'drawing', drawingId);
  });

  it('delete: a risk node removal failure never fails or blocks the delete itself', async () => {
    const db = {
      withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => {
        const sql = jest.fn((strings: TemplateStringsArray) => {
          const text = strings.join('?');
          if (text.includes('SELECT storage_key')) return Promise.resolve([{ storageKey: null, thumbnailKey: null }]);
          if (text.includes('DELETE FROM drawings')) return Promise.resolve({ count: 1 });
          return Promise.resolve([]);
        });
        return fn(sql);
      }),
    } as unknown as DatabaseService;
    const risk = { removeEntityNode: jest.fn().mockRejectedValue(new Error('graph exploded')) };
    const svc = makeSvc(db, {}, risk);

    await expect(svc.delete(companyId, REAL_PROJECT, drawingId)).resolves.toBeUndefined();
  });

  it('delete: never calls risk removal when no RiskService was provided', async () => {
    const db = {
      withTenant: jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => {
        const sql = jest.fn((strings: TemplateStringsArray) => {
          const text = strings.join('?');
          if (text.includes('SELECT storage_key')) return Promise.resolve([{ storageKey: null, thumbnailKey: null }]);
          if (text.includes('DELETE FROM drawings')) return Promise.resolve({ count: 1 });
          return Promise.resolve([]);
        });
        return fn(sql);
      }),
    } as unknown as DatabaseService;
    const svc = makeSvc(db); // no risk arg at all, same as every pre-existing call site in this file

    await expect(svc.delete(companyId, REAL_PROJECT, drawingId)).resolves.toBeUndefined();
  });

  it('getPins: succeeds under the real project, rejects the same drawingId under another project', async () => {
    const { db } = makeProjectScopedDb();
    const svc = makeSvc(db, { resolveUrls: jest.fn().mockResolvedValue(new Map()) });

    await expect(svc.getPins(companyId, REAL_PROJECT, drawingId)).resolves.toEqual([]);
    await expect(svc.getPins(companyId, OTHER_PROJECT, drawingId)).rejects.toThrow(NotFoundException);
  });
});

describe('DrawingsService.getRevisionActivity', () => {
  // Tenancy: the AI assistant's change counts must only ever see the session
  // company's rows for the route project, exactly like findAll().
  it('runs inside the tenant transaction and filters by the given project and company', async () => {
    const rows = [{ id: 'd1', drawingNumber: 'A-1', revision: 'A' }];
    const sql = jest.fn().mockResolvedValue(rows);
    const db = { withTenant: jest.fn((_company: string, fn: (s: unknown) => unknown) => fn(sql)) } as unknown as DatabaseService;
    const svc = new DrawingsService(db, {} as unknown as StorageService, {} as unknown as IssuesService, RiskEntitySync.disabled);

    await expect(svc.getRevisionActivity('company-1', 'project-1')).resolves.toBe(rows);

    expect(db.withTenant).toHaveBeenCalledWith('company-1', expect.any(Function));
    const [strings, ...values] = sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(values).toEqual(['project-1', 'company-1']);
    const query = strings.join('?');
    expect(query).toMatch(/d\.project_id = \?/);
    expect(query).toMatch(/d\.company_id = \?/);
    expect(query).not.toMatch(/is_current/);   // history needs superseded rows too
    expect(query).toMatch(/LIMIT 5000/);
  });
});
