import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProjectAccessService } from './project-access.service';
import { WorkspaceController } from '../../modules/workspace/workspace.controller';
import { MessagingController } from '../../modules/messaging/messaging.controller';
import { ActivitiesController } from '../../modules/workforce/activities/activities.controller';
import type { DatabaseService } from '../../database/database.service';
import type { AuthenticatedUser, CompanyRole } from '@engineeringos/types';

const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const user = (role: string): AuthenticatedUser => ({ id: 'u1', companyId: 'c1', companyRole: role as CompanyRole, email: 'u@x', firstName: 'a', lastName: 'b', pendingApproval: false });

// Fake tenant SQL: answers the membership query and the project-exists query.
function service(mode: string, opts: { member?: string[]; exists?: string[] } = {}) {
  const sql = jest.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join('?');
    if (text.includes('FROM projects')) return (opts.exists ?? []).includes(v[0] as string) ? [{ ok: 1 }] : [];
    return [{ isMember: (opts.member ?? []).includes(v[0] as string), hasGrant: false }];
  });
  const db = { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => Promise<unknown>) => fn(sql)) } as unknown as DatabaseService;
  const config = { get: (k: string) => (k === 'app.projectAccessMode' ? mode : '') } as unknown as ConfigService;
  return new ProjectAccessService(db, config);
}

describe('ProjectAccessService.assertProjectAccess (project ids outside /projects routes)', () => {
  it('does nothing when no project id is supplied', async () => {
    await expect(service('enforce').assertProjectAccess(user('civil_engineer'), undefined, 'x')).resolves.toBeUndefined();
    await expect(service('enforce').assertProjectAccess(user('civil_engineer'), null, 'x')).resolves.toBeUndefined();
  });
  it('rejects a malformed id with 400 in every mode, including off', async () => {
    for (const mode of ['off', 'log', 'enforce']) {
      await expect(service(mode).assertProjectAccess(user('civil_engineer'), 'nope', 'x')).rejects.toBeInstanceOf(BadRequestException);
    }
  });
  it('enforce: non-member gets 403, member passes', async () => {
    await expect(service('enforce').assertProjectAccess(user('civil_engineer'), P2, 'x')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service('enforce', { member: [P1] }).assertProjectAccess(user('civil_engineer'), P1, 'x')).resolves.toBeUndefined();
  });
  it('log: non-member is allowed (and logged); off: allowed', async () => {
    await expect(service('log').assertProjectAccess(user('civil_engineer'), P2, 'x')).resolves.toBeUndefined();
    await expect(service('off').assertProjectAccess(user('civil_engineer'), P2, 'x')).resolves.toBeUndefined();
  });
  it('all-projects role: allowed for own-company project, 404 for a project that is not in its company', async () => {
    await expect(service('enforce', { exists: [P1] }).assertProjectAccess(user('company_admin'), P1, 'x')).resolves.toBeUndefined();
    await expect(service('enforce', { exists: [P1] }).assertProjectAccess(user('company_admin'), P2, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });
  it.each(['technical_director', 'project_director', 'bim_manager'])('%s is NOT an all-projects role: needs membership', async (role) => {
    await expect(service('enforce').assertProjectAccess(user(role), P1, 'x')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service('enforce', { member: [P1] }).assertProjectAccess(user(role), P1, 'x')).resolves.toBeUndefined();
  });
});

describe('controllers call the check before any service work', () => {
  const assertSpy = () => ({ assertProjectAccess: jest.fn().mockRejectedValue(new ForbiddenException('denied')) }) as unknown as ProjectAccessService;
  it('/me workspace routes and task writes', async () => {
    const svc = { listTasks: jest.fn(), createTask: jest.fn(), updateTask: jest.fn(), agenda: jest.fn(), priorities: jest.fn(), workspace: jest.fn() };
    const c = new WorkspaceController(svc as never, assertSpy(), {} as never, svc as never, svc as never, svc as never, svc as never);
    const u = user('civil_engineer');
    await expect(c.listTasks(u, undefined, undefined, P2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.agenda(u, '2026-01-01', '2026-01-02', P2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.priorities(u, P2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.workspace(u, P2)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.createTask(u, { title: 't', projectId: P2 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.updateTask(u, P1, { projectId: P2 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });
  it('POST /messages and activity attribution', async () => {
    const msg = { create: jest.fn() };
    await expect(new MessagingController(msg as never, assertSpy()).create(user('civil_engineer'), { projectId: P2 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(msg.create).not.toHaveBeenCalled();
    const act = { attribute: jest.fn() };
    await expect(new ActivitiesController(act as never, assertSpy()).attribute(user('civil_engineer'), P1, { projectId: P2 } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(act.attribute).not.toHaveBeenCalled();
  });
});
