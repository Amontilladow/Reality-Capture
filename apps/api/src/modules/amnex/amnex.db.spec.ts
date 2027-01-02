/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test connections */
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { DatabaseService } from '../../database/database.service';
import { int8AsNumber } from '../../database/database.module';
import { AmnexCommonService } from './amnex-common.service';
import { AmnexRemindersService } from './amnex-reminders.service';

// Tenant isolation and the overdue job against real Postgres. The workflows are tested in test/stack/amnex.stack.ts.
const APP_URL = process.env.AMNEX_PG_URL;
const ADMIN_URL = process.env.AMNEX_PG_ADMIN_URL;
const suite = APP_URL && ADMIN_URL ? describe : describe.skip;
for (const u of [APP_URL, ADMIN_URL]) {
  if (u && !(['localhost', '127.0.0.1'].includes(new URL(u).hostname) && /scratch|test/i.test(new URL(u).pathname))) {
    throw new Error('AMNEX database tests need a local database whose name contains "scratch" or "test".');
  }
}

suite('AMNEX against Postgres', () => {
  const options = { transform: postgres.camel, types: { bigint: int8AsNumber }, onnotice: () => {} } as const;
  let app: postgres.Sql<any>;
  let admin: postgres.Sql<any>;
  let db: DatabaseService;
  const company = randomUUID();
  const other = randomUUID();
  const project = randomUUID();
  const worker = randomUUID();
  const lead = randomUUID();
  const sent: { userId: string; title: string }[] = [];
  let reminders: AmnexRemindersService;

  const addAction = async (seq: number, daysLate: number, status = 'open') => {
    const [row] = await admin`INSERT INTO amnex_actions (company_id, project_id, seq, source_type, title, priority, assignee_id, due_date, status)
      VALUES (${company}, ${project}, ${seq}, 'manual', ${`Action ${seq}`}, 'high', ${worker}, CURRENT_DATE - ${daysLate}::int, ${status}) RETURNING id`;
    return row.id as string;
  };

  beforeAll(async () => {
    app = postgres(APP_URL!, options);
    admin = postgres(ADMIN_URL!, options);
    db = new DatabaseService(app);
    await admin`INSERT INTO companies (id, name, slug) VALUES (${company}, 'Amnex Test', ${`amnex-${company}`}), (${other}, 'Other', ${`amnex-${other}`})`;
    await admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES
      (${worker}, ${company}, ${`${worker}@a.test`}, 'W', 'One', 'civil_engineer'), (${lead}, ${company}, ${`${lead}@a.test`}, 'L', 'Two', 'project_manager')`;
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${project}, ${company}, 'P', ${lead})`;
    await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${project}, ${lead}, ${company}, 'project_lead')`;
    const notifications = { create: async (_c: string, n: { userId: string; title: string }) => { sent.push(n); } };
    reminders = new AmnexRemindersService(db, new AmnexCommonService(db, {} as any, notifications as any));
  });

  // The connections close even if the clean-up fails, so a problem is reported instead of hanging the run.
  afterAll(async () => {
    try {
      await admin`DELETE FROM projects WHERE company_id = ${company}`;
      await admin`DELETE FROM companies WHERE id IN (${company}, ${other})`;
    } finally {
      await app?.end();
      await admin?.end();
    }
  });

  it('tells the assignee once, and the project lead once the action is a week late', async () => {
    await addAction(1, 2);
    await addAction(2, 10);
    await addAction(3, 30, 'closed');
    await addAction(4, -1);
    await reminders.sendOverdue();
    expect(sent.filter((n) => n.userId === worker).map((n) => n.title).sort()).toEqual(['CA-0001 is overdue', 'CA-0002 is overdue']);
    expect(sent.filter((n) => n.userId === lead).map((n) => n.title)).toEqual(['CA-0002 is more than 7 days overdue']);
    sent.length = 0;
    await reminders.sendOverdue();
    expect(sent).toEqual([]);
  });

  it('hides every AMNEX table from another company and refuses its writes', async () => {
    const tables = (await admin`SELECT tablename FROM pg_tables WHERE tablename LIKE 'amnex\_%' ORDER BY 1`).map((r) => r.tablename as string);
    expect(tables).toHaveLength(11);
    const [{ n }] = await db.withTenant(company, (sql) => sql`SELECT COUNT(*) AS n FROM amnex_actions WHERE project_id = ${project}`);
    expect(n).toBe(4);
    for (const table of tables) {
      const rows = await db.withTenant(other, (sql) => sql`SELECT 1 FROM ${sql(table)} WHERE company_id = ${company}`);
      expect({ table, rows: rows.length }).toEqual({ table, rows: 0 });
    }
    await expect(db.withTenant(other, (sql) => sql`
      INSERT INTO amnex_actions (company_id, project_id, seq, source_type, title) VALUES (${company}, ${project}, 99, 'manual', 'x')
    `)).rejects.toThrow(/row-level security/);
    const changed = await db.withTenant(other, (sql) => sql`UPDATE amnex_actions SET title = 'taken' WHERE project_id = ${project} RETURNING id`);
    expect(changed).toHaveLength(0);
  });
});
