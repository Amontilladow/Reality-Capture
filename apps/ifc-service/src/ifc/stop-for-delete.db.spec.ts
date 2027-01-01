import { Logger } from '@nestjs/common';
import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { IFC_JOB_ID_STOP_FOR_DELETE } from '@engineeringos/types';

jest.mock('./ifc-parser.service', () => ({ IfcParserService: class {} }));
jest.mock('./ifc-fragments.service', () => ({ IfcFragmentsService: class {} }));

import { DatabaseService } from '../database/database.service';
import { IfcRepositoryService } from './ifc-repository.service';
import { IfcReportService } from './ifc-report.service';
import { IfcProcessingProcessor } from './ifc-processing.processor';

// Real database (opt-in, DISPOSABLE db). The element stage is one long transaction that locks the model's row, so a
// delete can only go through if the import notices it and rolls back. The API side is in drawing-delete-pins.db.spec.ts.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('deleting a model while its elements are being imported (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID(); const modelId = randomUUID();

  beforeAll(async () => {
    Logger.overrideLogger(false);
    sql = postgres(URL!, { transform: postgres.camel, max: 6, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
    await sql`INSERT INTO bim_models (id, company_id, project_id, name, format, storage_key, status, uploaded_by, job_id) VALUES (${modelId}, ${companyId}, ${projectId}, 'm', 'ifc', 'k', 'pending', ${userId}, 'job-1')`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM bim_models WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('rolls the stage back within seconds and ends the job without an error', async () => {
    // 1,000 elements at 20 ms each: 20 s if nothing stops it.
    const elementSkeletons = Array.from({ length: 1000 }, (_, i) => ({ guid: `E${i}`, ifcType: 'IFCWALL' }));
    let read = 0;
    let onFirstBatch!: () => void;
    const firstBatchWritten = new Promise<void>((r) => { onFirstBatch = r; });
    const parser = {
      openModel: async () => ({ api: {}, modelId: 1 }),
      walkHierarchy: async () => ({ spatialNodes: [], elementSkeletons, spatialNodeGuidByElement: new Map(), guidByExpressId: new Map(), aggregatesRelationships: [], containedInStructureRelationships: [] }),
      extractElement: async (_a: unknown, _m: unknown, s: { guid: string; ifcType: string }) => {
        // Elements are written 200 at a time, before the next one is read; their rows lock the model.
        if (++read === 201) onFirstBatch();
        await new Promise((r) => setTimeout(r, 20));
        return { element: { ifcGuid: s.guid, ifcType: s.ifcType, properties: {} }, quantities: [], materials: [], elementMaterials: [] };
      },
      closeModel: () => undefined,
    };
    const storage = { download: async () => new Uint8Array([1]) };
    const repo = new IfcRepositoryService(new DatabaseService(sql));
    const processor = new IfcProcessingProcessor(storage as never, parser as never, {} as never, repo, new IfcReportService());
    const job = { data: { modelId, companyId, projectId, storageKey: 'k' }, progress: async () => undefined };
    const finished = processor.handle(job as never);

    const tryDelete = () => sql.begin(async (tx) => {
      await tx`SET LOCAL lock_timeout = '300ms'`;
      return (await tx`DELETE FROM bim_models WHERE id = ${modelId}`).count;
    }).catch((e: { code?: string }) => { if (e.code !== '55P03') throw e; return 'locked' as const; });
    await firstBatchWritten;
    expect(await tryDelete()).toBe('locked');

    await sql`UPDATE bim_models SET job_id = ${IFC_JOB_ID_STOP_FOR_DELETE} WHERE id = ${modelId}`;
    const asked = Date.now();
    await expect(finished).resolves.toBeUndefined();
    expect(Date.now() - asked).toBeLessThan(5000);

    // Still there, because this test did not delete it yet: it says why the import stopped, and holds no elements.
    const [row] = await sql`SELECT status, processing_error FROM bim_models WHERE id = ${modelId}`;
    expect(row).toEqual({ status: 'failed', processingError: expect.stringContaining('being deleted') });
    expect(await sql`SELECT 1 FROM bim_elements WHERE model_id = ${modelId}`).toHaveLength(0);
    expect(await tryDelete()).toBe(1);
  }, 45_000);
});
