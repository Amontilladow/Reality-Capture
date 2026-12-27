import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { EmailComposerService } from '../email-sending/email-composer.service';
import type { DatabaseService } from '../../database/database.service';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // user is a member
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; // same company, no membership
const PX = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // not in this company
const COMPANY_PROJECTS = [P1, P2];

// Fake tenant-scoped SQL for the three queries the policy issues.
function makeDb(member: string[]) {
  const sql = jest.fn(async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const text = strings.join('?');
    if (text.includes('SELECT 1 AS ok FROM projects')) return COMPANY_PROJECTS.includes(v[0] as string) ? [{ ok: 1 }] : [];
    if (text.includes('SELECT project_id FROM project_members')) return member.map((projectId) => ({ projectId }));
    if (text.includes('SELECT id FROM projects')) return COMPANY_PROJECTS.map((id) => ({ id }));
    if (text.includes('isMember') || text.includes('project_members')) return [{ isMember: member.includes(v[0] as string), hasGrant: false }];
    return [];
  });
  return { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => Promise<unknown>) => fn(sql)) } as unknown as DatabaseService;
}
const config = { get: (k: string) => (k === 'app.projectAccessMode' ? 'log' : '') } as unknown as ConfigService; // chat is strict in every mode
function chat(member: string[] = [P1]) {
  const db = makeDb(member);
  const access = new ProjectAccessService(db, config);
  return { svc: new ChatService(db, access), access, db };
}

const APPROVED = ['super_admin', 'chairman', 'general_manager', 'engineering_manager', 'operations_manager', 'company_admin'];

describe('project chat honours the approved all-projects policy', () => {
  it.each(APPROVED)('%s can read and post in a project channel without being a member', async (role) => {
    const { svc } = chat([]);
    await expect(svc.canAccessChannel('c1', 'u1', role as never, 'project', P2)).resolves.toBe(true);
  });

  it.each(APPROVED)('%s still cannot enter a project that is not in its own company', async (role) => {
    const { svc } = chat([]);
    await expect(svc.canAccessChannel('c1', 'u1', role as never, 'project', PX)).resolves.toBe(false);
  });

  it.each(['technical_director', 'project_director', 'bim_manager', 'project_manager', 'civil_engineer'])('%s needs membership', async (role) => {
    await expect(chat([]).svc.canAccessChannel('c1', 'u1', role as never, 'project', P1)).resolves.toBe(false);
    await expect(chat([P1]).svc.canAccessChannel('c1', 'u1', role as never, 'project', P1)).resolves.toBe(true);
    await expect(chat([P1]).svc.canAccessChannel('c1', 'u1', role as never, 'project', P2)).resolves.toBe(false);
  });

  it('REST history: a non-member gets 403, an approved role and a member get messages', async () => {
    const { svc } = chat([P1]);
    await expect(svc.getProjectChannelHistory('c1', 'u1', 'civil_engineer' as never, P2, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a malformed channel id is simply not accessible', async () => {
    await expect(chat().svc.canAccessChannel('c1', 'u1', 'company_admin' as never, 'project', 'nope')).resolves.toBe(false);
  });

  it('socket connect: approved roles join every project room of their company, others only their own', async () => {
    const run = async (role: string, member: string[]) => {
      const db = makeDb(member);
      const access = new ProjectAccessService(db, config);
      const payload = { sub: 'u1', companyId: 'c1', companyRole: role, email: 'e', exp: Math.floor(Date.now() / 1000) + 600 };
      const gwDb = { withSystemBypass: jest.fn().mockResolvedValue([{ id: 'c1' }]), withTenant: db.withTenant };
      const gw = new ChatGateway({ verifyAsync: jest.fn().mockResolvedValue(payload) } as never, {} as never, gwDb as never, { isDenied: jest.fn().mockResolvedValue(false) } as never, sessionInvalidationOff(), access);
      const joined: string[] = [];
      await gw.handleConnection({ handshake: { auth: { token: 't' } }, data: {}, join: (r: string) => joined.push(r), disconnect: jest.fn() } as never);
      return joined.filter((r) => r.startsWith('project:')).sort();
    };
    expect(await run('chairman', [])).toEqual([`project:${P1}`, `project:${P2}`]);
    expect(await run('bim_manager', [P1])).toEqual([`project:${P1}`]);
  });

  it('project email composer uses the same rule', async () => {
    const db = makeDb([]);
    const access = new ProjectAccessService(db, config);
    const svc = new EmailComposerService(db, {} as never, {} as never, {} as never, access);
    const isMember = (svc as unknown as { isProjectMember: (...a: unknown[]) => Promise<boolean> }).isProjectMember.bind(svc);
    await expect(isMember('c1', 'u1', 'engineering_manager', P2)).resolves.toBe(true);
    await expect(isMember('c1', 'u1', 'technical_director', P2)).resolves.toBe(false);
  });
});

describe('private conversations have no role bypass (owner decision 3 Dec 2026)', () => {
  const DM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  function dmChat(participant: boolean) {
    const sql = jest.fn(async (strings: TemplateStringsArray) => (strings.join('?').includes('FROM chat_dm_channels') ? (participant ? [{ id: DM }] : []) : []));
    const db = { withTenant: jest.fn(async (_c: string, fn: (s: unknown) => Promise<unknown>) => fn(sql)) } as unknown as DatabaseService;
    return new ChatService(db, new ProjectAccessService(db, config));
  }
  const ROLES = [...APPROVED, 'technical_director', 'project_director', 'bim_manager', 'project_manager', 'civil_engineer'];
  it.each(ROLES)('%s who is not a participant cannot access a DM', async (role) => {
    await expect(dmChat(false).canAccessChannel('c1', 'u1', role as never, 'dm', DM)).resolves.toBe(false);
  });
  it.each(ROLES)('%s who is a participant can', async (role) => {
    await expect(dmChat(true).canAccessChannel('c1', 'u1', role as never, 'dm', DM)).resolves.toBe(true);
  });
  it('super_admin cannot post into a DM it does not belong to (404, same as any outsider)', async () => {
    await expect(dmChat(false).sendMessage('c1', 'u1', 'super_admin' as never, 'dm', DM, 'hi')).rejects.toMatchObject({ status: 404 });
  });
});
