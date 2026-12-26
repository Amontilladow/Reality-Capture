/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed DB rows */
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { int8AsNumber } from '../../database/database.module';
import { MailIntakeRepository, sha256 } from './mail-intake.repository';

// Real-database tests for the held migration 138 and the SQL of MailIntakeRepository. Opt-in against a
// DISPOSABLE database with the base schema applied (CI's db-integration job):
//   DRAWING_DB_TEST_URL=postgres://postgres:scratch@localhost/req_scratch
// The repository runs through a NON-SUPERUSER, NON-BYPASSRLS role (mi_probe) created here, so row-level security
// is really enforced. Encryption is a reversible test double; the real one is covered by its own spec.
const URL_ = process.env.DRAWING_DB_TEST_URL;
const d = URL_ ? describe : describe.skip;

d('mail intake (migration 138, real database, RLS enforced)', () => {
  let admin: postgres.Sql; let app: postgres.Sql; let repo: MailIntakeRepository;
  const A = randomUUID(); const B = randomUUID();
  const pA = randomUUID(); const pB = randomUUID();
  const u = { a: randomUUID(), aBim: randomUUID(), aBimOff: randomUUID(), b: randomUUID() };
  const enc = { encrypt: (s: string) => ({ ciphertext: Buffer.from(s).toString('base64'), iv: 'iv', authTag: 'tag' }), decrypt: (c: { ciphertext: string }) => Buffer.from(c.ciphertext, 'base64').toString() };

  beforeAll(async () => {
    admin = postgres(URL_!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await admin.unsafe(readFileSync(join(__dirname, '../../database/pending-migrations/138_openinbox_mail_intake.sql'), 'utf8'));
    await admin.unsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mi_probe') THEN CREATE ROLE mi_probe LOGIN PASSWORD 'probe' NOSUPERUSER NOBYPASSRLS; END IF; END $$`);
    await admin.unsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON mail_intake_connections, mail_intake_addresses, mail_intake_items TO mi_probe; GRANT SELECT ON companies, users, projects, project_members, rfis, snag_items TO mi_probe');
    const probe = new URL(URL_!); probe.username = 'mi_probe'; probe.password = 'probe';
    app = postgres(probe.toString(), { transform: postgres.camel, types: { bigint: int8AsNumber }, max: 4, onnotice: () => undefined });
    for (const id of [A, B]) await admin`INSERT INTO companies (id, name, slug) VALUES (${id}, ${'mi-' + id}, ${'mi-' + id})`;
    const mk = (id: string, company: string, role: string, active = true) =>
      admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active) VALUES (${id}, ${company}, ${'mi' + id + '@x.com'}, 'M', 'I', ${role}, ${active})`;
    await mk(u.a, A, 'super_admin'); await mk(u.aBim, A, 'bim_coordinator'); await mk(u.aBimOff, A, 'bim_coordinator', false); await mk(u.b, B, 'super_admin');
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${pA}, ${A}, 'YBV', ${u.a})`;
    await admin`INSERT INTO projects (id, company_id, name, created_by) VALUES (${pB}, ${B}, 'Other', ${u.b})`;
    const db = {
      withTenant: (company: string, fn: (s: postgres.TransactionSql) => Promise<unknown>) =>
        app.begin(async (t) => { await t`SELECT set_config('app.current_company_id', ${company}, true)`; return fn(t); }),
    };
    repo = new MailIntakeRepository(db as never, enc as never);
  });

  afterAll(async () => {
    for (const t of ['mail_intake_items', 'mail_intake_addresses', 'mail_intake_connections']) await admin.unsafe(`DELETE FROM ${t} WHERE company_id IN ('${A}', '${B}')`);
    await admin`DELETE FROM projects WHERE company_id IN (${A}, ${B})`;
    await admin`DELETE FROM users WHERE company_id IN (${A}, ${B})`;
    await admin`DELETE FROM companies WHERE id IN (${A}, ${B})`;
    await app.end(); await admin.end();
  });

  it('the probe role is not a superuser and cannot bypass RLS', async () => {
    const [r] = await app`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('stores the connection encrypted and per company; another company never sees it', async () => {
    await repo.saveConnection(A, u.a, { baseUrl: 'https://mail.m4os.com', apiKey: 'oik_secret', webhookTokenHash: sha256('t'), cursor: '5' });
    const [raw] = await admin`SELECT api_key_ciphertext FROM mail_intake_connections WHERE company_id = ${A}`;
    expect(raw.apiKeyCiphertext).not.toContain('oik_secret');
    expect(await repo.getConnection(A)).toMatchObject({ apiKey: 'oik_secret', syncCursor: '5', baseUrl: 'https://mail.m4os.com' });
    expect(await repo.getConnection(B)).toBeNull();
    await repo.recordSync(A, '9', null);
    await repo.recordSync(A, null, 'http_401');
    expect(await repo.getConnection(A)).toMatchObject({ syncCursor: '9', lastErrorCode: 'http_401' });
  });

  it('keeps addresses lower case and unique per company, with the project and user names joined', async () => {
    const id = await repo.createAddress(A, u.a, { projectId: pA, address: 'YBV-RFI@m4os.com', target: 'rfi', documentCategory: null, rfiDiscipline: 'mechanical', fileAsUserId: u.aBim, alertRole: 'bim_coordinator', allowedSenderDomains: ['pmc.ae'] });
    await expect(repo.createAddress(A, u.a, { projectId: pA, address: 'ybv-rfi@m4os.com', target: 'snag', documentCategory: null, rfiDiscipline: null, fileAsUserId: u.aBim, alertRole: null, allowedSenderDomains: [] })).rejects.toMatchObject({ code: '23505' });
    await expect(repo.createAddress(A, u.a, { projectId: pA, address: 'docs@m4os.com', target: 'document', documentCategory: null, rfiDiscipline: null, fileAsUserId: u.aBim, alertRole: null, allowedSenderDomains: [] })).rejects.toMatchObject({ code: '23514' });
    const list = await repo.listAddresses(A);
    expect(list).toEqual([expect.objectContaining({ id, address: 'ybv-rfi@m4os.com', projectName: 'YBV', fileAsUserName: 'M I', allowedSenderDomains: ['pmc.ae'], isActive: true })]);
    expect(await repo.listAddresses(B)).toEqual([]);
    expect(await repo.setAddressActive(B, id, false)).toBe(false);
    expect(await repo.projectAndUserInCompany(A, pB, u.aBim)).toEqual({ project: false, user: true });
  });

  it('claims each OpenInbox message once, and finds the conversation parent', async () => {
    const m = { messageId: 4242, threadId: 77, fromAddress: 'eng@pmc.ae', fromName: 'Eng', subject: 'Sleeve', receivedAt: new Date('2026-12-26T08:00:00Z') };
    const first = await repo.claimMessage(A, m);
    expect(first).toBeTruthy();
    expect(await repo.claimMessage(A, m)).toBeNull();
    expect(await repo.claimMessage(B, m)).toBeTruthy(); // another company's instance may reuse the id
    await repo.finishItem(A, first!, { status: 'filed', projectId: pA, target: 'rfi', resourceType: 'rfi', resourceId: randomUUID(), files: [{ name: 'a.pdf', size: 3, contentType: 'application/pdf', storageKey: 'k', skippedReason: null }] });
    const reply = await repo.claimMessage(A, { ...m, messageId: 4243, subject: 'Re: Sleeve' });
    const parent = await repo.findThreadParent(A, 77, pA, reply!);
    expect(parent).toMatchObject({ id: first, status: 'filed', files: [{ name: 'a.pdf' }] });
    expect(await repo.findThreadParent(A, 77, pB, reply!)).toBeNull();
    const items = await repo.listItems(A, { limit: 10 });
    expect(items.map((i) => i.openinboxMessageId).sort()).toEqual([4242, 4243]);
  });

  it('refuses an unknown status', async () => {
    const id = await repo.claimMessage(A, { messageId: 5000, threadId: null, fromAddress: 'x@y.com', fromName: null, subject: '', receivedAt: new Date() });
    await expect(repo.finishItem(A, id!, { status: 'bogus' as any })).rejects.toMatchObject({ code: '23514' });
  });

  it('alerts the active people in the role', async () => {
    expect(await repo.usersWithRole(A, pA, 'bim_coordinator')).toEqual([u.aBim]);
    await admin`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${pA}, ${u.aBim}, ${A}, 'viewer')`;
    expect(await repo.usersWithRole(A, pA, 'bim_coordinator')).toEqual([u.aBim]);
    expect(await repo.usersWithRole(A, pA, 'nobody')).toEqual([]);
  });

  it('a company cannot write intake rows into another company', async () => {
    await expect(app.begin(async (t) => {
      await t`SELECT set_config('app.current_company_id', ${A}, true)`;
      await t`INSERT INTO mail_intake_items (company_id, openinbox_message_id, from_address, received_at, status) VALUES (${B}, 1, 'x@y.com', NOW(), 'filed')`;
    })).rejects.toThrow();
  });

  it('mail_accounts now accepts the openinbox provider', async () => {
    const [c] = await admin`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'mail_accounts_provider_check'`;
    expect(c.def).toContain('openinbox');
  });
});
