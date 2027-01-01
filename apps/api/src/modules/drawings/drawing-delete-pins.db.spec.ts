import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { IFC_JOB_ID_STOP_FOR_DELETE } from '@engineeringos/types';
import { DrawingsService } from './drawings.service';
import { BimService } from '../bim/bim.service';
import { RiskEntitySync } from '../risk/risk-side-effects';

// Real database (opt-in, DISPOSABLE only): DRAWING_DB_TEST_URL=postgres://...
// The production bug (25 Dec 2026): deleting an unassigned floor plan (no
// level) that had a pin on it failed with "An unexpected error occurred."
// locations.drawing_id is ON DELETE SET NULL, and locations_has_a_place_check
// refuses a pin with no level, drawing or element, so Postgres refused the
// whole delete. Only a real database runs that constraint, so this is a DB test.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('deleting a floor plan or BIM model that has pins on it (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID();
  const db = { withTenant: <T>(company: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(tx as unknown as postgres.TransactionSql); }) } as never;
  const storage = { deleteIfExists: async () => undefined } as never;
  const drawings = new DrawingsService(db, storage, {} as never, RiskEntitySync.disabled);
  const bim = new BimService(db, storage, {} as never, {} as never);

  const mkDrawing = async (levelId: string | null = null) => {
    const [row] = await sql`INSERT INTO drawings (company_id, project_id, title, storage_key, uploaded_by, level_id)
      VALUES (${companyId}, ${projectId}, 'P0059-K00555-M4C-RV02 plan', ${'k/' + randomUUID()}, ${userId}, ${levelId}) RETURNING id`;
    return row.id as string;
  };
  const mkPin = async (place: { drawingId?: string; elementId?: string; levelId?: string }) => {
    const [row] = await sql`INSERT INTO locations (company_id, name, drawing_id, element_id, level_id)
      VALUES (${companyId}, 'Pin', ${place.drawingId ?? null}, ${place.elementId ?? null}, ${place.levelId ?? null}) RETURNING id`;
    return row.id as string;
  };
  const mkIssue = async (locationId: string) => {
    const [row] = await sql`INSERT INTO issues (company_id, project_id, issue_type, title, created_by, location_id)
      VALUES (${companyId}, ${projectId}, 'defect', 'Crack', ${userId}, ${locationId}) RETURNING id`;
    return row.id as string;
  };
  const mkLevel = async () => {
    const [b] = await sql`INSERT INTO buildings (company_id, project_id, name) VALUES (${companyId}, ${projectId}, 'Villa 1') RETURNING id`;
    const [l] = await sql`INSERT INTO levels (company_id, building_id, name, level_order) VALUES (${companyId}, ${b.id}, 'GF', 0) RETURNING id`;
    return l.id as string;
  };
  const mkQaqc = async (locationId: string) => {
    await sql`INSERT INTO qaqc_records (company_id, project_id, record_type, subject, description, discipline, issued_by, location_id)
      VALUES (${companyId}, ${projectId}, 'ncr', 'NCR', 'x', 'STR', ${userId}, ${locationId})`;
  };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 8, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, ${'p-' + projectId}, ${userId})`;
  });
  afterAll(async () => {
    try {
      for (const t of ['qaqc_records', 'issues', 'locations', 'bim_elements', 'bim_models', 'drawings', 'levels', 'buildings', 'audit_log']) {
        await sql`DELETE FROM ${sql(t)} WHERE company_id = ${companyId}`;
      }
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('deletes an unassigned floor plan with a pin on it; the pin goes, its issue stays, unplaced', async () => {
    const drawingId = await mkDrawing();
    const pinId = await mkPin({ drawingId });
    const issueId = await mkIssue(pinId);

    await expect(drawings.delete(companyId, projectId, drawingId)).resolves.toBeUndefined();

    expect(await sql`SELECT 1 FROM drawings WHERE id = ${drawingId}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${pinId}`).toHaveLength(0);
    const [issue] = await sql`SELECT location_id FROM issues WHERE id = ${issueId}`;
    expect(issue.locationId).toBeNull();
  });

  it('keeps a pin on the level of the floor plan it sat on, when the plan has a level', async () => {
    const levelId = await mkLevel();
    const drawingId = await mkDrawing(levelId);
    const pinId = await mkPin({ drawingId });

    await drawings.delete(companyId, projectId, drawingId);

    const [pin] = await sql`SELECT level_id, drawing_id FROM locations WHERE id = ${pinId}`;
    expect(pin).toEqual({ levelId, drawingId: null });
  });

  it('refuses with a plain 409 when a QA/QC record is pinned there, and changes nothing', async () => {
    const drawingId = await mkDrawing();
    const pinId = await mkPin({ drawingId });
    await mkQaqc(pinId);

    const err = await drawings.delete(companyId, projectId, drawingId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as Error).message).toBe("This floor plan can't be deleted because 1 QA/QC record is pinned on it. Move that record to another location or delete it first.");
    expect(await sql`SELECT 1 FROM drawings WHERE id = ${drawingId}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${pinId}`).toHaveLength(1);
  });

  it('bulk delete reports the reason for a floor plan it could not delete', async () => {
    const ok = await mkDrawing();
    const blocked = await mkDrawing();
    await mkQaqc(await mkPin({ drawingId: blocked }));

    const out = await drawings.bulkDelete(companyId, projectId, [ok, blocked]);
    expect(out.deleted).toBe(1);
    expect(out.failures).toEqual([{ id: blocked, reason: expect.stringContaining('QA/QC record') }]);
  });

  it('deletes a BIM model whose element carries a pin raised from the 3D viewer', async () => {
    const [m] = await sql`INSERT INTO bim_models (company_id, project_id, name, uploaded_by) VALUES (${companyId}, ${projectId}, 'Arch', ${userId}) RETURNING id`;
    const [e] = await sql`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${companyId}, ${m.id}, ${projectId}, '0123456789012345678901', 'IfcWall') RETURNING id`;
    const pinId = await mkPin({ elementId: e.id as string });
    const issueId = await mkIssue(pinId);

    await expect(bim.deleteModel(companyId, projectId, m.id as string)).resolves.toBeUndefined();

    expect(await sql`SELECT 1 FROM locations WHERE id = ${pinId}`).toHaveLength(0);
    const [issue] = await sql`SELECT location_id FROM issues WHERE id = ${issueId}`;
    expect(issue.locationId).toBeNull();
  });

  // Postgres looks these columns up once for every row the delete cascades through, tens of thousands on a large model.
  it('has an index on every column that refers to the parts of a model', async () => {
    const missing = await sql`
      SELECT c.conrelid::regclass::text AS child, a.attname AS col
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid IN ('bim_elements'::regclass, 'bim_materials'::regclass, 'bim_spatial_nodes'::regclass)
        AND NOT EXISTS (
          SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
            AND (i.indpred IS NULL OR pg_get_expr(i.indpred, i.indrelid) = format('(%I IS NOT NULL)', a.attname)))
    `;
    expect([...missing]).toEqual([]);
  });

  it('leaves the pins alone when the model is asked for through another project', async () => {
    const [m] = await sql`INSERT INTO bim_models (company_id, project_id, name, uploaded_by) VALUES (${companyId}, ${projectId}, 'Arch', ${userId}) RETURNING id`;
    const [e] = await sql`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${companyId}, ${m.id}, ${projectId}, '0123456789012345678901', 'IfcWall') RETURNING id`;
    const pinId = await mkPin({ elementId: e.id as string });

    await expect(bim.deleteModel(companyId, randomUUID(), m.id as string)).rejects.toBeInstanceOf(NotFoundException);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${pinId}`).toHaveLength(1);
  });

  // The production bug (28 Dec 2026): the import writes a model's elements in one transaction, 14 minutes on that
  // file, and each element row locks the model's row. The delete waited for it and hit the 60 s statement timeout.
  describe('a model that is still being imported', () => {
    const startImport = async (obeys: boolean) => {
      const [m] = await sql`INSERT INTO bim_models (company_id, project_id, name, uploaded_by, status, job_id)
        VALUES (${companyId}, ${projectId}, 'Importing', ${userId}, 'processing', 'job-1') RETURNING id`;
      const id = m.id as string;
      let locked!: () => void; let release!: () => void;
      const holdsLock = new Promise<void>(r => { locked = r; });
      const released = new Promise<void>(r => { release = r; });
      // What the IFC worker does: elements in an open transaction, and on its other connection a look at the row
      // followed by a progress update, which must not get stuck behind the waiting delete.
      const done = sql.begin(async (tx) => {
        await tx`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${companyId}, ${id}, ${projectId}, 'E1', 'IfcWall')`;
        locked();
        if (!obeys) return released;
        for (;;) {
          const [row] = await sql`SELECT job_id FROM bim_models WHERE id = ${id}`;
          if (row.jobId === IFC_JOB_ID_STOP_FOR_DELETE) throw new Error('stopped');
          await sql`UPDATE bim_models SET processing_progress = processing_progress + 1 WHERE id = ${id}`;
          await new Promise(r => setTimeout(r, 200));
        }
      }).catch((e: Error) => { if (e.message !== 'stopped') throw e; });
      await holdsLock;
      return { id, done, release };
    };

    it('is deleted: the import is told to stop and lets go of the row', async () => {
      const { id, done } = await startImport(true);
      const started = Date.now();
      await expect(bim.deleteModel(companyId, projectId, id)).resolves.toBeUndefined();
      await done;
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(await sql`SELECT 1 FROM bim_models WHERE id = ${id}`).toHaveLength(0);
      expect(await sql`SELECT 1 FROM bim_elements WHERE model_id = ${id}`).toHaveLength(0);
    }, 30_000);

    it('is refused in plain words, with nothing deleted, when the import does not stop in time', async () => {
      const { id, done, release } = await startImport(false);
      const real = Date.now;
      const start = real();
      // Ten times faster: the 40 s allowance runs out after 4.
      const clock = jest.spyOn(Date, 'now').mockImplementation(() => start + (real() - start) * 10);
      const err = await bim.deleteModel(companyId, projectId, id).catch((e: unknown) => e);
      clock.mockRestore();
      release();
      await done;
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toContain('Nothing was deleted. Try again in a minute.');
      expect(await sql`SELECT 1 FROM bim_models WHERE id = ${id}`).toHaveLength(1);
    }, 30_000);
  });
});
