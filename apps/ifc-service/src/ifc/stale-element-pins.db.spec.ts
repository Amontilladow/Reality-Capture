import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { IfcRepositoryService } from './ifc-repository.service';

// Real database (opt-in, DISPOSABLE db). Reprocessing a model removes the
// elements that are no longer in the file. A pin raised from one of those
// elements had that element as its only place, so the old delete made
// Postgres refuse the whole reprocess (locations_has_a_place_check).
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('reprocessing a model that dropped an element carrying a pin (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID(); const modelId = randomUUID();
  const repo = new IfcRepositoryService({} as never);
  const inTx = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) => sql.begin(async (tx) => {
    await tx`SELECT set_config('app.current_company_id', ${companyId}, true)`;
    return fn(tx as unknown as postgres.TransactionSql);
  });
  const mkElement = async (guid: string) => {
    const [e] = await sql`INSERT INTO bim_elements (company_id, model_id, project_id, ifc_guid, ifc_type) VALUES (${companyId}, ${modelId}, ${projectId}, ${guid}, 'IfcWall') RETURNING id`;
    return e.id as string;
  };
  const mkPin = async (elementId: string) => {
    const [l] = await sql`INSERT INTO locations (company_id, name, element_id) VALUES (${companyId}, 'Pin', ${elementId}) RETURNING id`;
    return l.id as string;
  };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, ${'t-' + companyId}, ${'t-' + companyId})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name) VALUES (${userId}, ${companyId}, ${userId + '@t.co'}, 'T', 'T')`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectId}, ${companyId}, 'p', ${userId})`;
    await sql`INSERT INTO bim_models (id, company_id, project_id, name, format, storage_key, status, uploaded_by) VALUES (${modelId}, ${companyId}, ${projectId}, 'm', 'ifc', 'k', 'processing', ${userId})`;
  });
  afterAll(async () => {
    try {
      await sql`DELETE FROM qaqc_records WHERE company_id = ${companyId}`;
      await sql`DELETE FROM document_links WHERE company_id = ${companyId}`;
      await sql`DELETE FROM documents WHERE company_id = ${companyId}`;
      await sql`DELETE FROM locations WHERE company_id = ${companyId}`;
      await sql`DELETE FROM bim_models WHERE company_id = ${companyId}`;
      await sql`DELETE FROM projects WHERE company_id = ${companyId}`;
      await sql`DELETE FROM users WHERE company_id = ${companyId}`;
      await sql`DELETE FROM companies WHERE id = ${companyId}`;
    } finally { await sql.end({ timeout: 2 }); }
  });

  it('removes the dropped element and its placeless pin; keeps elements still in the file', async () => {
    const kept = await mkElement('KEPT000000000000000001');
    const gone = await mkElement('GONE000000000000000001');
    const keptPin = await mkPin(kept);
    const gonePin = await mkPin(gone);

    await inTx(tx => repo.removeStaleResults(tx, companyId, modelId, [], ['KEPT000000000000000001']));

    expect(await sql`SELECT 1 FROM bim_elements WHERE id = ${gone}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${gonePin}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${keptPin}`).toHaveLength(1);
  });

  it('keeps a dropped element whose pin a QA/QC record points at, instead of failing the reprocess', async () => {
    const gone = await mkElement('GONE000000000000000002');
    const pin = await mkPin(gone);
    await sql`INSERT INTO qaqc_records (company_id, project_id, record_type, subject, description, discipline, issued_by, location_id)
      VALUES (${companyId}, ${projectId}, 'ncr', 'NCR', 'x', 'STR', ${userId}, ${pin})`;

    await expect(inTx(tx => repo.removeStaleResults(tx, companyId, modelId, [], ['KEPT000000000000000001']))).resolves.toBeUndefined();

    expect(await sql`SELECT 1 FROM bim_elements WHERE id = ${gone}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM locations WHERE id = ${pin}`).toHaveLength(1);
  });

  it('keeps a dropped element whose pin holds a document link, instead of cascading the link away', async () => {
    const gone = await mkElement('GONE000000000000000003');
    const pin = await mkPin(gone);
    const [doc] = await sql`INSERT INTO documents (company_id, project_id, doc_type, title, uploaded_by)
      SELECT ${companyId}, ${projectId}, (enum_range(NULL::doc_type_enum))[1], 'Doc', ${userId} RETURNING id`;
    await sql`INSERT INTO document_links (company_id, document_id, location_id, linked_by) VALUES (${companyId}, ${doc.id}, ${pin}, ${userId})`;

    await inTx(tx => repo.removeStaleResults(tx, companyId, modelId, [], ['KEPT000000000000000001']));

    expect(await sql`SELECT 1 FROM document_links WHERE location_id = ${pin}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM bim_elements WHERE id = ${gone}`).toHaveLength(1);
  });
});
