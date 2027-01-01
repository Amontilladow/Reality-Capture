import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { UsersService } from '../users/users.service';
import { UsersController } from '../users/users.controller';
import { AuthService } from '../auth/auth.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { emailNotAccepted } from '../../test-utils/email-stub';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

// Directive 9: invitation -> registration -> approval, and the project organization designation, against a real
// database. Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://... (migrations <= 108).
//
// Model under test (each field controls exactly one thing):
//   users.company_role                      company-level authorization role (set only by an approver)
//   users.requested_company_role            what the invitee asked for, pending approval
//   project_members.role                    project-level role (lead / viewer / subcontractor)
//   project_organization_members.slot       the party a person represents on THIS project (designation)
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Invitation, registration and project organization designation (real database)', () => {
  let sql: postgres.Sql;
  const companyA = randomUUID(); const companyB = randomUUID();
  const adminId = randomUUID(); const bystanderId = randomUUID(); const otherAdminId = randomUUID();
  let projectA: string; let projectB: string;

  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.current_company_id', ${c}, true)`; return fn(tx as unknown as postgres.TransactionSql); }),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) =>
      sql.begin(async (tx) => { await tx`SELECT set_config('app.system_bypass', 'true', true)`; return fn(tx as unknown as postgres.TransactionSql); }),
  } as never;

  const subscription = { checkLimit: async () => ({ allowed: true }) } as never;
  const auth = new AuthService(db, { sign: () => 'jwt', signAsync: async () => 'jwt' } as never, { get: () => '15m', getOrThrow: () => '15m' } as never, {} as never);
  jest.spyOn(auth as never, 'issueTokens' as never).mockResolvedValue({ accessToken: 'a', refreshToken: 'r' } as never);
  const sessions = sessionInvalidationOff();
  const allowFutureAccess = jest.fn(async () => undefined);
  const users = new UsersService(db, subscription, auth, { denyFutureAccess: async () => undefined, allowFutureAccess } as never, sessions, emailNotAccepted());
  const projects = new ProjectsService(db, subscription, { resolveUrls: async () => new Map() } as never, {} as never, sessions);
  const controller = new ProjectsController(projects, users);
  const projectAuth = new ProjectAuthorizationService(db);
  const adminUser = () => ({ id: adminId, companyId: companyA, companyRole: 'super_admin' }) as never;

  const row = async (email: string) => (await sql`SELECT * FROM users WHERE email = ${email}`)[0];
  const slotOf = async (userId: string, pid = projectA) =>
    (await sql`SELECT slot FROM project_organization_members WHERE project_id = ${pid} AND user_id = ${userId}`)[0]?.slot as string | undefined;
  const accept = (token: string, requestedRole = 'bim_coordinator', name = 'Ali') =>
    auth.acceptInvitation({ token, firstName: name, lastName: 'Rateb', password: 'password-123', requestedRole } as never);

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 10, onnotice: () => undefined });
    for (const c of [companyA, companyB]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${adminId}, ${companyA}, ${adminId + '@t.co'}, 'Moe', 'A', 'super_admin')`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${bystanderId}, ${companyA}, ${bystanderId + '@t.co'}, 'By', 'Stander', 'bim_coordinator')`;
    await sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${otherAdminId}, ${companyB}, ${otherAdminId + '@t.co'}, 'Other', 'Admin', 'super_admin')`;
    projectA = randomUUID(); projectB = randomUUID();
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectA}, ${companyA}, 'A', ${adminId})`;
    await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${projectB}, ${companyB}, 'B', ${otherAdminId})`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${adminId}, ${companyA}, 'project_lead')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${bystanderId}, ${companyA}, 'viewer')`;
  });
  afterAll(async () => {
    try {
      for (const c of [companyA, companyB]) {
        await sql`DELETE FROM project_organization_members WHERE company_id = ${c}`;
        await sql`DELETE FROM project_members WHERE company_id = ${c}`;
        await sql`DELETE FROM projects WHERE company_id = ${c}`;
        await sql`DELETE FROM users WHERE company_id = ${c}`;
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  it.each([['main_contractor', 'mc'], ['pmc', 'consultant'], ['client', 'client']])(
    'a %s invitation records that organization on the project and survives registration and approval (%s)', async (slot, tag) => {
      const email = `${tag}-${randomUUID().slice(0, 6)}@m4.co`;
      const res = await controller.inviteToProject(adminUser(), projectA, { email, organizationSlot: slot } as never) as { data: { userId: string; invitationToken: string; organizationSlot: string } };
      expect(res.data.organizationSlot).toBe(slot);
      const invited = await row(email);
      expect(invited.id).toBe(res.data.userId);
      expect(await slotOf(invited.id)).toBe(slot);                       // designation recorded at invitation
      expect(invited.companyRole).toBe('client_representative');          // placeholder company role: NOT derived from the slot
      const [member] = await sql`SELECT role FROM project_members WHERE project_id = ${projectA} AND user_id = ${invited.id}`;
      expect(member.role).toBe('viewer');

      await accept(res.data.invitationToken, 'bim_coordinator');
      const registered = await row(email);
      expect(registered.requestedCompanyRole).toBe('bim_coordinator');   // the invitee's own request, pending
      expect(registered.companyRole).toBe('client_representative');        // still the placeholder until approved
      expect(await slotOf(invited.id)).toBe(slot);                        // registration does not touch the designation

      await users.update(companyA, adminId, 'super_admin', invited.id, { companyRole: 'bim_coordinator' } as never);
      const approved = await row(email);
      expect(approved.companyRole).toBe('bim_coordinator');               // company role changes ONLY by approval
      expect(approved.requestedCompanyRole).toBeNull();
      expect(await slotOf(invited.id)).toBe(slot);                        // ...and approval does not touch the designation
    });

  it('removing a member also removes their organization designation, and a leftover one is not listed', async () => {
    const email = `rm-${randomUUID().slice(0, 6)}@m4.co`;
    const res = await controller.inviteToProject(adminUser(), projectA, { email, organizationSlot: 'main_contractor' } as never) as { data: { userId: string } };
    const uid = res.data.userId;
    expect(await slotOf(uid)).toBe('main_contractor');
    expect((await projects.getOrganizationMembers(companyA, projectA) as unknown as { userId: string }[]).some((m) => m.userId === uid)).toBe(true);

    await controller.removeMember(adminUser(), projectA, uid);
    expect(await slotOf(uid)).toBeUndefined();                                           // designation went with the membership
    expect((await sql`SELECT 1 FROM project_members WHERE project_id = ${projectA} AND user_id = ${uid}`).length).toBe(0);
    expect((await projects.getOrganizationMembers(companyA, projectA) as unknown as { userId: string }[]).some((m) => m.userId === uid)).toBe(false);
    await expect(controller.removeMember(adminUser(), projectA, uid)).rejects.toBeInstanceOf(NotFoundException); // nothing left: honest 404

    // A designation left behind by the old behaviour (membership already gone) is hidden from the list and can still be cleared.
    await sql`INSERT INTO project_organization_members (project_id, user_id, company_id, slot, added_by) VALUES (${projectA}, ${uid}, ${companyA}, 'client', ${adminId})`;
    expect((await projects.getOrganizationMembers(companyA, projectA) as unknown as { userId: string }[]).some((m) => m.userId === uid)).toBe(false);
    await controller.removeMember(adminUser(), projectA, uid);
    expect(await slotOf(uid)).toBeUndefined();
  });

  it('an unaccepted invitation can be cancelled; an accepted account cannot be', async () => {
    const email = `cx-${randomUUID().slice(0, 6)}@m4.co`;
    const res = await controller.inviteToProject(adminUser(), projectA, { email, organizationSlot: 'pmc' } as never) as { data: { userId: string; invitationToken: string } };
    const uid = res.data.userId;
    await expect(users.cancelInvitation(companyB, uid)).rejects.toBeInstanceOf(NotFoundException);   // another company cannot reach it
    expect((await row(email)).isActive).toBe(true);

    await users.cancelInvitation(companyA, uid);                                                       // the super-admin gate is on the route (see the metadata test below)
    const after = await row(email);
    expect(after.isActive).toBe(false);
    expect(after.invitationToken).toBeNull();                                                          // the link no longer works
    expect(await slotOf(uid)).toBeUndefined();
    expect((await sql`SELECT 1 FROM project_members WHERE user_id = ${uid}`).length).toBe(0);
    await expect(accept(res.data.invitationToken)).rejects.toBeDefined();                              // cannot be registered after cancelling

    const email2 = `ok-${randomUUID().slice(0, 6)}@m4.co`;
    const r2 = await controller.inviteToProject(adminUser(), projectA, { email: email2 } as never) as { data: { userId: string; invitationToken: string } };
    await accept(r2.data.invitationToken);
    await expect(users.cancelInvitation(companyA, r2.data.userId)).rejects.toThrow(/already accepted/);
    expect((await row(email2)).isActive).toBe(true);
  });

  it('the position is chosen by the inviter and locked: the invitee cannot change it', async () => {
    // super admin assigns it: final, no approval step, and whatever the invitee sends is ignored
    const e1 = `lk-${randomUUID().slice(0, 6)}@m4.co`;
    const r1 = await controller.inviteToProject(adminUser(), projectA, { email: e1, companyRole: 'bim_manager', organizationSlot: 'main_contractor' } as never) as { data: { invitationToken: string } };
    expect(await auth.getInvitation(r1.data.invitationToken)).toEqual({ email: e1, position: 'bim_manager' });
    const a1 = await accept(r1.data.invitationToken, 'client_representative') as { user: { pendingApproval: boolean; companyRole: string } };
    expect(a1.user.pendingApproval).toBe(false);
    expect(await row(e1)).toMatchObject({ companyRole: 'bim_manager', requestedCompanyRole: null });

    // anyone else assigns it: still locked, but it waits for an admin's approval and grants nothing until then
    const e2 = `lk-${randomUUID().slice(0, 6)}@m4.co`;
    const r2 = await users.invite(companyA, bystanderId, 'project_manager', { email: e2, companyRole: 'bim_coordinator' } as never) as { invitationToken: string };
    expect(await row(e2)).toMatchObject({ companyRole: 'client_representative', requestedCompanyRole: 'bim_coordinator' });
    const a2 = await accept(r2.invitationToken, 'bim_manager') as { user: { pendingApproval: boolean } };
    expect(a2.user.pendingApproval).toBe(true);
    expect(await row(e2)).toMatchObject({ companyRole: 'client_representative', requestedCompanyRole: 'bim_coordinator' }); // the invitee's bim_manager was ignored

    // an inviter cannot assign a position above their own
    await expect(users.invite(companyA, bystanderId, 'project_manager', { email: `lk-${randomUUID().slice(0, 6)}@m4.co`, companyRole: 'company_admin' } as never)).rejects.toBeInstanceOf(ForbiddenException);

    // older-style invitation (no position assigned): the invitee must choose, still pending approval
    const e3 = `lk-${randomUUID().slice(0, 6)}@m4.co`;
    const r3 = await users.invite(companyA, adminId, 'super_admin', { email: e3 } as never) as { invitationToken: string };
    expect(await auth.getInvitation(r3.invitationToken)).toEqual({ email: e3, position: null });
    await expect(auth.acceptInvitation({ token: r3.invitationToken, firstName: 'Al', lastName: 'Ri', password: 'password-123' } as never)).rejects.toThrow(/choose your position/i);
    const a3 = await accept(r3.invitationToken, 'bim_coordinator') as { user: { pendingApproval: boolean } };
    expect(a3.user.pendingApproval).toBe(true);
    await expect(auth.getInvitation(r3.invitationToken)).rejects.toBeInstanceOf(BadRequestException);       // used links stop resolving
  });

  it('a removed person can be invited again by a super admin, gets a working new link, and can sign in; sign-up and sign-in explain the state', async () => {
    const email = `re-${randomUUID().slice(0, 6)}@m4.co`;
    const first = await controller.inviteToProject(adminUser(), projectA, { email } as never) as { data: { userId: string; invitationToken: string } };
    await users.cancelInvitation(companyA, first.data.userId);

    const code = `SC${randomUUID().slice(0, 6)}`;
    await sql`UPDATE companies SET signup_code = ${code} WHERE id = ${companyA}`;
    const signup = { signupCode: code, email, password: 'password-123', firstName: 'Ali', lastName: 'Rateb', organizationName: 'M4', requestedRole: 'bim_coordinator' } as never;
    await expect(auth.selfSignup(signup)).rejects.toThrow(/removed.*invite you again/i);                 // no duplicate, clear message
    await expect(auth.login({ email, password: 'password-123' } as never)).rejects.toThrow(/invitation was cancelled/i);

    // anyone below super admin cannot undo the removal
    await expect(users.invite(companyA, bystanderId, 'project_manager', { email } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await row(email)).isActive).toBe(false);

    const again = await users.invite(companyA, adminId, 'super_admin', { email } as never) as { id: string; invitationToken: string };
    expect(again.invitationToken).toBeTruthy();                                                           // a link is returned this time
    expect(allowFutureAccess).toHaveBeenCalledWith(again.id);                                              // the deactivation block is lifted
    expect(await row(email)).toMatchObject({ isActive: true, emailVerified: false });
    await accept(again.invitationToken);
    expect(await row(email)).toMatchObject({ isActive: true, emailVerified: true, firstName: 'Ali' });
    await expect(auth.login({ email, password: 'password-123' } as never)).resolves.toBeDefined();
    await expect(users.invite(companyA, adminId, 'super_admin', { email } as never)).rejects.toThrow(/already exists/);  // active again: normal rule

    // a previously accepted, then deactivated account: old password is discarded, new link works
    await users.update(companyA, adminId, 'super_admin', again.id, { isActive: false } as never);
    await expect(auth.login({ email, password: 'password-123' } as never)).rejects.toThrow(/deactivated/i);
    await expect(auth.selfSignup(signup)).rejects.toThrow(/removed/i);
    const third = await users.invite(companyA, adminId, 'super_admin', { email } as never) as { invitationToken: string };
    await expect(auth.login({ email, password: 'password-123' } as never)).rejects.toBeDefined();         // old credentials gone until the new password is set
    await auth.acceptInvitation({ token: third.invitationToken, firstName: 'Ali', lastName: 'Rateb', password: 'new-password-9', requestedRole: 'bim_coordinator' } as never);
    await expect(auth.login({ email, password: 'new-password-9' } as never)).resolves.toBeDefined();
  });

  it('removing a project member and cancelling an invitation are super-admin only (route metadata)', () => {
    const roles = (target: object, key: string) => Reflect.getMetadata('roles', (target as Record<string, object>)[key]) as string[];
    expect(roles(ProjectsController.prototype, 'removeMember')).toEqual(['super_admin']);
    expect(roles(ProjectsController.prototype, 'create')).toEqual(['super_admin']);                      // only a super admin creates projects
    expect(roles(UsersController.prototype, 'cancelInvitation')).toEqual(['super_admin']);
    expect(roles(UsersController.prototype, 'deactivate')).toEqual(['super_admin']);
  });

  it('an existing member\'s organization can be changed: it persists, a person holds one slot, and the company role is untouched', async () => {
    const before = (await row(`${bystanderId}@t.co`)).companyRole;
    await controller.addOrganizationMember(adminUser(), projectA, 'client', { userId: bystanderId } as never);
    expect(await slotOf(bystanderId)).toBe('client');
    await controller.addOrganizationMember(adminUser(), projectA, 'main_contractor', { userId: bystanderId } as never);
    expect(await slotOf(bystanderId)).toBe('main_contractor');
    const count = (await sql`SELECT count(*)::int AS n FROM project_organization_members WHERE project_id = ${projectA} AND user_id = ${bystanderId}`)[0].n;
    expect(count).toBe(1);
    expect((await row(`${bystanderId}@t.co`)).companyRole).toBe(before);
    // what the team screen and the person's own dashboard both read, after a fresh read
    const listed = await projects.getOrganizationMembers(companyA, projectA) as unknown as { userId: string; slot: string }[];
    expect(listed.find((m) => m.userId === bystanderId)!.slot).toBe('main_contractor');
  });

  it('only people holding manage_team on the project can change a designation or invite into it', async () => {
    expect(await projectAuth.hasProjectPermission({ companyId: companyA, id: adminId, companyRole: 'super_admin' }, projectA, 'manage_team')).toBe(true);
    expect(await projectAuth.hasProjectPermission({ companyId: companyA, id: bystanderId, companyRole: 'bim_coordinator' }, projectA, 'manage_team')).toBe(false);
    // an invitee created by the flow above is only a viewer: no manage_team either
    const [viewer] = await sql`SELECT user_id FROM project_members WHERE project_id = ${projectA} AND role = 'viewer' AND user_id <> ${bystanderId} LIMIT 1`;
    expect(await projectAuth.hasProjectPermission({ companyId: companyA, id: viewer.userId, companyRole: 'client_representative' }, projectA, 'manage_team')).toBe(false);
  });

  it('the invitation endpoint cannot be used to mint a more senior account or reach another company\'s project', async () => {
    // tenant isolation: a project of another company is not found, and nothing is created
    const email = `x-${randomUUID().slice(0, 6)}@m4.co`;
    await expect(controller.inviteToProject(adminUser(), projectB, { email, organizationSlot: 'client' } as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(await row(email)).toBeUndefined();
    // an unknown slot is rejected by the API layer before anything is written
    await expect(controller.addOrganizationMember(adminUser(), projectA, 'ceo', { userId: bystanderId } as never)).rejects.toBeInstanceOf(BadRequestException);
    // a non-member cannot be given a slot (it is not a back door onto the project)
    await expect(controller.addOrganizationMember(adminUser(), projectA, 'client', { userId: otherAdminId } as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a non-super-admin cannot change anyone\'s company role (no escalation through the position flow)', async () => {
    await expect(users.update(companyA, bystanderId, 'bim_coordinator', adminId, { companyRole: 'client_representative' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await row(`${adminId}@t.co`)).companyRole).toBe('super_admin');
  });

  it('an invitation cannot be used twice, and an expired one is refused', async () => {
    const email = `reuse-${randomUUID().slice(0, 6)}@m4.co`;
    const res = await controller.inviteToProject(adminUser(), projectA, { email, organizationSlot: 'ldc' } as never) as { data: { invitationToken: string } };
    await accept(res.data.invitationToken);
    await expect(accept(res.data.invitationToken, 'bim_coordinator', 'Mallory')).rejects.toThrow(/already been used/);
    expect((await row(email)).firstName).toBe('Ali');                    // the second attempt changed nothing

    const email2 = `exp-${randomUUID().slice(0, 6)}@m4.co`;
    const res2 = await controller.inviteToProject(adminUser(), projectA, { email: email2 } as never) as { data: { invitationToken: string } };
    await sql`UPDATE users SET invitation_expires_at = now() - interval '1 hour' WHERE email = ${email2}`;
    await expect(accept(res2.data.invitationToken)).rejects.toThrow(/expired/);
  });

  it('designations are tenant-scoped and existing memberships and roles stay intact', async () => {
    // run as the RLS-subject application role (the test connection itself is a superuser, which bypasses RLS)
    const asB = await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_user`;
      await tx`SELECT set_config('app.current_company_id', ${companyB}, true)`;
      return tx`SELECT count(*)::int AS n FROM project_organization_members`;
    });
    expect(asB[0].n).toBe(0);                                             // company B cannot see company A's designations
    const members = await sql`SELECT user_id, role FROM project_members WHERE project_id = ${projectA}`;
    expect(members.find((m) => m.userId === adminId)!.role).toBe('project_lead');
    expect(members.find((m) => m.userId === bystanderId)!.role).toBe('viewer');
    expect((await row(`${adminId}@t.co`)).companyRole).toBe('super_admin');
  });

  it('does not let a person who was deactivated before accepting use their link', async () => {
    const email = 'removed-before-accepting@x.test';
    const invited = await users.invite(companyA, adminId, 'super_admin', { email } as never) as { id: string; invitationToken: string };
    await sql`UPDATE users SET is_active = false WHERE id = ${invited.id}`;
    await expect(accept(invited.invitationToken, 'bim_coordinator')).rejects.toThrow(/invalid/i);
  });

  it('still honours a link sent before digests were stored', async () => {
    const email = 'old-link@x.test';
    const invited = await users.invite(companyA, adminId, 'super_admin', { email } as never) as { id: string };
    await sql`UPDATE users SET invitation_token = 'a-token-stored-as-it-was-sent' WHERE id = ${invited.id}`;
    expect(await auth.getInvitation('a-token-stored-as-it-was-sent')).toEqual({ email, position: null });
  });

});
