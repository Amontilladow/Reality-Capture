import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { OwnerProfileService } from './owner-profile.service';

// Owner profile (held migration 141) against a real database, run as the RLS-subject app_user: the owner scope can
// save, publish and unpublish; the public read sees only the published snapshot; tenant and plain sessions see
// nothing; the app role cannot delete the audit trail.
//
// Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://owner... DRAWING_DB_TEST_APP_URL=postgres://app_user...
// The held migration is applied here (it is idempotent), as the other held-migration specs do; the deploy never runs it.
const URL = process.env.DRAWING_DB_TEST_URL;
const APP_URL = process.env.DRAWING_DB_TEST_APP_URL ?? process.env.REQ_PG_URL ?? URL;
const d = URL ? describe : describe.skip;

d('Owner profile (real database, migration 141)', () => {
  let admin: postgres.Sql;
  let app: postgres.Sql;
  const company = randomUUID();
  const owner = randomUUID();
  const scoped = (flag: string, value: string) => <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
    app.begin(async (tx) => { await tx`SELECT set_config(${flag}, ${value}, true)`; return fn(tx as unknown as postgres.TransactionSql); });
  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) => scoped('app.current_company_id', c)(fn),
    withSystemBypass: scoped('app.system_bypass', 'true'),
    withPlatformOwner: scoped('app.platform_owner', 'true'),
  } as never;
  const storage = { deleteIfExists: async () => undefined, getDownloadUrl: async (k: string) => `https://signed.test/${k}`, getReadUrl: async (k: string) => `https://signed.test/${k}` } as never;
  const access = { hasAllProjectsAccess: () => true } as never;
  const cfg = (on: boolean) => ({ get: (k: string) => (k === 'OWNER_PROFILE_PUBLIC' && on ? 'true' : undefined) }) as never;
  const o = () => ({ id: owner, email: `owner-${owner}@m4os.test`, companyRole: 'super_admin' }) as never;

  beforeAll(async () => {
    admin = postgres(URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    app = postgres(APP_URL!, { transform: postgres.camel, max: 4, onnotice: () => undefined });
    await admin.unsafe(readFileSync(join(__dirname, '../../database/pending-migrations/141_owner_profile.sql'), 'utf8'));
    await admin`INSERT INTO companies (id, name, slug) VALUES (${company}, ${'op-' + company}, ${'op-' + company})`;
    await admin`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, email_verified)
                VALUES (${owner}, ${company}, ${`owner-${owner}@m4os.test`}, 'Owner', 'T', 'super_admin', true)`;
    await admin`DELETE FROM owner_profile`;
  });

  afterAll(async () => {
    await admin`DELETE FROM owner_profile`;
    await admin`DELETE FROM owner_profile_audit WHERE user_id = ${owner}`;
    await admin`DELETE FROM users WHERE company_id = ${company}`;
    await admin`DELETE FROM companies WHERE id = ${company}`;
    await admin.end();
    await app.end();
  });

  it('saves a draft that the public cannot see, publishes it, and serves only the published snapshot', async () => {
    const svc = new OwnerProfileService(db, storage, cfg(true), access);
    await svc.saveDraft(o(), { headline: 'First headline' });
    await expect(svc.publicProfile()).rejects.toThrow('Not found');

    await svc.publish(o());
    expect((await svc.publicProfile()).headline).toBe('First headline');

    // A later draft edit stays private until the next publish.
    await svc.saveDraft(o(), { headline: 'Second headline' });
    expect((await svc.publicProfile()).headline).toBe('First headline');
    expect((await svc.get(o())).unpublishedChanges).toBe(true);

    await svc.unpublish(o());
    await expect(svc.publicProfile()).rejects.toThrow('Not found');

    const actions = (await svc.auditTrail()).map((r) => (r as { action: string }).action);
    expect(actions).toEqual(expect.arrayContaining(['owner_profile.draft_saved', 'owner_profile.published', 'owner_profile.unpublished']));
  });

  it('the public route stays 404 while the server switch is off', async () => {
    const svc = new OwnerProfileService(db, storage, cfg(true), access);
    await svc.publish(o());
    await expect(new OwnerProfileService(db, storage, cfg(false), access).publicProfile()).rejects.toThrow('Not found');
  });

  it('row-level security: tenant and plain sessions see nothing and cannot write; the system scope can only read', async () => {
    expect(await scoped('app.current_company_id', company)((s) => s`SELECT * FROM owner_profile`)).toHaveLength(0);
    expect(await app`SELECT * FROM owner_profile`).toHaveLength(0);
    expect(await app`SELECT * FROM owner_profile_audit`).toHaveLength(0);
    await expect(scoped('app.current_company_id', company)((s) => s`UPDATE owner_profile SET published = NULL RETURNING id`)).resolves.toHaveLength(0);
    await expect(scoped('app.system_bypass', 'true')((s) => s`UPDATE owner_profile SET published = NULL RETURNING id`)).resolves.toHaveLength(0);
    await expect(scoped('app.current_company_id', company)((s) => s`INSERT INTO owner_profile (id) VALUES (1) ON CONFLICT DO NOTHING`)).rejects.toThrow();
    expect(await scoped('app.system_bypass', 'true')((s) => s`SELECT id FROM owner_profile`)).toHaveLength(1);
  });

  it('the app role cannot delete the profile or its audit trail', async () => {
    await expect(scoped('app.platform_owner', 'true')((s) => s`DELETE FROM owner_profile_audit`)).rejects.toThrow(/permission denied/);
    await expect(scoped('app.platform_owner', 'true')((s) => s`DELETE FROM owner_profile`)).rejects.toThrow(/permission denied/);
  });

  it('there is only ever one profile row', async () => {
    await expect(admin`INSERT INTO owner_profile (id) VALUES (2)`).rejects.toThrow();
  });
});
