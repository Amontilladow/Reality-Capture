import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ConflictException } from '@nestjs/common';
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
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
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
});
