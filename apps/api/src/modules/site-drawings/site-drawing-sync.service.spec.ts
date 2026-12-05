import { SiteDrawingSyncService } from './site-drawing-sync.service';
import { resolveIncomingRevision } from './drawing-identity';

jest.mock('./drawing-identity', () => ({ resolveIncomingRevision: jest.fn() }));
import type { DatabaseService } from '../../database/database.service';
import type { SiteDrawingAdapterRegistry } from './adapters/site-drawing-adapter-registry';
import type { SiteDrawingsService } from './site-drawings.service';
import type { DrawingSourceAdapter, DiscoveredDrawing } from './adapters/drawing-source-adapter.interface';

type WithTenantCallback = (sql: unknown) => unknown;

// Same call-count-aware convention site-drawings.service.spec.ts already
// uses; one step per this.db.withTenant(companyId, ...) call, in the
// exact order the service under test issues them.
function single(result: unknown) {
  return (callback: WithTenantCallback) => callback(() => Promise.resolve(result));
}
function multi(results: unknown[]) {
  return (callback: WithTenantCallback) => {
    let i = 0;
    const sql = () => Promise.resolve(results[i++] ?? []);
    return callback(sql);
  };
}

function makeService(withTenantSteps: ((callback: WithTenantCallback) => unknown)[], adapter: Partial<DrawingSourceAdapter>) {
  let call = 0;
  const withTenant = jest.fn((_companyId: string, callback: WithTenantCallback) => {
    const step = withTenantSteps[call];
    call += 1;
    if (!step) throw new Error(`withTenant called more times (${call}) than this test provided steps for`);
    return step(callback);
  });
  const withSystemBypass = jest.fn();
  const db = { withTenant, withSystemBypass } as unknown as DatabaseService;
  const registry = { resolve: () => adapter as DrawingSourceAdapter } as unknown as SiteDrawingAdapterRegistry;
  const siteDrawings = { notifyProjectMembers: jest.fn().mockResolvedValue(undefined), notifyUser: jest.fn().mockResolvedValue(undefined), afterDrawingChanges: jest.fn().mockResolvedValue(false) };
  return { svc: new SiteDrawingSyncService(db, registry, siteDrawings as unknown as SiteDrawingsService), withTenant, withSystemBypass, siteDrawings };
}

const companyId = 'company-1';
const projectId = 'project-1';

function discovered(overrides: Partial<DiscoveredDrawing> = {}): DiscoveredDrawing {
  return { sourceFileId: 'item-1', drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', revisionNumber: 'B', ...overrides };
}

describe('SiteDrawingSyncService', () => {
  describe('syncProject', () => {
    // Identity decisions (create / new revision / no-op / history / conflict, across providers) live in the
    // central resolver and are proven against a real database in drawing-identity.db.spec.ts and
    // site-drawing-sync.db.spec.ts. Here the resolver is stubbed: this service only maps its outcomes
    // onto the sync summary, notification and withdrawal flow.
    const outcome = (o: string) => (resolveIncomingRevision as jest.Mock).mockResolvedValueOnce({ outcome: o, drawingId: 'd1', revisionId: 'r1', reason: '' });
    const steps = () => [single([]), multi([[]]), single([]), single([])]; // reconcile tx, markMissingAsWithdrawn, writeSyncLog, touchConnectionSyncFacts

    it('counts a created drawing and sends ONE summary notification', async () => {
      outcome('created');
      const { svc, withTenant, siteDrawings } = makeService(steps(), { listDrawings: jest.fn().mockResolvedValue([discovered()]) });
      const result = await svc.syncProject(companyId, projectId, 'sharepoint');
      expect(result).toEqual({ status: 'SUCCESS', drawingsSeen: 1, drawingsCreated: 1, revisionsCreated: 0, conflictsCreated: 0 });
      expect(withTenant).toHaveBeenCalledTimes(4);
      expect(siteDrawings.notifyProjectMembers).toHaveBeenCalledTimes(1);
      expect(siteDrawings.notifyProjectMembers).toHaveBeenCalledWith(companyId, projectId, undefined, expect.objectContaining({
        type: 'site_drawing_sync_completed', title: 'Drawing sync from SharePoint: 1 new drawing.', priority: 'normal',
      }));
    });

    it('counts a new revision of an existing drawing, whichever provider delivered either revision', async () => {
      outcome('revision_added');
      const { svc } = makeService(steps(), { listDrawings: jest.fn().mockResolvedValue([discovered({ revisionNumber: 'C' })]) });
      expect(await svc.syncProject(companyId, projectId, 'procore')).toEqual({ status: 'SUCCESS', drawingsSeen: 1, drawingsCreated: 0, revisionsCreated: 1, conflictsCreated: 0 });
    });

    it('idempotency: an unchanged file creates nothing and the 15-minute sync stays silent', async () => {
      outcome('unchanged');
      const { svc, siteDrawings } = makeService(steps(), { listDrawings: jest.fn().mockResolvedValue([discovered()]) });
      expect(await svc.syncProject(companyId, projectId, 'sharepoint')).toEqual({ status: 'SUCCESS', drawingsSeen: 1, drawingsCreated: 0, revisionsCreated: 0, conflictsCreated: 0 });
      expect(siteDrawings.notifyProjectMembers).not.toHaveBeenCalled();
    });

    it('history-only (older revision) is not reported as a new revision; a conflict is reported for review', async () => {
      outcome('historical_added'); outcome('conflict');
      const { svc } = makeService([single([]), single([]), multi([[]]), single([]), single([])],
        { listDrawings: jest.fn().mockResolvedValue([discovered(), discovered({ sourceFileId: 'item-2', drawingNumber: 'A-102' })]) });
      expect(await svc.syncProject(companyId, projectId, 'aconex')).toEqual({ status: 'SUCCESS', drawingsSeen: 2, drawingsCreated: 0, revisionsCreated: 0, conflictsCreated: 1 });
    });

    it('hands the resolver identity inputs only: project, number, revision and provenance (the provider never decides identity)', async () => {
      outcome('unchanged');
      const { svc } = makeService(steps(), { listDrawings: jest.fn().mockResolvedValue([discovered({ drawingNumber: ' a-101 ' })]) });
      await svc.syncProject(companyId, projectId, 'bim360');
      expect(resolveIncomingRevision).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
        companyId, projectId, drawingNumber: ' a-101 ', revisionNumber: 'B', sourceProvider: 'bim360', sourceFileId: 'item-1', origin: 'sync', compareTitle: true,
      }));
    });


    it('marks a drawing WITHDRAWN once it is no longer present in a successful full listing from the provider currently driving its current revision', async () => {
      const { svc, withTenant } = makeService([
        multi([
          [{ id: 'drawing-old', currentRevisionId: 'revision-old' }], // SELECT stale (joined to its current revision's own source_provider)
          [], // UPDATE revision workflow_status -> WITHDRAWN
          [], // UPDATE drawing current_workflow_status -> WITHDRAWN
        ]),
        single([]), single([]),
      ], { listDrawings: jest.fn().mockResolvedValue([]) }); // the library is now empty

      const result = await svc.syncProject(companyId, projectId, 'sharepoint');
      expect(result.drawingsSeen).toBe(0);
      expect(withTenant).toHaveBeenCalledTimes(3); // markMissingAsWithdrawn + writeSyncLog + touchConnectionSyncFacts (no reconcileDrawing calls)
    });

    it('never falsely reports success -- a failed listDrawings() is recorded as FAILED and rethrown, never silently swallowed', async () => {
      const { svc, withTenant } = makeService([
        single([]), // writeSyncLog (FAILED)
        single([]), // touchConnectionSyncFacts (success=false)
      ], { listDrawings: jest.fn().mockRejectedValue(new Error('SharePoint unreachable')) });

      await expect(svc.syncProject(companyId, projectId, 'sharepoint')).rejects.toThrow('SharePoint unreachable');
      expect(withTenant).toHaveBeenCalledTimes(2);
    });

    it('throws immediately for a provider with no registered adapter', async () => {
      const db = { withTenant: jest.fn() } as unknown as DatabaseService;
      const registry = { resolve: () => undefined } as unknown as SiteDrawingAdapterRegistry;
      const svc = new SiteDrawingSyncService(db, registry, {} as SiteDrawingsService);
      await expect(svc.syncProject(companyId, projectId, 'aconex')).rejects.toThrow(/No adapter registered/);
    });
  });

  describe('syncAllActiveConnections', () => {
    it('syncs every project of every active connection and counts failures separately, without aborting the sweep', async () => {
      const db = { withTenant: jest.fn(), withSystemBypass: jest.fn() } as unknown as DatabaseService;
      const registry = {} as SiteDrawingAdapterRegistry;
      const svc = new SiteDrawingSyncService(db, registry, {} as SiteDrawingsService);

      (db.withSystemBypass as jest.Mock).mockResolvedValue([
        { companyId: 'company-1', config: { projectSites: { 'project-1': {}, 'project-2': {} } } },
        { companyId: 'company-2', config: { projectSites: { 'project-3': {} } } },
      ]);

      const syncProjectSpy = jest.spyOn(svc, 'syncProject')
        .mockResolvedValueOnce({ status: 'SUCCESS', drawingsSeen: 1, drawingsCreated: 1, revisionsCreated: 0, conflictsCreated: 0 })
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ status: 'SUCCESS', drawingsSeen: 0, drawingsCreated: 0, revisionsCreated: 0, conflictsCreated: 0 });

      const result = await svc.syncAllActiveConnections();

      expect(syncProjectSpy).toHaveBeenCalledTimes(3);
      expect(result).toEqual({ projectsSynced: 2, projectsFailed: 1 });
    });
  });
});
