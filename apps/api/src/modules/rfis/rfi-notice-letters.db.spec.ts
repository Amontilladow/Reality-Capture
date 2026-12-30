import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { RfiNoticeLettersService } from './rfi-notice-letters.service';
import { RfisService } from './rfis.service';

// Real-database test for one notice letter covering several RFIs, and the consumed time and cost columns (143).
// Opt-in (DISPOSABLE database only): DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('combined RFI notice letter (real database)', () => {
  let sql: postgres.Sql;
  const companyId = randomUUID(); const userId = randomUUID(); const projectId = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const db = {
    withTenant: <T>(_c: string, fn: (s: postgres.Sql) => Promise<T>) => fn(sql),
    paginate: (data: unknown[]) => ({ data }),
  } as never;
  let letters: RfiNoticeLettersService;
  let rfis: RfisService;
  const dto = { recipientUserId: userId, recipientTitle: 'QS', body: 'text' };

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 2 });
    await sql`INSERT INTO companies (id, name, slug) VALUES (${companyId}, 'Letters Co', ${`letters-${companyId}`})`;
    await sql`INSERT INTO users (id, company_id, email, password_hash, first_name, last_name, company_role)
      VALUES (${userId}, ${companyId}, ${`${userId}@t.test`}, 'x', 'A', 'B', 'civil_engineer')`;
    await sql`INSERT INTO projects (id, company_id, name, code, created_by) VALUES (${projectId}, ${companyId}, 'P', ${projectId.slice(0, 8)}, ${userId})`;
    for (const [i, id] of ids.entries()) {
      await sql`INSERT INTO rfis (id, company_id, project_id, rfi_number, subject, question, created_by, cost_impact_level, cost_incurred, discipline)
        VALUES (${id}, ${companyId}, ${projectId}, ${`R-${i}`}, 'Subject', 'Question', ${userId}, 'yes', 1500.5, 'civil')`;
    }
    rfis = new RfisService(db, {} as never, {} as never, {} as never);
    letters = new RfiNoticeLettersService(db, {} as never, rfis);
  });
  afterAll(async () => { await sql.end(); });

  it('covers the other RFIs, is found from any of them, and shows on each in the register', async () => {
    const saved = await letters.upsertNoticeLetter(companyId, projectId, ids[0], userId, { ...dto, additionalRfiIds: [ids[1]] });
    expect(saved.additionalRfiIds).toEqual([ids[1]]);
    expect((await letters.getNoticeLetter(companyId, projectId, ids[1]))?.id).toBe(saved.id);

    // Editing from a covered RFI edits the same letter and keeps what it covers.
    const edited = await letters.upsertNoticeLetter(companyId, projectId, ids[1], userId, { ...dto, body: 'changed' });
    expect(edited).toMatchObject({ id: saved.id, rfiId: ids[0], additionalRfiIds: [ids[1]], body: 'changed' });

    const list = await rfis.findAll(companyId, projectId, { page: 1, perPage: 50 } as never, userId);
    const byNumber = Object.fromEntries(list.data.map((r) => [r.rfiNumber, r.noticeLetterStatus]));
    expect(byNumber).toEqual({ 'R-0': 'draft', 'R-1': 'draft', 'R-2': null });
    expect(Number((list.data[0] as { costIncurred?: unknown }).costIncurred)).toBe(1500.5);
  });

  it('refuses an RFI that already sits in another letter', async () => {
    await expect(letters.upsertNoticeLetter(companyId, projectId, ids[2], userId, { ...dto, additionalRfiIds: [ids[1]] }))
      .rejects.toMatchObject({ status: 409 });
  });
});
