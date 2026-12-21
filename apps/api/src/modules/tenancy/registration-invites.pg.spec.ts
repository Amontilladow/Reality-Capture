/**
 * Real-PostgreSQL proof of invite-only company registration (migration 106). DISPOSABLE DATABASE ONLY.
 * Skipped unless INVITE_PG_URL (runtime role app_user) and INVITE_PG_ADMIN_URL (owner role) are set, and the
 * database name contains "scratch" or "test". The database must have migrations 001-107 applied.
 * Uses the REAL TenancyService, the REAL DatabaseService and the REAL operator script (create-company-invite.ts).
 * Synthetic data only; passwords are random per run and never printed.
 */
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import { execFileSync } from 'child_process';
import { randomBytes, createHash } from 'crypto';
import { join } from 'path';
import { TenancyService } from './tenancy.service';
import { DatabaseService } from '../../database/database.service';

const RT = process.env.INVITE_PG_URL; const ADM = process.env.INVITE_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;

d('invite-only company registration on real PostgreSQL', () => {
  let rt: ReturnType<typeof postgres>; let adm: ReturnType<typeof postgres>; let svc: TenancyService; let db: DatabaseService;
  const tag = randomBytes(3).toString('hex');
  const pw = () => randomBytes(12).toString('hex') + 'Aa1!';
  const mkInvite = (email: string, days = 7): string => {
    const u = new URL(ADM!);
    const out = execFileSync('node', ['-r', 'ts-node/register', join(__dirname, '../../../scripts/create-company-invite.ts'), email, String(days), 'synthetic test'], {
      env: { ...process.env, DB_HOST: u.hostname, DB_PORT: u.port || '5432', DB_NAME: u.pathname.slice(1), DB_MIGRATOR_USER: decodeURIComponent(u.username), DB_MIGRATOR_PASSWORD: decodeURIComponent(u.password), DB_SSL: 'false' },
      cwd: join(__dirname, '../../..'),
    }).toString();
    const m = /\n([0-9a-f]{64})\n/.exec(out); if (!m) throw new Error('script printed no token'); return m[1];
  };
  const reg = (slug: string, email: string, token: string) => svc.register({ companyName: `Synthetic ${slug}`, slug, adminEmail: email, adminFirstName: 'Test', adminLastName: slug, adminPassword: pw(), inviteToken: token });
  const closed = async (p: Promise<unknown>) => { await expect(p).rejects.toMatchObject({ response: { code: 'REGISTRATION_CLOSED' } }); };

  beforeAll(() => {
    rt = postgres(RT!, { max: 4, onnotice: () => {}, transform: postgres.camel, types: { bigint: int8AsNumber } }); adm = postgres(ADM!, { max: 2, onnotice: () => {}, transform: postgres.camel });
    db = new DatabaseService(rt as never); svc = new TenancyService(db);
  });
  afterAll(async () => { await rt?.end(); await adm?.end(); });

  it('the table exists with RLS enabled and forced, and the runtime role cannot read or write it without the bypass', async () => {
    const [t] = await adm`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'company_registration_invites'`;
    expect(t).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    const seen = await rt.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${'11111111-1111-4111-8111-111111111111'}, true)`; return tx`SELECT count(*)::int AS n FROM company_registration_invites`; });
    expect(seen[0].n).toBe(0);
    await expect(rt`INSERT INTO company_registration_invites (token_hash, invited_email, expires_at) VALUES ('x', 'x@x.test', NOW() + interval '1 day')`).rejects.toBeDefined();
  });

  it('refuses unknown, malformed and empty tokens', async () => {
    await closed(reg(`unk-${tag}`, `unk-${tag}@m4os-test.invalid`, randomBytes(32).toString('hex')));
    await closed(reg(`mal-${tag}`, `mal-${tag}@m4os-test.invalid`, 'not-a-token'));
    await closed(reg(`emp-${tag}`, `emp-${tag}@m4os-test.invalid`, ''));
  });

  let aEmail = `a-${tag}@m4os-test.invalid`; let bEmail = `b-${tag}@m4os-test.invalid`;
  let aCompany: string; let bCompany: string; let aUser: string; let bUser: string; let tokenA: string;

  it('a valid invitation creates the company with the registering user as super_admin on the active enterprise plan', async () => {
    tokenA = mkInvite(aEmail);
    const wrong = reg(`a-${tag}`, `other-${tag}@m4os-test.invalid`, tokenA);
    await closed(wrong);                                             // wrong email: refused, and not burned
    const res = await reg(`a-${tag}`, aEmail.toUpperCase(), tokenA); // email match is case-insensitive
    aCompany = res.company.id as string; aUser = res.user.id as string;
    expect(res.user.companyRole).toBe('super_admin');
    const [row] = await adm`SELECT c.plan, s.status FROM companies c JOIN company_subscriptions s ON s.company_id = c.id WHERE c.id = ${aCompany}`;
    expect(row).toMatchObject({ plan: 'enterprise', status: 'active' });
    const [inv] = await adm`SELECT used_at, used_company_id FROM company_registration_invites WHERE token_hash = ${createHash('sha256').update(tokenA).digest('hex')}`;
    expect(inv.usedAt).not.toBeNull(); expect(inv.usedCompanyId).toBe(aCompany);
  });

  it('an invitation cannot be reused, even for the same email and a new slug', async () => {
    await closed(reg(`a2-${tag}`, aEmail, tokenA));
  });

  it('an expired invitation is refused; a revoked invitation (operator sets expiry to now) is refused', async () => {
    const e = `exp-${tag}@m4os-test.invalid`; const tExp = mkInvite(e);
    await adm`UPDATE company_registration_invites SET expires_at = NOW() - interval '1 minute' WHERE token_hash = ${createHash('sha256').update(tExp).digest('hex')}`;
    await closed(reg(`exp-${tag}`, e, tExp));
    const r = `rev-${tag}@m4os-test.invalid`; const tRev = mkInvite(r);
    await adm`UPDATE company_registration_invites SET expires_at = NOW() WHERE token_hash = ${createHash('sha256').update(tRev).digest('hex')}`;
    await closed(reg(`rev-${tag}`, r, tRev));
    const [none] = await adm`SELECT count(*)::int AS n FROM companies WHERE slug IN (${`exp-${tag}`}, ${`rev-${tag}`})`;
    expect(none.n).toBe(0);
  });

  it('a failure after the claim (slug already taken) rolls back and does not burn the invitation', async () => {
    const e = `dup-${tag}@m4os-test.invalid`; const t = mkInvite(e);
    await expect(reg(`a-${tag}`, e, t)).rejects.toMatchObject({ status: 409 });
    const [inv] = await adm`SELECT used_at FROM company_registration_invites WHERE token_hash = ${createHash('sha256').update(t).digest('hex')}`;
    expect(inv.usedAt).toBeNull();
    const res = await reg(`dup-${tag}`, e, t);                       // the same invitation still works with a free slug
    expect(res.user.companyRole).toBe('super_admin');
  });

  it('two concurrent registrations on one invitation: exactly one succeeds', async () => {
    const e = `race-${tag}@m4os-test.invalid`; const t = mkInvite(e);
    const out = await Promise.allSettled([reg(`race1-${tag}`, e, t), reg(`race2-${tag}`, e, t)]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
  });

  it('Company A and Company B are isolated from each other (runtime role, tenant sessions)', async () => {
    const tokenB = mkInvite(bEmail);
    const rb = await reg(`b-${tag}`, bEmail, tokenB); bCompany = rb.company.id as string; bUser = rb.user.id as string;
    const asA = await db.withTenant(aCompany, (s) => s`SELECT id, email FROM users`);
    const asB = await db.withTenant(bCompany, (s) => s`SELECT id, email FROM users`);
    expect(asA.map((r) => r.id)).toEqual([aUser]); expect(asB.map((r) => r.id)).toEqual([bUser]);
    expect(await db.withTenant(aCompany, (s) => s`SELECT id FROM users WHERE id = ${bUser}`)).toHaveLength(0);
    expect(await db.withTenant(bCompany, (s) => s`SELECT id FROM companies WHERE id = ${aCompany}`)).toHaveLength(0);
    expect(await db.withTenant(aCompany, (s) => s`SELECT 1 FROM company_subscriptions WHERE company_id = ${bCompany}`)).toHaveLength(0);
    const w = await db.withTenant(aCompany, (s) => s`UPDATE users SET first_name = 'x' WHERE id = ${bUser} RETURNING id`);
    expect(w).toHaveLength(0);                                       // cross-tenant write touches nothing
  });
});
