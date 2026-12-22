import postgres from 'postgres';
import { readFileSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { UsersService } from '../users/users.service';
import { AuthService } from '../auth/auth.service';
import { resetJoinLinkReadyCache } from './join-link';

// Project join link, against a real database that has migration 134 applied.
// Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Project join link (real database)', () => {
  let sql: postgres.Sql;
  const company = randomUUID(); const adminId = randomUUID();
  let dive: string; let ybv: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;
  const subscription = { checkLimit: async () => ({ allowed: true }) } as never;
  const auth = new AuthService(db, { sign: () => 'jwt', signAsync: async () => 'jwt' } as never, { get: () => '15m', getOrThrow: () => '15m' } as never, {} as never);
  jest.spyOn(auth as never, 'issueTokens' as never).mockResolvedValue({ accessToken: 'a', refreshToken: 'r' } as never);
  const users = new UsersService(db, subscription, auth, { denyFutureAccess: async () => undefined, allowFutureAccess: async () => undefined } as never, { invalidateUserSessions: async () => undefined } as never);
  const projects = new ProjectsService(db, subscription, { resolveUrls: async () => new Map() } as never);

  const signup = (code: string, email: string) =>
    auth.selfSignup({ signupCode: code, firstName: 'Ali', lastName: 'Rateb', email, password: 'password-123', organizationName: 'M4', requestedRole: 'bim_coordinator' } as never);
  const user = async (email: string) => (await sql`SELECT * FROM users WHERE email = ${email}`)[0];
  const memberRole = async (project: string, userId: string) =>
    (await sql`SELECT role FROM project_members WHERE project_id = ${project} AND user_id = ${userId}`)[0]?.role as string | undefined;

  beforeAll(async () => {
    resetJoinLinkReadyCache();
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    // Migration 134 is not released yet, so the spec applies it itself (it is additive and safe to run twice).
    await sql.unsafe(readFileSync(join(__dirname, '../../database/pending-migrations/134_project_join_link.sql'), 'utf8'));
    await sql`INSERT INTO companies (id, name, slug, signup_code) VALUES (${company}, ${'t-' + company}, ${'t-' + company}, 'COMPANY1')`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${adminId}, ${company}, ${adminId + '@t.co'}, 'Moe', 'A', 'super_admin')`;
    dive = randomUUID(); ybv = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${dive}, ${company}, 'Dive', ${adminId})`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${ybv}, ${company}, 'YBV', ${adminId})`;
  });
  afterAll(async () => {
    try {
      await sql`UPDATE users SET requested_project_id = NULL WHERE company_id = ${company}`;
      await sql`DELETE FROM project_members WHERE company_id = ${company}`;
      await sql`DELETE FROM projects WHERE company_id = ${company}`;
      await sql`DELETE FROM users WHERE company_id = ${company}`;
      await sql`DELETE FROM companies WHERE id = ${company}`;
    } finally { await sql.end(); }
  });

  it('gives each project its own code, and replacing one leaves the others alone', async () => {
    expect((await projects.getJoinCode(company, dive)).joinCode).toBeNull();
    const a = await projects.regenerateJoinCode(company, dive);
    const b = await projects.regenerateJoinCode(company, ybv);
    expect(a.joinCode).not.toBe(b.joinCode);
    const a2 = await projects.regenerateJoinCode(company, dive);
    expect(a2.joinCode).not.toBe(a.joinCode);
    expect((await projects.getJoinCode(company, ybv)).joinCode).toBe(b.joinCode);
    // the old Dive code no longer signs anyone up
    await expect(signup(a.joinCode!, 'old@t.co')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('signing up with a project code waits for approval; approval puts the person on that project only', async () => {
    const code = (await projects.getJoinCode(company, dive)).joinCode!;
    const res = await signup(code, 'ali@t.co');
    expect(res.user.pendingApproval).toBe(true);
    const created = await user('ali@t.co');
    expect(created.companyId).toBe(company);
    expect(created.requestedProjectId).toBe(dive);
    expect(await memberRole(dive, created.id)).toBeUndefined(); // not on the project before approval

    await users.update(company, adminId, 'super_admin', created.id, { companyRole: 'bim_coordinator' } as never);
    expect(await memberRole(dive, created.id)).toBe('viewer');
    expect(await memberRole(ybv, created.id)).toBeUndefined();
    expect((await user('ali@t.co')).requestedProjectId).toBeNull();
  });

  it('the company-wide code still works and adds nobody to any project', async () => {
    await signup('COMPANY1', 'plain@t.co');
    const created = await user('plain@t.co');
    expect(created.requestedProjectId).toBeNull();
    await users.update(company, adminId, 'super_admin', created.id, { companyRole: 'bim_coordinator' } as never);
    expect((await sql`SELECT 1 FROM project_members WHERE user_id = ${created.id}`).length).toBe(0);
  });

  it('an unknown code is refused', async () => {
    await expect(signup('NOPE1234', 'x@t.co')).rejects.toBeInstanceOf(BadRequestException);
  });
});
