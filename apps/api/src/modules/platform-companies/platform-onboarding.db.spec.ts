import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PlatformCompaniesService, slugFromName } from './platform-companies.service';
import { PlatformCompaniesController } from './platform-companies.controller';
import { PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
import { ProjectsService } from '../projects/projects.service';
import { AuthService } from '../auth/auth.service';
import { resetJoinLinkReadyCache } from '../projects/join-link';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

// Owner-led onboarding against a real database: the owner creates a company and its first super admin invitation;
// people who join with that code get the company name locked and no position of their own; a project link only
// lets approved members of that company ask to join. Companies that existed before are checked to be untouched.
// Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Owner-led onboarding (real database)', () => {
  let sql: postgres.Sql;
  const legacy = randomUUID(); const legacyAdmin = randomUUID(); const legacyMember = randomUUID();
  let legacyProject: string;
  const createdCompanyIds: string[] = [];

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const subscription = { checkLimit: async () => ({ allowed: true }) } as never;
  const auth = new AuthService(db, { sign: () => 'jwt', signAsync: async () => 'jwt' } as never, { get: () => '15m', getOrThrow: () => '15m' } as never, {} as never);
  jest.spyOn(auth as never, 'issueTokens' as never).mockResolvedValue({ accessToken: 'a', refreshToken: 'r' } as never);
  jest.spyOn(auth, 'buildInvitationLink').mockImplementation((t: string) => `https://m4os.test/accept-invitation?token=${t}`);
  const sentTo: string[] = [];
  const sentLinks: string[] = [];
  const email = { sendInvitationEmail: async (to: string, link: string) => { sentTo.push(to); sentLinks.push(link); return { accepted: [to], rejected: [], messageId: 'm' }; } } as never;
  const owner = new PlatformCompaniesService(db, auth, email);
  const projects = new ProjectsService(db, subscription, { resolveUrls: async () => new Map() } as never, {} as never, sessionInvalidationOff());

  const fingerprint = async () => JSON.stringify({
    companies: await sql`SELECT id, name, signup_code, is_active, settings FROM companies WHERE id = ${legacy}`,
    users: await sql`SELECT id, email, company_role, requested_company_role, is_active FROM users WHERE company_id = ${legacy} ORDER BY id`,
    projects: await sql`SELECT id, name FROM projects WHERE company_id = ${legacy}`,
    members: await sql`SELECT user_id, role FROM project_members WHERE company_id = ${legacy} ORDER BY user_id`,
  });
  const userByEmail = async (e: string) => (await sql`SELECT * FROM users WHERE email = ${e}`)[0];
  const signup = (dto: Record<string, unknown>) => auth.selfSignup({ firstName: 'Ali', lastName: 'Rateb', password: 'password-123', ...dto } as never);
  const makeApproved = async (companyId: string, mail: string, role = 'bim_coordinator') => {
    const id = randomUUID();
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${id}, ${companyId}, ${mail}, 'A', 'B', ${role})`;
    return id;
  };

  beforeAll(async () => {
    resetJoinLinkReadyCache();
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    await sql.unsafe(readFileSync(join(__dirname, '../../database/migrations/134_project_join_link.sql'), 'utf8'));
    // Re-running 134 restores its original policy, so put back the empty-setting guard of 145.
    await sql.unsafe(readFileSync(join(__dirname, '../../database/migrations/145_tenant_policy_empty_guard.sql'), 'utf8'));
    await sql`INSERT INTO companies (id, name, slug, signup_code) VALUES (${legacy}, 'Legacy Co', ${'legacy-' + legacy.slice(0, 8)}, 'LEGACY12')`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${legacyAdmin}, ${legacy}, ${legacyAdmin + '@l.co'}, 'Old', 'Admin', 'super_admin')`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${legacyMember}, ${legacy}, ${legacyMember + '@l.co'}, 'Old', 'Member', 'bim_coordinator')`;
    legacyProject = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${legacyProject}, ${legacy}, 'YBV', ${legacyAdmin})`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${legacyProject}, ${legacyMember}, ${legacy}, 'viewer')`;
  });
  afterAll(async () => {
    try {
      for (const c of [legacy, ...createdCompanyIds]) {
        await sql`DELETE FROM project_join_requests WHERE company_id = ${c}`;
        await sql`DELETE FROM project_members WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM company_subscriptions WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end(); }
  });

  it('only the platform owner can reach the console (everyone else is answered 404)', () => {
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, PlatformCompaniesController)).toBe('hidden');
    expect(slugFromName('M4 Contracting S.A.R.L.')).toBe('m4-contracting-s-a-r-l');
  });

  let acme: { id: string; signupCode: string };
  it('creates a company with a unique code and an invitation for its first super admin', async () => {
    const before = await fingerprint();
    const res = await owner.create({ companyName: 'Acme Builders', superAdminEmail: 'Boss@Acme.test', planTier: 'professional', renewalDate: '2027-06-30T00:00:00.000Z' });
    createdCompanyIds.push(res.id);
    acme = { id: res.id, signupCode: res.signupCode };
    expect(res.invitationSent).toBe(true);
    expect(res).not.toHaveProperty('invitationLink');
    expect(sentTo).toContain('boss@acme.test');

    const [company] = await sql`SELECT * FROM companies WHERE id = ${res.id}`;
    expect(company.settings).toEqual({ signupLocked: true });
    expect(company.signupCode).toBe(res.signupCode);
    const [sub] = await sql`SELECT cs.status, cs.current_period_end, sp.tier FROM company_subscriptions cs JOIN subscription_plans sp ON sp.id = cs.plan_id WHERE cs.company_id = ${res.id}`;
    expect(sub.tier).toBe('professional');
    expect(new Date(sub.currentPeriodEnd).toISOString()).toBe('2027-06-30T00:00:00.000Z');

    await expect(owner.create({ companyName: 'Acme Builders', superAdminEmail: 'x@acme.test' })).rejects.toThrow(/already taken/);
    expect(await fingerprint()).toBe(before); // no existing company, user or project changed
  });

  it('the first super admin accepts the invitation and is a super admin at once, with no approval', async () => {
    const token = sentLinks[sentTo.indexOf('boss@acme.test')].split('token=')[1];
    const [inv] = await sql`SELECT invitation_token FROM users WHERE email = 'boss@acme.test'`;
    // Only the digest is stored, and the digest is not itself a working link.
    expect(inv.invitationToken).toMatch(/^h1:[0-9a-f]{64}$/);
    await expect(auth.getInvitation(inv.invitationToken)).rejects.toThrow(/invalid/i);
    const accepted = await auth.acceptInvitation({ token, firstName: 'Big', lastName: 'Boss', password: 'password-123' } as never);
    expect(accepted.user.companyRole).toBe('super_admin');
    expect(accepted.user.pendingApproval).toBe(false);
  });

  it('a person joining with the code gets the company name locked and no position of their own', async () => {
    expect(await auth.signupInfo(acme.signupCode)).toEqual({ companyName: 'Acme Builders', locked: true });
    // whatever the client sends for name and role is ignored
    const res = await signup({ signupCode: acme.signupCode, email: 'ali@x.test', organizationName: 'Somebody Else', requestedRole: 'project_manager' });
    expect(res.user.pendingApproval).toBe(true);
    const row = await userByEmail('ali@x.test');
    expect(row.organizationName).toBe('Acme Builders');
    expect(row.companyRole).toBe('client_representative');
    expect(row.requestedCompanyRole).toBe('client_representative');
    // and they can sign up with nothing but their details
    await expect(signup({ signupCode: acme.signupCode, email: 'sara@x.test' })).resolves.toBeDefined();
  });

  it('companies that existed before behave exactly as they did', async () => {
    expect(await auth.signupInfo('LEGACY12')).toEqual({ companyName: 'Legacy Co', locked: false });
    await expect(signup({ signupCode: 'LEGACY12', email: 'new@l.co' })).rejects.toBeInstanceOf(BadRequestException); // still must give both
    const res = await signup({ signupCode: 'LEGACY12', email: 'new@l.co', organizationName: 'AECOM', requestedRole: 'bim_coordinator' });
    expect(res.user.pendingApproval).toBe(true);
    const row = await userByEmail('new@l.co');
    expect(row.organizationName).toBe('AECOM');
    expect(row.requestedCompanyRole).toBe('bim_coordinator');
  });

  it('suspending a company is real and reversible, and the owner cannot lock themselves out', async () => {
    await owner.setActive(acme.id, false, legacy);
    expect((await sql`SELECT is_active FROM companies WHERE id = ${acme.id}`)[0].isActive).toBe(false);
    await expect(signup({ signupCode: acme.signupCode, email: 'late@x.test' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(auth.signupInfo(acme.signupCode)).rejects.toBeInstanceOf(BadRequestException);
    await owner.setActive(acme.id, true, legacy);
    await expect(signup({ signupCode: acme.signupCode, email: 'late@x.test' })).resolves.toBeDefined();
    await expect(owner.setActive(legacy, false, legacy)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('replacing the code stops the old one; the list shows counts and never company content', async () => {
    const { signupCode } = await owner.regenerateCode(acme.id);
    expect(signupCode).not.toBe(acme.signupCode);
    await expect(auth.signupInfo(acme.signupCode)).rejects.toBeInstanceOf(BadRequestException);
    acme.signupCode = signupCode;
    const row = (await owner.list()).find((c) => c.id === acme.id)!;
    expect(row.superAdmins).toBe(1);
    expect(row.planTier).toBe('professional');
    expect(Object.keys(row).sort()).toEqual(['activeProjects', 'activeUsers', 'createdAt', 'currentPeriodEnd', 'id', 'isActive', 'name', 'planTier', 'signupCode', 'slug', 'subscriptionStatus', 'superAdmins', 'trialEndsAt']);
  });

  describe('project link', () => {
    let proj: string; let code: string; let bimId: string; let subId: string; let pendingId: string;
    beforeAll(async () => {
      proj = randomUUID();
      const [boss] = await sql`SELECT id FROM users WHERE email = 'boss@acme.test'`;
      await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${proj}, ${acme.id}, 'Dive', ${boss.id})`;
      bimId = await makeApproved(acme.id, 'bim@acme.test');
      subId = await makeApproved(acme.id, 'sub@acme.test', 'sub_civil_engineer');
      pendingId = (await userByEmail('ali@x.test')).id;
      code = (await projects.regenerateJoinCode(acme.id, proj)).joinCode!;
    });
    const roleOf = async (uid: string) => (await sql`SELECT role FROM project_members WHERE project_id = ${proj} AND user_id = ${uid}`)[0]?.role as string | undefined;

    it('is refused for a stranger from another company and for someone not yet approved', async () => {
      await expect(projects.requestToJoin({ id: legacyMember, companyId: legacy }, code)).rejects.toBeInstanceOf(NotFoundException);
      await expect(projects.requestToJoin({ id: bimId, companyId: acme.id }, 'NOSUCHCODE')).rejects.toBeInstanceOf(NotFoundException);
      await expect(projects.requestToJoin({ id: pendingId, companyId: acme.id }, code)).rejects.toBeInstanceOf(ForbiddenException);
      expect((await sql`SELECT 1 FROM project_join_requests WHERE project_id = ${proj}`).length).toBe(0);
    });

    it('an approved member files one request; the approver sets the project role', async () => {
      expect((await projects.requestToJoin({ id: bimId, companyId: acme.id }, code)).status).toBe('pending');
      await projects.requestToJoin({ id: bimId, companyId: acme.id }, code); // again: still one
      const pending = await projects.listJoinRequests(acme.id, proj);
      expect(pending.length).toBe(1);
      expect(await roleOf(bimId)).toBeUndefined(); // not on the project until approved
      await projects.decideJoinRequest(acme.id, proj, pending[0].id as string, bimId, { approve: true, role: 'site_engineer' });
      expect(await roleOf(bimId)).toBe('site_engineer');
      expect((await projects.requestToJoin({ id: bimId, companyId: acme.id }, code)).status).toBe('member');
      await expect(projects.decideJoinRequest(acme.id, proj, pending[0].id as string, bimId, { approve: true })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('subcontractor staff always join as subcontractor, and a rejection adds nobody', async () => {
      await projects.requestToJoin({ id: subId, companyId: acme.id }, code);
      const [req] = await projects.listJoinRequests(acme.id, proj);
      await projects.decideJoinRequest(acme.id, proj, req.id as string, bimId, { approve: true, role: 'project_lead' });
      expect(await roleOf(subId)).toBe('subcontractor');

      const other = await makeApproved(acme.id, 'rej@acme.test');
      await projects.requestToJoin({ id: other, companyId: acme.id }, code);
      const [r2] = await projects.listJoinRequests(acme.id, proj);
      await projects.decideJoinRequest(acme.id, proj, r2.id as string, bimId, { approve: false });
      expect(await roleOf(other)).toBeUndefined();
    });

    it('replacing a project link stops the old one and touches no other project', async () => {
      const before = await fingerprint();
      const next = (await projects.regenerateJoinCode(acme.id, proj)).joinCode!;
      expect(next).not.toBe(code);
      await expect(projects.requestToJoin({ id: bimId, companyId: acme.id }, code)).rejects.toBeInstanceOf(NotFoundException);
      expect(await fingerprint()).toBe(before);
    });
  });

  it('after everything above, the pre-existing company is exactly as it was', async () => {
    const [u] = await sql`SELECT count(*)::int AS n FROM users WHERE company_id = ${legacy}`;
    expect(u.n).toBe(3); // admin, member and the one legacy sign-up made above; nothing else
    expect((await sql`SELECT join_code FROM projects WHERE id = ${legacyProject}`)[0].joinCode).toBeNull();
  });
});
