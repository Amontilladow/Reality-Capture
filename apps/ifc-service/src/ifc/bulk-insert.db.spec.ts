import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { IfcRepositoryService } from './ifc-repository.service';

// Real-database proof (opt-in, DISPOSABLE db): a model whose relationships/classifications/quantities
// would need far more than 65,535 bind parameters in one statement imports without MAX_PARAMETERS_EXCEEDED.
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('bulk inserts stay under the PostgreSQL parameter limit (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID(); const modelId = randomUUID();
  const repo = new IfcRepositoryService({} as never);

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
    await sql`INSERT INTO bim_models (id, company_id, project_id, name, format, storage_key, status, uploaded_by) VALUES (${modelId}, ${companyId}, ${projectId}, 'm', 'ifc', 'k', 'processing', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM bim_models WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('70,000 relationships (350,000 parameters) are stored, all of them', async () => {
    const rels = Array.from({ length: 70_000 }, (_, i) => ({ relationshipType: 'contained_in_structure' as const, relatingGuid: `A${i}`, relatedGuid: `B${i}` }));
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.current_company_id', ${companyId}, true)`;
      expect(await repo.insertRelationships(tx as never, companyId, modelId, rels)).toBe(70_000);
      const [{ n }] = await tx`SELECT count(*)::int AS n FROM bim_element_relationships WHERE model_id = ${modelId}`;
      expect(n).toBe(70_000);
    });
  });

  it('the old single-statement shape really does fail (guards against the test proving nothing)', async () => {
    const rows = Array.from({ length: 14_000 }, (_, i) => ({ companyId, modelId, relationshipType: 'X', relatingGuid: `C${i}`, relatedGuid: `D${i}` }));
    await expect(sql.begin(async (tx) => {
      await tx`INSERT INTO bim_element_relationships ${tx(rows, 'companyId', 'modelId', 'relationshipType', 'relatingGuid', 'relatedGuid')}`;
    })).rejects.toThrow(/MAX_PARAMETERS_EXCEEDED|65534|65535/);
  });
});
