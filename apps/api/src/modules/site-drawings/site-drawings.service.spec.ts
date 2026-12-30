import { resolveDocumentScope } from './document-scope';
import type { CompanyRole } from '@engineeringos/types';
import { NotFoundException, BadRequestException, ForbiddenException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { SiteDrawingsService } from './site-drawings.service';
import { SiteDrawingDownloadsService, INTERNAL_SYSTEM_ACCESS } from './site-drawing-downloads.service';
import { SiteDrawingOfflinePackagesService } from './site-drawing-offline-packages.service';
import { SiteDrawingOrgMappingsService } from './site-drawing-org-mappings.service';
import { SiteDrawingDashboardService } from './site-drawing-dashboard.service';
import { SiteDrawingWatchersService } from './site-drawing-watchers.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import { SiteDrawingLocalAdapter } from './adapters/local-adapter';
import { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import type { SiteDrawingSharePointAdapter } from './adapters/sharepoint-adapter';
import type { NotificationsService } from '../notifications/notifications.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import { resolveIncomingRevision } from './drawing-identity';

// Identity decisions are made by the central resolver (drawing-identity.ts) and are proven against a real
// database in drawing-identity.db.spec.ts / drawing-number.db.spec.ts. These unit tests stub it and check
// what the SERVICE does around it: size guard, hashing, mapping, notifications, orphan cleanup.
jest.mock('./drawing-identity', () => ({ resolveIncomingRevision: jest.fn() }));
const resolved = (o: Record<string, unknown>) => (resolveIncomingRevision as jest.Mock).mockResolvedValueOnce({
  outcome: 'created', drawingId: 'drawing-1', revisionId: 'revision-1', currentRevisionId: 'revision-1', currentRevisionNumber: 'A',
  storedRevisionNumber: 'A', supersededRevisionId: null, uploadedFileUnused: false, reason: 'ok', ...o,
});
const drawingRow = (o: Record<string, unknown> = {}) => ({ id: 'drawing-1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', currentRevisionId: 'revision-1', currentWorkflowStatus: 'UNDER_REVIEW', currentIsSuperseded: false, ...o });
const revisionRow = (o: Record<string, unknown> = {}) => ({ id: 'revision-1', revisionNumber: 'A', workflowStatus: 'UNDER_REVIEW', isSuperseded: false, ...o });

type WithTenantCallback = (sql: unknown) => unknown;

// A "step" models one this.db.withTenant(companyId, ...) call, in the exact
// order the service under test issues them; single() for a call whose
// callback issues exactly one statement (`sql => sql\`...\``), multi() for a
// call whose async callback issues several in sequence (SELECT, INSERT,
// conditional UPDATE, final UPDATE, ...). Mirrors DrawingsService's own
// spec file's call-count-aware mocking convention, extended to also handle
// a multi-statement callback body.
function single(result: unknown) {
  return (callback: WithTenantCallback) => callback(() => Promise.resolve(result));
}

function multi(results: unknown[]) {
  return (callback: WithTenantCallback) => {
    let i = 0;
    const sql = Object.assign(() => Promise.resolve(results[i++] ?? []), { unsafe: (s: string) => s });
    return callback(sql);
  };
}

// A light register member (loadRegisterMembers projection) and its full joined row (loadDrawingRows).
const member = (id: string, key: string, o: Record<string, unknown> = {}) => ({
  id, numberKey: key, drawingNumber: key.toUpperCase(), createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'),
  discipline: null, buildingOrZone: null, floorOrLevel: null, responsibleSubcontractor: null, currentWorkflowStatus: 'UNKNOWN',
  currentIsSuperseded: false, currentRevisionId: `rev-${id}`, currentRevisionLabel: '00', currentRevisionCreatedAt: new Date('2026-01-01'), searchMatch: true, ...o,
});
const fullRow = (id: string, number: string, o: Record<string, unknown> = {}) => ({
  id, companyId: 'company-1', projectId: 'project-1', drawingNumber: number, drawingTitle: 'T', discipline: null, buildingOrZone: null, floorOrLevel: null,
  sourceProvider: 'internal', sourceFileId: `f-${id}`, sourceWebUrl: null, currentRevisionId: `rev-${id}`, currentWorkflowStatus: 'UNKNOWN',
  currentIsSuperseded: false, createdBy: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  revisionId: `rev-${id}`, revisionNumber: '00', revisionWorkflowStatus: 'UNKNOWN', sourceStatusRaw: null, issueDate: null, sourceModifiedAt: null,
  lastVerifiedAt: null, contentHash: null, storageKey: 'k', sourceRevisionId: null, revisionSourceWebUrl: null, fileSizeBytes: 1, supersedesRevisionId: null,
  isSuperseded: false, offlineEligibility: true, synchronizationStatus: 'NOT_APPLICABLE', uploadedBy: null, documentClassification: 'CONSTRUCTION',
  suitabilityCode: null, extractionStatus: 'MANUAL', extractedFieldsRaw: null, importBatchId: null, reviewNotes: null,
  revisionCreatedAt: '2026-01-01T00:00:00Z', revisionUpdatedAt: '2026-01-01T00:00:00Z', ...o,
});

describe('SiteDrawingsService', () => {
  const companyId = 'company-1';
  const projectId = 'project-1';
  const userId = 'user-1';
  const drawingId = 'drawing-1';

  function makeService(withTenantSteps: ((callback: WithTenantCallback) => unknown)[]) {
    let call = 0;
    const withTenant = jest.fn((_companyId: string, callback: WithTenantCallback) => {
      const step = withTenantSteps[call];
      call += 1;
      if (!step) throw new Error(`withTenant called more times (${call}) than this test provided steps for`);
      return step(callback);
    });
    const db = { withTenant } as unknown as DatabaseService;
    const storage = {
      getObjectSize: jest.fn().mockResolvedValue(1024),
      deleteIfExists: jest.fn().mockResolvedValue(undefined),
      getReadUrl: jest.fn().mockResolvedValue('https://signed.example/file.pdf'),
      generateKey: jest.fn().mockReturnValue('company-1/documents/project-1/abc.pdf'),
      getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://upload.example', storageKey: 'key' }),
      download: jest.fn().mockResolvedValue(Buffer.from('')),
    } as unknown as StorageService;
    const localAdapter = new SiteDrawingLocalAdapter();
    const sharePointAdapter = { provider: 'sharepoint' } as unknown as SiteDrawingSharePointAdapter; // unused by any test here; satisfies the registry's constructor only
    const adapters = new SiteDrawingAdapterRegistry(localAdapter, sharePointAdapter);
    const create = jest.fn().mockResolvedValue(undefined);
    const notifications = { create } as unknown as NotificationsService;
    const extractDrawingStructure = jest.fn().mockResolvedValue({
      pageCount: 1, pageWidth: 0, pageHeight: 0, pageRotationDegrees: 0,
      regions: [], wholePageNativeText: '', wholePageOcrText: null, wholePageOcrConfidence: null,
    });
    const aiClient = { extractDrawingStructure } as unknown as AiClientService;
    const afterCommit = jest.fn().mockResolvedValue(undefined);
    return {
      svc: new SiteDrawingsService(db, storage, adapters, aiClient, { afterCommit } as never),
      // File delivery and offline packages moved to their own services; they share the same db/storage doubles,
      // so the withTenant steps a test provides are consumed in the same order as before.
      downloads: new SiteDrawingDownloadsService(db, storage, adapters),
      offline: new SiteDrawingOfflinePackagesService(db),
      // Org mappings, dashboard counts and per-person notifications moved out too, on the same doubles.
      orgMappings: new SiteDrawingOrgMappingsService(db),
      dashboard: new SiteDrawingDashboardService(db),
      watchers: new SiteDrawingWatchersService(db, notifications),
      withTenant, storage, notificationsCreate: create, extractDrawingStructure, afterCommit,
    };
  }

  describe('addRevision', () => {
    it('acceptance test 5: a newer revision goes through the resolver, becomes current, and hands its outbox events to the worker (no direct notification)', async () => {
      resolved({ outcome: 'revision_added', revisionId: 'revision-new', currentRevisionId: 'revision-new', supersededRevisionId: 'revision-old', storedRevisionNumber: 'C' });
      const { svc, notificationsCreate, afterCommit } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        single([drawingRow({ id: drawingId })]), // SELECT existing drawing (identity = its number)
        multi([[drawingRow({ id: drawingId, currentRevisionId: 'revision-new', currentWorkflowStatus: 'APPROVED_FOR_CONSTRUCTION' })], [revisionRow({ id: 'revision-new', revisionNumber: 'C', workflowStatus: 'APPROVED_FOR_CONSTRUCTION' })]]),
      ]);

      const result = await svc.addRevision(companyId, projectId, drawingId, userId, {
        revisionNumber: 'C', workflowStatus: 'APPROVED_FOR_CONSTRUCTION', storageKey: 'company-1/documents/project-1/key.pdf',
      });

      expect(resolveIncomingRevision).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
        projectId, drawingNumber: 'A-101', revisionNumber: 'C', origin: 'manual', sourceProvider: 'internal',
      }));
      expect(result.currentRevision?.id).toBe('revision-new');
      expect(result.resolution).toMatchObject({ outcome: 'revision_added' });
      expect(notificationsCreate).not.toHaveBeenCalled(); // the legacy direct path no longer exists
      expect(afterCommit).toHaveBeenCalledTimes(1);
    });

    it('rejects a file that exceeds the size limit and deletes the orphaned upload', async () => {
      const { svc, storage } = makeService([single([{ id: projectId }])]);
      (storage.getObjectSize as jest.Mock).mockResolvedValue(500 * 1024 * 1024);

      await expect(
        svc.addRevision(companyId, projectId, drawingId, userId, { revisionNumber: 'C', workflowStatus: 'UNDER_REVIEW', storageKey: 'company-1/documents/project-1/key.pdf' }),
      ).rejects.toThrow(BadRequestException);
      expect(storage.deleteIfExists).toHaveBeenCalledWith('company-1/documents/project-1/key.pdf');
    });

    it('re-adding the same revision is a reported no-op (no error, no notification, no new revision) and the orphaned upload is removed', async () => {
      resolved({ outcome: 'unchanged', revisionId: 'revision-1', uploadedFileUnused: true, reason: 'Identical file already stored as revision C; no duplicate revision created.' });
      const { svc, storage, notificationsCreate } = makeService([
        single([{ id: projectId }]), single([drawingRow({ id: drawingId })]),
        multi([[drawingRow({ id: drawingId })], [revisionRow()]]),
      ]);
      const out = await svc.addRevision(companyId, projectId, drawingId, userId, { revisionNumber: 'c', workflowStatus: 'UNDER_REVIEW', storageKey: 'company-1/documents/project-1/key.pdf' });
      expect(out.resolution).toMatchObject({ outcome: 'unchanged' });
      expect(storage.deleteIfExists).toHaveBeenCalledWith('company-1/documents/project-1/key.pdf');
      expect(notificationsCreate).not.toHaveBeenCalled();
    });

    it('404s for a drawing outside this project', async () => {
      const { svc } = makeService([single([{ id: projectId }]), single([])]);
      await expect(svc.addRevision(companyId, projectId, 'nope', userId, { revisionNumber: 'C', workflowStatus: 'UNDER_REVIEW', storageKey: 'company-1/documents/project-1/key.pdf' })).rejects.toThrow(NotFoundException);
    });
  });

  describe('setWorkflowStatus', () => {
    const revisionId = 'revision-1';

    it('404s when the revision does not exist on this drawing/project', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([[], []]), // snapshot before; UPDATE ... RETURNING * -- nothing matched
      ]);
      await expect(svc.setWorkflowStatus(companyId, projectId, drawingId, revisionId, 'APPROVED', userId)).rejects.toThrow(NotFoundException);
    });

    it('updates the drawing\'s own current status when this is its current revision, and hands the outbox event to the worker (no direct notification)', async () => {
      const { svc, withTenant, notificationsCreate, afterCommit } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [], // snapshot before (drawing not yet in the outbox world)
          [{ id: revisionId, revisionNumber: 'B', workflowStatus: 'APPROVED' }], // UPDATE revision RETURNING *
          [{ currentRevisionId: revisionId, drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan' }], // SELECT drawing
          [], // UPDATE site_drawings.current_workflow_status
          [], // snapshot after (unchanged result: no event to write)
        ]),
      ]);

      const result = await svc.setWorkflowStatus(companyId, projectId, drawingId, revisionId, 'APPROVED', userId);

      expect(result.workflowStatus).toBe('APPROVED');
      expect(withTenant).toHaveBeenCalledTimes(2);
      expect(notificationsCreate).not.toHaveBeenCalled();
      expect(afterCommit).toHaveBeenCalledTimes(1);
    });
  });

  describe('bulkDelete', () => {
    it('reports each failed id with its reason, and hides server faults behind a generic one', async () => {
      const { svc } = makeService([]);
      jest.spyOn(svc, 'delete').mockImplementation(async (_c, _p, id) => {
        if (id === 'gone') throw new NotFoundException('Drawing gone not found.');
        if (id === 'boom') throw new Error('connection reset');
        return { message: 'ok' } as never;
      });

      const result = await svc.bulkDelete(companyId, projectId, ['ok', 'gone', 'boom']);

      expect(result).toEqual({
        deleted: 1,
        failed: 2,
        failures: [
          { id: 'gone', reason: 'Drawing gone not found.' },
          { id: 'boom', reason: 'Unexpected error; see server logs.' },
        ],
      });
    });
  });

  describe('bulkSetWorkflowStatus', () => {
    it('updates every drawing\'s current revision, reusing setWorkflowStatus per drawing', async () => {
      const drawingA = 'drawing-a';
      const drawingB = 'drawing-b';
      const revisionA = 'revision-a';
      const revisionB = 'revision-b';

      const { svc, withTenant } = makeService([
        single([{ id: projectId }]), // bulkSetWorkflowStatus's own assertProjectBelongsToCompany
        single([
          { id: drawingA, currentRevisionId: revisionA },
          { id: drawingB, currentRevisionId: revisionB },
        ]), // SELECT id, current_revision_id FROM site_drawings WHERE id = ANY(...)

        // setWorkflowStatus(drawingA, revisionA)
        single([{ id: projectId }]),
        multi([
          [], // snapshot before (drawing not yet in the outbox world)
          [{ id: revisionA, revisionNumber: 'A', workflowStatus: 'APPROVED' }],
          [{ currentRevisionId: revisionA, drawingNumber: 'A-101', drawingTitle: 'Plan A' }],
          [],
          [],
        ]),

        // setWorkflowStatus(drawingB, revisionB)
        single([{ id: projectId }]),
        multi([
          [], // snapshot before (drawing not yet in the outbox world)
          [{ id: revisionB, revisionNumber: 'B', workflowStatus: 'APPROVED' }],
          [{ currentRevisionId: revisionB, drawingNumber: 'B-101', drawingTitle: 'Plan B' }],
          [],
          [],
        ]),
      ]);

      const result = await svc.bulkSetWorkflowStatus(companyId, projectId, [drawingA, drawingB], 'APPROVED', userId);

      expect(result).toEqual({ updated: 2, failed: 0, failures: [] });
      expect(withTenant).toHaveBeenCalledTimes(6);
    });

    it('counts a drawing with no current revision as failed, without blocking the rest of the batch', async () => {
      const drawingA = 'drawing-a';
      const drawingB = 'drawing-no-revision';
      const revisionA = 'revision-a';

      const { svc } = makeService([
        single([{ id: projectId }]),
        single([{ id: drawingA, currentRevisionId: revisionA }]), // drawingB not found / has no current revision

        single([{ id: projectId }]),
        multi([
          [], // snapshot before (drawing not yet in the outbox world)
          [{ id: revisionA, revisionNumber: 'A', workflowStatus: 'REJECTED' }],
          [{ currentRevisionId: revisionA, drawingNumber: 'A-101', drawingTitle: 'Plan A' }],
          [],
          [], [{ ok: false }],
        ]),
        single([]),
      ]);

      const result = await svc.bulkSetWorkflowStatus(companyId, projectId, [drawingA, drawingB], 'REJECTED', userId);

      expect(result).toEqual({ updated: 1, failed: 1, failures: [{ id: drawingB, reason: 'Drawing not found, or it has no current revision.' }] });
    });
  });

  // User test 19 Dec 2026: the same import email reached one person twice
  // (the import job retries when a later step fails).
  describe('notifyUser oncePerResource', () => {
    it('does not notify the same person twice about the same import', async () => {
      const { watchers, notificationsCreate: create } = makeService([single([{ x: 1 }])]);
      await watchers.notifyUser(companyId, projectId, 'user-1', { type: 'site_drawing_import_completed', title: 't', resourceType: 'site_drawing_import_batch', resourceId: 'batch-1', oncePerResource: true });
      expect(create).not.toHaveBeenCalled();
    });
    it('notifies when there is no earlier notice, without passing the option on', async () => {
      const { watchers, notificationsCreate: create } = makeService([single([])]);
      await watchers.notifyUser(companyId, projectId, 'user-1', { type: 'site_drawing_import_completed', title: 't', resourceType: 'site_drawing_import_batch', resourceId: 'batch-1', oncePerResource: true });
      expect(create).toHaveBeenCalledWith(companyId, expect.not.objectContaining({ oncePerResource: true }));
    });
  });

  describe('notify-me (watchers)', () => {
    describe('isWatchingDrawing', () => {
      it('returns true (the default) when no mute row exists', async () => {
        const { watchers } = makeService([
          single([{ id: projectId }]),
          single([]), // SELECT ... site_drawing_notification_mutes -- no row
        ]);
        await expect(watchers.isWatchingDrawing(companyId, projectId, drawingId, userId)).resolves.toBe(true);
      });

      it('returns false once a mute row exists', async () => {
        const { watchers } = makeService([
          single([{ id: projectId }]),
          single([{ '?column?': 1 }]), // a mute row was found
        ]);
        await expect(watchers.isWatchingDrawing(companyId, projectId, drawingId, userId)).resolves.toBe(false);
      });
    });

    describe('setWatchingDrawing', () => {
      it('404s for a drawing outside this project', async () => {
        const { watchers } = makeService([
          single([{ id: projectId }]),
          multi([[]]), // SELECT id FROM site_drawings -- nothing matched
        ]);
        await expect(watchers.setWatchingDrawing(companyId, projectId, drawingId, userId, false)).rejects.toThrow(NotFoundException);
      });

      it('muting deletes any existing mute-exception row (idempotent re-mute) and reports notifying:false', async () => {
        const { watchers, withTenant } = makeService([
          single([{ id: projectId }]),
          multi([
            [{ id: drawingId }], // SELECT id FROM site_drawings
            [], // DELETE/INSERT into site_drawing_notification_mutes
          ]),
        ]);
        const result = await watchers.setWatchingDrawing(companyId, projectId, drawingId, userId, false);
        expect(result).toEqual({ notifying: false });
        expect(withTenant).toHaveBeenCalledTimes(2);
      });

      it('re-enabling reports notifying:true', async () => {
        const { watchers } = makeService([
          single([{ id: projectId }]),
          multi([[{ id: drawingId }], []]),
        ]);
        const result = await watchers.setWatchingDrawing(companyId, projectId, drawingId, userId, true);
        expect(result).toEqual({ notifying: true });
      });
    });
  });

  describe('getAuthorizedDownloadUrl', () => {
    it('throws NotFoundException for a revision outside the given project (no cross-project leak)', async () => {
      const { downloads } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        single([]), // revision lookup finds nothing
      ]);

      await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-x', 'view', 'technical_manager')).rejects.toThrow(NotFoundException);
    });

    it('returns a short-lived (5 min) presigned URL and the revision\'s workflow status, and writes an access-audit row', async () => {
      const { downloads, storage, withTenant } = makeService([
        single([{ id: projectId }]),
        single([{ id: 'revision-1', drawingId: 'drawing-1', storageKey: 'key.pdf', workflowStatus: 'APPROVED_FOR_CONSTRUCTION', isSuperseded: false }]),
        single([]), // logical-group lookup (no legacy duplicates)
        single([]), // writeAccessAudit's own withTenant call
      ]);

      const result = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'technical_manager');

      expect(result.expiresInSeconds).toBe(300);
      expect(result.workflowStatus).toBe('APPROVED_FOR_CONSTRUCTION');
      expect(storage.getReadUrl).toHaveBeenCalledWith('key.pdf', 300);
      expect(withTenant).toHaveBeenCalledTimes(4);
    });

    describe('superseded revisions: view-only, watermarked, original never exposed', () => {
      const supersededRow = { id: 'revision-1', drawingId: 'drawing-1', storageKey: 'orig/key.pdf', revisionNumber: '00', contentHash: 'abcdef0123456789ff', workflowStatus: 'SUPERSEDED', isSuperseded: true };
      const COPY_KEY = 'company-1/derived/project-1/superseded-view-revision-1-abcdef0123456789.pdf';
      async function realPdf(): Promise<Buffer> {
        const { PDFDocument } = await import('pdf-lib');
        const doc = await PDFDocument.create(); doc.addPage([600, 400]);
        return Buffer.from(await doc.save());
      }

      it('"view" returns the URL of a separate watermarked copy, never the original file', async () => {
        const { downloads, storage } = makeService([
          single([{ id: projectId }]), single([supersededRow]),
          single([{ id: 'drawing-1', drawingNumber: 'A-101' }]), // drawing lookup for the watermark text
          single([]), // writeAccessAudit
        ]);
        (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null); // no cached copy yet
        (storage.download as jest.Mock).mockResolvedValue(await realPdf());
        (storage as unknown as { upload: jest.Mock }).upload = jest.fn().mockResolvedValue(undefined);

        const result = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'technical_manager');

        expect(result).toMatchObject({ isSuperseded: true, watermarked: true, expiresInSeconds: 300 });
        expect(storage.download).toHaveBeenCalledWith('orig/key.pdf');
        expect((storage as unknown as { upload: jest.Mock }).upload).toHaveBeenCalledWith(COPY_KEY, expect.any(Buffer), 'application/pdf');
        expect(storage.getReadUrl).toHaveBeenCalledTimes(1);
        expect(storage.getReadUrl).toHaveBeenCalledWith(COPY_KEY, 300);
        expect(storage.getReadUrl).not.toHaveBeenCalledWith('orig/key.pdf', expect.anything()); // the original is never signed
      });

      it('reuses an already generated watermarked copy', async () => {
        const { downloads, storage } = makeService([single([{ id: projectId }]), single([supersededRow]), single([])]);
        (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(1234);
        await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'technical_manager');
        expect(storage.download).not.toHaveBeenCalled();
        expect(storage.getReadUrl).toHaveBeenCalledWith(COPY_KEY, 300);
      });

      it('fails closed (503) when the watermarked copy cannot be produced: the original is NOT served instead', async () => {
        const { downloads, storage } = makeService([single([{ id: projectId }]), single([supersededRow]), single([{ id: 'drawing-1', drawingNumber: 'A-101' }])]);
        (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
        (storage.download as jest.Mock).mockResolvedValue(Buffer.from('this is not a pdf'));
        await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'technical_manager')).rejects.toThrow(ServiceUnavailableException);
        expect(storage.getReadUrl).not.toHaveBeenCalled();
      });

      it('a CURRENT revision VIEW still gets its original, un-watermarked file', async () => {
        const { downloads, storage } = makeService([single([{ id: projectId }]), single([{ ...supersededRow, isSuperseded: false, workflowStatus: 'APPROVED_FOR_CONSTRUCTION' }]), single([]), single([])]);
        const result = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'technical_manager');
        expect(result).toMatchObject({ isSuperseded: false, watermarked: false, expiresInSeconds: 300 });
        expect(storage.getReadUrl).toHaveBeenCalledWith('orig/key.pdf', 300);
      });

      describe('EDAR: a current Site Drawing is handed out only as the controlled copy', () => {
        const drawingRow = { ...supersededRow, isSuperseded: false, workflowStatus: 'APPROVED', documentClassification: 'NONE', documentCategory: 'SITE_DRAWING', m4ReleaseStatus: 'PENDING_REVIEW' };
        it('an unreleased drawing downloads as the AMBER copy for the Technical Manager, never the original', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([drawingRow]), single([]), single([])]);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
          (storage.download as jest.Mock).mockResolvedValue(await realPdf());
          (storage as unknown as { upload: jest.Mock }).upload = jest.fn().mockResolvedValue(undefined);
          const result = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager');
          expect(result).toMatchObject({ isSuperseded: false, edarStamp: 'pending', watermarked: true });
          expect((storage as unknown as { upload: jest.Mock }).upload).toHaveBeenCalledWith(expect.stringMatching(/\/derived\/project-1\/edar-revision-1-.*-pending\.pdf$/), expect.any(Buffer), 'application/pdf');
          expect(storage.getReadUrl).not.toHaveBeenCalledWith('orig/key.pdf', expect.anything());
        });
        it('the Construction Team cannot download it, and views only the AMBER copy', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([drawingRow]), single([]), single([{ id: projectId }]), single([drawingRow]), single([]), single([])]);
          await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'project_engineer')).rejects.toThrow(ForbiddenException);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(10);
          const view = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'project_engineer');
          expect(view.edarStamp).toBe('pending');
          expect(storage.getReadUrl).not.toHaveBeenCalledWith('orig/key.pdf', expect.anything());
        });
        it('a file that cannot carry the stamp fails closed (503): the original is NOT served', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([drawingRow]), single([]), single([])]);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
          (storage.download as jest.Mock).mockResolvedValue(Buffer.from('DWG-binary'));
          await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager')).rejects.toThrow(ServiceUnavailableException);
          expect(storage.getReadUrl).not.toHaveBeenCalled();
        });
      });

      describe('DOWNLOAD of a current revision of another category is a stamped copy', () => {
        const currentRow = { ...supersededRow, isSuperseded: false, workflowStatus: 'APPROVED', documentClassification: 'NONE', documentCategory: 'METHOD_STATEMENT' };
        it('writes a stamped copy, serves it, and never signs the original', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([currentRow]), single([]), single([])]);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
          (storage.download as jest.Mock).mockResolvedValue(await realPdf());
          (storage as unknown as { upload: jest.Mock }).upload = jest.fn().mockResolvedValue(undefined);
          const result = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager');
          expect(result).toMatchObject({ isSuperseded: false, expiresInSeconds: 300 });
          const upload = (storage as unknown as { upload: jest.Mock }).upload;
          expect(upload).toHaveBeenCalledWith(expect.stringMatching(/\/derived\/project-1\/download-revision-1-.*approved.*\.pdf$/), expect.any(Buffer), 'application/pdf');
          expect(storage.getReadUrl).not.toHaveBeenCalledWith('orig/key.pdf', expect.anything());
        });
        it('fails closed (503) when the PDF cannot be stamped: the unstamped original is NOT served', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([currentRow]), single([])]);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
          (storage.download as jest.Mock).mockResolvedValue(Buffer.from('%PDF-1.7 truncated garbage'));
          (storage as unknown as { upload: jest.Mock }).upload = jest.fn();
          await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager')).rejects.toThrow(ServiceUnavailableException);
          expect(storage.getReadUrl).not.toHaveBeenCalled();
        });
        it('a file that is not a PDF at all is handed out as it is', async () => {
          const { downloads, storage } = makeService([single([{ id: projectId }]), single([currentRow]), single([]), single([])]);
          (storage as unknown as { getObjectSize: jest.Mock }).getObjectSize.mockResolvedValue(null);
          (storage.download as jest.Mock).mockResolvedValue(Buffer.from('DWG-binary'));
          await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager');
          expect(storage.getReadUrl).toHaveBeenCalledWith('orig/key.pdf', 300);
        });
      });
    });

    it('blocks "download" on a superseded revision -- master spec section 8, enforced server-side', async () => {
      const { downloads, storage } = makeService([
        single([{ id: projectId }]),
        single([{ id: 'revision-1', storageKey: 'key.pdf', workflowStatus: 'SUPERSEDED', isSuperseded: true }]),
      ]);

      await expect(
        downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_manager'),
      ).rejects.toThrow(ForbiddenException);
      expect(storage.getReadUrl).not.toHaveBeenCalled();
    });

    describe('the caller must be explicit: a missing role never switches into the internal bypass', () => {
      const unreleased = { id: 'revision-1', drawingId: 'drawing-1', storageKey: 'orig/key.pdf', revisionNumber: '00', contentHash: 'abcdef0123456789ff',
        workflowStatus: 'APPROVED', isSuperseded: false, documentClassification: 'NONE', documentCategory: 'SITE_DRAWING', m4ReleaseStatus: 'PENDING_REVIEW' };

      it.each(['download', 'view'] as const)('%s with no role is refused (403) before anything is read or signed', async (purpose) => {
        const { downloads, storage, withTenant } = makeService([]);
        await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', purpose, undefined as never)).rejects.toThrow(ForbiddenException);
        await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', purpose, '' as never)).rejects.toThrow(ForbiddenException);
        expect(withTenant).not.toHaveBeenCalled();
        expect(storage.getReadUrl).not.toHaveBeenCalled();
      });

      it('the explicit INTERNAL_SYSTEM_ACCESS caller keeps the server-side bypass of the role checks (share-link source fetch)', async () => {
        const { downloads } = makeService([single([{ id: projectId }]), single([unreleased]), single([]), single([])]);
        const out = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', INTERNAL_SYSTEM_ACCESS);
        // A Construction Team user is refused this same download (see the EDAR tests above); the internal fetch still
        // only ever gets the controlled EDAR copy, never the original.
        expect(out).toMatchObject({ isSuperseded: false, watermarked: true, edarStamp: 'pending' });
      });

      it('the internal marker cannot be forged with a string', async () => {
        const { downloads } = makeService([single([{ id: projectId }]), single([unreleased]), single([])]);
        await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'site-drawing-internal-system-access' as never))
          .rejects.toThrow(ForbiddenException);
      });

      it('an offline package with no role is refused before anything is read', async () => {
        const { offline, withTenant } = makeService([]);
        await expect(offline.startOfflinePackage(companyId, userId, projectId, 'revision-1', undefined as never)).rejects.toThrow(ForbiddenException);
        expect(withTenant).not.toHaveBeenCalled();
      });
    });
  });

  describe('revalidateOfflinePackage', () => {
    it('acceptance test 10: marks an offline package stale once its revision has been superseded', async () => {
      const { offline } = makeService([
        multi([
          [{ id: 'pkg-1', revisionId: 'revision-1', userId, status: 'COMPLETE' }], // SELECT package
          [{ id: 'revision-1', isSuperseded: true, workflowStatus: 'APPROVED_FOR_CONSTRUCTION' }], // SELECT revision
          [{ id: 'pkg-1', status: 'STALE' }], // UPDATE package
        ]),
      ]);

      const result = await offline.revalidateOfflinePackage(companyId, userId, 'pkg-1');

      expect(result.isStale).toBe(true);
      expect(result.package.status).toBe('STALE');
    });

    it('acceptance test 9/10: a withdrawn revision is also flagged stale even if not formally superseded', async () => {
      const { offline } = makeService([
        multi([
          [{ id: 'pkg-1', revisionId: 'revision-1', userId, status: 'COMPLETE' }],
          [{ id: 'revision-1', isSuperseded: false, workflowStatus: 'WITHDRAWN' }],
          [{ id: 'pkg-1', status: 'STALE' }],
        ]),
      ]);

      const result = await offline.revalidateOfflinePackage(companyId, userId, 'pkg-1');
      expect(result.isStale).toBe(true);
    });

    it('leaves a current, approved-for-construction package alone', async () => {
      const { offline } = makeService([
        multi([
          [{ id: 'pkg-1', revisionId: 'revision-1', userId, status: 'COMPLETE' }],
          [{ id: 'revision-1', isSuperseded: false, workflowStatus: 'APPROVED_FOR_CONSTRUCTION' }],
          [{ id: 'pkg-1', status: 'COMPLETE' }],
        ]),
      ]);

      const result = await offline.revalidateOfflinePackage(companyId, userId, 'pkg-1');
      expect(result.isStale).toBe(false);
    });
  });

  describe('extractFields', () => {
    it('rejects a project that does not belong to the caller\'s company', async () => {
      const { svc } = makeService([single([])]);
      await expect(svc.extractFields(companyId, 'someone-elses-project', 'key.pdf')).rejects.toThrow(NotFoundException);
    });

    it('rejects another tenant\'s storage key with 403 and never downloads it or sends it to the AI service', async () => {
      const { svc, storage } = makeService([single([{ id: projectId }])]);
      await expect(svc.extractFields(companyId, projectId, 'company-2/documents/project-9/victim.pdf')).rejects.toThrow(ForbiddenException);
      expect(storage.getObjectSize).not.toHaveBeenCalled();
      expect(storage.deleteIfExists).not.toHaveBeenCalled();
      expect(storage.download).not.toHaveBeenCalled();
    });

    it('rejects when the declared storage key was never actually uploaded', async () => {
      const { svc, storage } = makeService([single([{ id: projectId }])]);
      (storage.getObjectSize as jest.Mock).mockResolvedValue(null);
      await expect(svc.extractFields(companyId, projectId, 'company-1/documents/project-1/key.pdf')).rejects.toThrow(BadRequestException);
    });

    it('returns null (not an error) when nothing at all can be read -- manual entry stays the fallback', async () => {
      const { svc } = makeService([single([{ id: projectId }])]);
      const fields = await svc.extractFields(companyId, projectId, 'company-1/documents/project-1/key.pdf');
      expect(fields).toBeNull();
    });

    it('falls back to the AI service\'s whole-page OCR text when nothing else (no title-block region, no native text) is usable', async () => {
      const { svc, extractDrawingStructure } = makeService([single([{ id: projectId }])]);
      extractDrawingStructure.mockResolvedValue({
        pageCount: 1, pageWidth: 2000, pageHeight: 1500, pageRotationDegrees: 0,
        regions: [], wholePageNativeText: '', wholePageOcrText: 'DRAWING NO: A-101\nREV: B', wholePageOcrConfidence: 0.9,
      });

      const fields = await svc.extractFields(companyId, projectId, 'company-1/documents/project-1/key.pdf');

      expect(fields?.drawingNumber).toBe('A-101');
      expect(fields?.revisionNumber).toBe('B');
      expect(fields?.source).toBe('ocr');
    });

    it('never downloads the whole file: the extractor reads it through a short-lived read URL', async () => {
      const { svc, storage, extractDrawingStructure } = makeService([single([{ id: projectId }])]);
      await svc.extractFields(companyId, projectId, 'company-1/documents/project-1/key.pdf');
      expect(storage.download).not.toHaveBeenCalled();
      expect(storage.getReadUrl).toHaveBeenCalledWith('company-1/documents/project-1/key.pdf', expect.any(Number));
      expect(extractDrawingStructure).toHaveBeenCalled();
    });
  });

  describe('reExtractFields', () => {
    it('404s when the drawing does not exist in this project', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        single([]), // SELECT drawing -- nothing found
      ]);
      await expect(svc.reExtractFields(companyId, projectId, drawingId)).rejects.toThrow(NotFoundException);
    });

    it('rejects a drawing with no current revision at all', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]),
        single([{ id: drawingId, currentRevisionId: null }]),
      ]);
      await expect(svc.reExtractFields(companyId, projectId, drawingId)).rejects.toThrow(BadRequestException);
    });

    it('re-extracts against a LOCALLY stored revision by resolving a fresh read URL from its storageKey', async () => {
      const { svc, storage, extractDrawingStructure } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        single([{ id: drawingId, currentRevisionId: 'revision-1' }]), // SELECT drawing
        single([{ id: 'revision-1', storageKey: 'documents/rev01.pdf' }]), // SELECT revision
      ]);
      extractDrawingStructure.mockResolvedValue({
        pageCount: 1, pageWidth: 2000, pageHeight: 1500, pageRotationDegrees: 0,
        regions: [], wholePageNativeText: 'DRAWING NO: M19-M4C-C0-PW-AX-SD-05729\nREV: 00\nTITLE: BS 60 & 90 Min Fire Rated', wholePageOcrText: null, wholePageOcrConfidence: null,
      });

      const fields = await svc.reExtractFields(companyId, projectId, drawingId);

      expect(storage.getReadUrl).toHaveBeenCalledWith('documents/rev01.pdf', 300);
      expect(fields?.drawingNumber).toBe('M19-M4C-C0-PW-AX-SD-05729');
      expect(fields?.revisionNumber).toBe('00');
      expect(fields?.drawingTitle).toBe('BS 60 & 90 Min Fire Rated');
    });

    it('rejects a revision with no local storageKey, synced from a source with no proxied-download support (e.g. BIM360/Aconex -- no adapter registered at all)', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        single([{ id: drawingId, currentRevisionId: 'revision-1' }]), // SELECT drawing
        single([{ id: 'revision-1', storageKey: null, drawingId, sourceRevisionId: null }]), // SELECT revision -- no local file
        single([{ id: drawingId, sourceProvider: 'bim360', sourceFileId: 'ext-123' }]), // getAuthorizedFileFromSource's own SELECT drawing
      ]);
      await expect(svc.reExtractFields(companyId, projectId, drawingId)).rejects.toThrow(BadRequestException);
    });
  });

  describe('listDrawings', () => {
    // Bug: SiteDrawingHubPage.tsx's filter bar represents "no filter" as
    // '' (a controlled Listbox/search-input convention), not undefined,
    // and sends it straight through as a query param. Each WHERE clause
    // only skipped itself on NULL, so '' fell through to a real
    // comparison/tsquery match against '' -- which matches nothing --
    // silently hiding every drawing in the project on first load, while
    // exportRegister()'s own (then client-side-only) empty-string
    // stripping kept the Excel export working. normalizeFilters() fixes
    // this at the one place both callers go through.
    it('treats every empty-string filter as "no filter", not a literal empty match', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]),
        multi([[member('d1', 'a-1'), member('d2', 'a-2')], [fullRow('d1', 'A-1'), fullRow('d2', 'A-2')]]),
      ]);
      const out = await svc.listDrawings(companyId, projectId, {
        search: '', discipline: '  ', buildingOrZone: '', floorOrLevel: '', responsibleSubcontractor: '', workflowStatus: undefined,
      });
      expect(out.total).toBe(2);
      expect(out.data).toHaveLength(2);
    });

    it('still applies a real, non-empty filter value', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]),
        multi([[member('d1', 'a-1', { discipline: 'Structural' }), member('d2', 'a-2', { discipline: 'Architectural' })], [fullRow('d1', 'A-1', { discipline: 'Structural' })]]),
      ]);
      const out = await svc.listDrawings(companyId, projectId, { discipline: 'Structural' });
      expect(out.total).toBe(1);
      expect(out.data.map((d) => d.drawingNumber)).toEqual(['A-1']);
    });

    it('lists one row per logical drawing when a legacy register holds several rows for one number', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]),
        multi([
          [member('old', 'sd-5729', { currentRevisionLabel: '00' }), member('new', 'sd-5729', { currentRevisionLabel: '01' })],
          [fullRow('new', 'SD-5729', { revisionNumber: '01' })],
        ]),
      ]);
      const out = await svc.listDrawings(companyId, projectId, {});
      expect(out.total).toBe(1);
      expect(out.data[0].id).toBe('new');
      expect(out.data[0].consolidatedRecordCount).toBe(2);
    });
  });

  describe('exportRegister', () => {
    it('rejects a project that does not belong to the caller\'s company', async () => {
      const { svc } = makeService([single([])]);
      await expect(svc.exportRegister(companyId, 'someone-elses-project', {})).rejects.toThrow(NotFoundException);
    });

    it('builds a workbook from every matching row, named after the project code, never just the current page', async () => {
      const drawingRow = {
        id: drawingId, companyId, projectId, drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan',
        discipline: 'Architectural', buildingOrZone: null, floorOrLevel: null, sourceProvider: 'internal',
        sourceFileId: 'file-1', sourceWebUrl: null, currentRevisionId: 'revision-1', currentWorkflowStatus: 'APPROVED_FOR_CONSTRUCTION',
        currentIsSuperseded: false, createdBy: userId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
        revisionId: 'revision-1', revisionNumber: 'B', revisionWorkflowStatus: 'APPROVED_FOR_CONSTRUCTION', sourceStatusRaw: null,
        issueDate: '2026-01-01', sourceModifiedAt: null, lastVerifiedAt: null, contentHash: null, storageKey: 'key', sourceRevisionId: null,
        revisionSourceWebUrl: null, fileSizeBytes: 1024, supersedesRevisionId: null, isSuperseded: false, offlineEligibility: true,
        synchronizationStatus: 'NOT_APPLICABLE', uploadedBy: userId, documentClassification: 'CONSTRUCTION', suitabilityCode: null,
        extractionStatus: 'MANUAL', extractedFieldsRaw: null, importBatchId: null, reviewNotes: null,
        revisionCreatedAt: '2026-01-01T00:00:00Z', revisionUpdatedAt: '2026-01-01T00:00:00Z',
      };
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [{ name: 'M4 Tower', code: 'M4T' }], // project lookup
          [member(drawingId, 'a-101')], // light register members, grouped per logical drawing
          [drawingRow], // the representatives' full rows (every matching drawing, no LIMIT/OFFSET)
        ]),
      ]);

      const { buffer, filename } = await svc.exportRegister(companyId, projectId, {});
      expect(filename).toContain('M4T');
      expect(filename.endsWith('.xlsx')).toBe(true);
      expect(buffer.byteLength).toBeGreaterThan(0); // a real, non-empty .xlsx buffer
    });
  });

  describe('registerDrawing', () => {
    const dto = { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', revisionNumber: 'A', workflowStatus: 'UNDER_REVIEW' as const, storageKey: 'company-1/documents/project-1/key.pdf' };

    it('a new drawing is created through the resolver; announcing it is the outbox worker job, never a direct call', async () => {
      resolved({ outcome: 'created' });
      const { svc, notificationsCreate, afterCommit } = makeService([
        single([{ id: projectId }]), multi([[drawingRow({ id: drawingId })], [revisionRow()]]),
      ]);
      const out = await svc.registerDrawing(companyId, projectId, userId, dto);
      expect(out.resolution).toMatchObject({ outcome: 'created' });
      expect(notificationsCreate).not.toHaveBeenCalled();
      expect(afterCommit).toHaveBeenCalledWith(companyId, null);
    });

    it('passes explicit originator/subcontractor to the resolver (they win over any org mapping)', async () => {
      resolved({ outcome: 'created' });
      const { svc } = makeService([single([{ id: projectId }]), multi([[drawingRow({ id: drawingId })], [revisionRow()]])]);
      await svc.registerDrawing(companyId, projectId, userId, { ...dto, originator: 'Hand-typed Consultant', responsibleSubcontractor: 'Hand-typed Sub' });
      expect(resolveIncomingRevision).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ originator: 'Hand-typed Consultant', responsibleSubcontractor: 'Hand-typed Sub' }));
    });

    it('a number that already exists is NOT a 409: the file is resolved against the existing drawing as a revision', async () => {
      resolved({ outcome: 'revision_added', drawingId, revisionId: 'revision-2', currentRevisionId: 'revision-2' });
      const { svc, notificationsCreate } = makeService([
        single([{ id: projectId }]), multi([[drawingRow({ id: drawingId, currentRevisionId: 'revision-2' })], [revisionRow({ id: 'revision-2', revisionNumber: 'B' })]]),
      ]);
      const out = await svc.registerDrawing(companyId, projectId, userId, { ...dto, revisionNumber: 'B' });
      expect(out.id).toBe(drawingId);
      expect(out.resolution).toMatchObject({ outcome: 'revision_added' });
      expect(notificationsCreate).not.toHaveBeenCalled();
    });

    it('a conflict is reported to the caller and stays quiet for the team', async () => {
      resolved({ outcome: 'conflict', storedRevisionNumber: 'A-v2', reason: 'needs review' });
      const { svc, notificationsCreate } = makeService([single([{ id: projectId }]), multi([[drawingRow()], [revisionRow()]])]);
      const out = await svc.registerDrawing(companyId, projectId, userId, dto);
      expect(out.resolution).toMatchObject({ outcome: 'conflict', storedRevisionNumber: 'A-v2' });
      expect(notificationsCreate).not.toHaveBeenCalled();
    });
  });

  describe('updateDrawing', () => {
    it('rejects an update with no fields set, before touching the database', async () => {
      const { svc, withTenant } = makeService([]);
      await expect(svc.updateDrawing(companyId, projectId, drawingId, {})).rejects.toThrow(BadRequestException);
      expect(withTenant).not.toHaveBeenCalled();
    });

    it('404s when the drawing does not exist in this project', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([[]]), // SELECT drawing -- nothing found
      ]);
      await expect(svc.updateDrawing(companyId, projectId, drawingId, { drawingNumber: 'A-102' })).rejects.toThrow(NotFoundException);
    });

    it('corrects drawingNumber/drawingTitle and the current revision\'s own revisionNumber in one call', async () => {
      const { svc, withTenant } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [{ id: drawingId, currentRevisionId: 'revision-1', drawingNumber: 'PR-169', drawingTitle: 'SE45_01' }], // SELECT drawing
          [], [], // claimDrawingNumber: advisory lock + SELECT (no OTHER drawing has this number)
          [{ id: drawingId, currentRevisionId: 'revision-1', drawingNumber: 'M19-M4C-C0-PW-AX-SD-05731', drawingTitle: 'Drainage Layout' }], // UPDATE drawing RETURNING *
          [{ id: 'revision-1', revisionNumber: '02' }], // UPDATE revision RETURNING *
        ]),
      ]);

      const result = await svc.updateDrawing(companyId, projectId, drawingId, {
        drawingNumber: 'M19-M4C-C0-PW-AX-SD-05731', drawingTitle: 'Drainage Layout', revisionNumber: '02',
      });

      expect(result.drawingNumber).toBe('M19-M4C-C0-PW-AX-SD-05731');
      expect(result.currentRevision?.revisionNumber).toBe('02');
      expect(withTenant).toHaveBeenCalledTimes(2);
    });

    it('rejects changing drawingNumber to one already used by ANOTHER drawing in this project', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [{ id: drawingId, currentRevisionId: 'revision-1', drawingNumber: 'PR-169', drawingTitle: 'SE45_01' }], // SELECT drawing
          [], // claimDrawingNumber: advisory lock
          [{ id: 'other-drawing', drawingNumber: 'M19-M4C-C0-PW-AX-SD-05731', drawingTitle: 'Some Other Title' }], // another drawing holds it
        ]),
      ]);

      await expect(svc.updateDrawing(companyId, projectId, drawingId, { drawingNumber: ' m19-m4c-c0-pw-ax-sd-05731 ' }))
        .rejects.toThrow(ConflictException);
    });

    it('leaves the current revision\'s number untouched (just re-reads it) when only drawingTitle is corrected', async () => {
      const { svc } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [{ id: drawingId, currentRevisionId: 'revision-1', drawingNumber: 'A-101', drawingTitle: 'Ground Flor Plan' }], // SELECT drawing
          [{ id: drawingId, currentRevisionId: 'revision-1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan' }], // UPDATE drawing RETURNING *
          [{ id: 'revision-1', revisionNumber: 'B' }], // SELECT revision (no revisionNumber given -- not updated)
        ]),
      ]);

      const result = await svc.updateDrawing(companyId, projectId, drawingId, { drawingTitle: 'Ground Floor Plan' });

      expect(result.drawingTitle).toBe('Ground Floor Plan');
      expect(result.currentRevision?.revisionNumber).toBe('B');
    });
  });

  describe('org mappings', () => {
    it('lists mappings for a project', async () => {
      const { orgMappings } = makeService([
        single([{ id: projectId }]),
        single([{ id: 'map-1', companyId, projectId, pattern: 'S-', organizationName: 'Structural Co', role: 'originator', createdBy: userId, createdAt: '2026-01-01T00:00:00Z' }]),
      ]);
      const result = await orgMappings.listOrgMappings(companyId, projectId);
      expect(result).toHaveLength(1);
      expect(result[0].organizationName).toBe('Structural Co');
    });

    it('creates a mapping', async () => {
      const { orgMappings } = makeService([
        single([{ id: projectId }]),
        single([{ id: 'map-1', companyId, projectId, pattern: 'MEP-', organizationName: 'Acme MEP', role: 'subcontractor', createdBy: userId, createdAt: '2026-01-01T00:00:00Z' }]),
      ]);
      const result = await orgMappings.createOrgMapping(companyId, projectId, userId, 'MEP-', 'Acme MEP', 'subcontractor');
      expect(result.pattern).toBe('MEP-');
      expect(result.role).toBe('subcontractor');
    });

    it('deletes a mapping', async () => {
      const { orgMappings, withTenant } = makeService([
        single([{ id: projectId }]),
        single([]),
      ]);
      await orgMappings.deleteOrgMapping(companyId, projectId, 'map-1');
      expect(withTenant).toHaveBeenCalledTimes(2);
    });
  });

  describe('getDashboardStats', () => {
    it('counts LOGICAL drawings (not records) for the Hub landing dashboard', async () => {
      const now = new Date();
      const { dashboard } = makeService([
        single([{ id: projectId }]), // assertProjectBelongsToCompany
        multi([
          [
            member('a', 'k1', { currentWorkflowStatus: 'APPROVED', createdAt: now }),
            member('b', 'k2', { currentWorkflowStatus: 'UNDER_REVIEW' }),
            member('c', 'k3', { currentWorkflowStatus: 'UNKNOWN', currentIsSuperseded: true, currentRevisionLabel: '01' }),
            // a legacy duplicate of k3: still ONE logical drawing
            member('c-old', 'k3', { currentWorkflowStatus: 'UNKNOWN', currentRevisionLabel: '00' }),
          ],
          [{ recentRevisionActivity: '5' }],
          [{ pendingReview: '0' }],
        ]),
      ]);

      const stats = await dashboard.getDashboardStats(companyId, projectId);

      expect(stats).toEqual({
        total: 3, currentAuthorized: 1, superseded: 1, underReview: 1, newlyReceived: 1, requiringAttention: 1, recentRevisionActivity: 5, pendingReview: 0,
      });
    });

    // User test 19 Dec 2026: a revision conflict sat in the Review Queue while
    // the dashboard said 0 requiring attention.
    it('counts revisions waiting in the Review Queue as requiring attention', async () => {
      const { dashboard } = makeService([
        single([{ id: projectId }]),
        multi([
          [member('a', 'k1', { currentWorkflowStatus: 'APPROVED' })],
          [{ recentRevisionActivity: '1' }],
          [{ pendingReview: '1' }],
        ]),
      ]);
      const stats = await dashboard.getDashboardStats(companyId, projectId);
      expect(stats.requiringAttention).toBe(1);
      expect(stats.pendingReview).toBe(1);
    });
  });

  // 22 Dec 2026: Word, Excel and PowerPoint files for every category except Site Drawings.
  describe('Site Drawings by party (Main Contractor / Subcontractor)', () => {
    const scope = (svc: unknown, dto: Record<string, unknown>) => resolveDocumentScope({ withTenant: async () => [] } as never, companyId, projectId, dto);

    it('Main Contractor stores nothing and Subcontractor stores subcontractor; no contractor is ever taken', async () => {
      const { svc } = makeService([]);
      expect((await scope(svc, { documentCategory: 'SITE_DRAWING' })).submissionType).toBeNull();
      expect((await scope(svc, { documentCategory: 'SITE_DRAWING', submissionType: 'main_contractor' })).submissionType).toBeNull();
      const sub = await scope(svc, { documentCategory: 'SITE_DRAWING', submissionType: 'subcontractor' });
      expect(sub.submissionType).toBe('subcontractor');
      expect(sub.contractorId).toBeNull();
      await expect(scope(svc, { documentCategory: 'SITE_DRAWING', contractorId: 'c1' })).rejects.toThrow(BadRequestException);
    });

    it('a drawing with nothing stored (every existing and imported drawing) is listed under Main Contractor, not Subcontractor', async () => {
      const { svc } = makeService([]);
      const sql = (async () => [{ id: 'a', submissionType: null }, { id: 'b', submissionType: 'subcontractor' }]) as never;
      const groups = [{ representative: { id: 'a' } }, { representative: { id: 'b' } }];
      const filter = (party: string) => (svc as unknown as { filterByParty: (...a: unknown[]) => Promise<typeof groups> }).filterByParty(sql, projectId, { party }, groups);
      expect((await filter('main_contractor')).map((g) => g.representative.id)).toEqual(['a']);
      expect((await filter('subcontractor')).map((g) => g.representative.id)).toEqual(['b']);
    });
  });

  describe('file types by document category', () => {
    it('Site Drawings accept PDF only', async () => {
      const { svc } = makeService([single([{ id: projectId }])]);
      await expect(svc.getUploadUrl(companyId, projectId, 'method.docx')).rejects.toThrow(BadRequestException);
    });

    it('a Method Statement accepts Word, with the matching content type, and still refuses other types', async () => {
      const first = makeService([single([{ id: projectId }])]);
      const ok = await first.svc.getUploadUrl(companyId, projectId, 'MS-001.DOCX', 'METHOD_STATEMENT');
      expect(ok.storageKey).toBeDefined();
      expect(first.storage.getUploadUrl).toHaveBeenCalledWith(expect.any(String), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', expect.any(Number));
      const second = makeService([single([{ id: projectId }])]);
      await expect(second.svc.getUploadUrl(companyId, projectId, 'run.exe', 'METHOD_STATEMENT')).rejects.toThrow(BadRequestException);
      const third = makeService([single([{ id: projectId }])]);
      await expect(third.svc.getUploadUrl(companyId, projectId, 'old.doc', 'METHOD_STATEMENT')).rejects.toThrow(BadRequestException);
    });

    it('reading numbers and titles is skipped for a Word file (nothing is downloaded or sent to the AI service)', async () => {
      const { svc, storage, extractDrawingStructure } = makeService([single([{ id: projectId }])]);
      await expect(svc.extractFields(companyId, projectId, 'company-1/documents/project-1/x.docx')).resolves.toBeNull();
      expect(storage.download).not.toHaveBeenCalled();
      expect(extractDrawingStructure).not.toHaveBeenCalled();
    });

    it('a new revision of a Site Drawing cannot be a Word file', async () => {
      const { svc } = makeService([single([{ id: projectId }]), single([drawingRow({ id: drawingId })])]);
      await expect(svc.addRevision(companyId, projectId, drawingId, userId, { revisionNumber: 'B', workflowStatus: 'UNDER_REVIEW', storageKey: 'company-1/documents/project-1/k.docx' })).rejects.toThrow(BadRequestException);
    });

    describe('a superseded Word file', () => {
      const superseded = () => ({ id: 'revision-1', drawingId: 'drawing-1', storageKey: 'company-1/documents/project-1/k.docx', workflowStatus: 'SUPERSEDED', isSuperseded: true });

      it('can be viewed (original file, flagged superseded so the viewer shows its banner)', async () => {
        const { downloads } = makeService([single([{ id: projectId }]), single([superseded()]), single([])]);
        const r = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'view', 'site_engineer' as CompanyRole);
        expect(r.isSuperseded).toBe(true);
        expect(r.watermarked).toBe(false);
        expect(r.url).toContain('https://');
      });

      it('is refused for download to an ordinary role', async () => {
        const { downloads } = makeService([single([{ id: projectId }]), single([superseded()])]);
        await expect(downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'site_engineer' as CompanyRole)).rejects.toThrow(ForbiddenException);
      });

      it('may be downloaded by a Technical Coordinator', async () => {
        const { downloads } = makeService([single([{ id: projectId }]), single([superseded()]), single([])]);
        const r = await downloads.getAuthorizedDownloadUrl(companyId, projectId, userId, 'revision-1', 'download', 'technical_coordinator');
        expect(r.isSuperseded).toBe(true);
      });
    });
  });
});
