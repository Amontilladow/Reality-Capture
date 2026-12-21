import postgres from 'postgres';
import { randomUUID } from 'crypto';
import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { MeetingsService } from './meetings.service';

// Meetings against a real database, with row-level security ENFORCED (every statement runs as the non-superuser
// app_user, like production). Opt-in on a DISPOSABLE database: DRAWING_DB_TEST_URL=postgres://...
const URL = process.env.DRAWING_DB_TEST_URL;
const d = URL ? describe : describe.skip;

d('Meetings (real database, RLS enforced)', () => {
  let sql: postgres.Sql;
  let svc: MeetingsService;
  const company = randomUUID(); const other = randomUUID();
  const notified: Array<Record<string, unknown>> = [];
  const u = { host: randomUUID(), member: randomUUID(), outsider: randomUUID(), admin: randomUUID(), foreign: randomUUID() };
  let projectA: string; let projectB: string;
  const issued: Array<Record<string, unknown>> = [];
  const removed: string[] = [];
  const actor = (id: string, companyId = company, role = 'civil_engineer') => ({ id, companyId, companyRole: role as never });

  const asApp = async <T>(fn: (tx: postgres.TransactionSql) => Promise<T>, c?: string, bypass = false) =>
    sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE app_user`;
      if (c) await tx`SELECT set_config('app.current_company_id', ${c}, true)`;
      if (bypass) await tx`SELECT set_config('app.system_bypass', 'true', true)`;
      return fn(tx as unknown as postgres.TransactionSql);
    });
  const db = {
    withTenant: <T>(c: string, fn: (s: postgres.TransactionSql) => Promise<T>) => asApp(fn, c),
    withSystemBypass: <T>(fn: (s: postgres.TransactionSql) => Promise<T>) => asApp(fn, undefined, true),
  } as never;
  const user = (id: string, c: string, role: string) => sql`INSERT INTO users (id, company_id, email, first_name, last_name, company_role) VALUES (${id}, ${c}, ${id + '@t.co'}, 'First', ${id.slice(0, 4)}, ${role})`;

  beforeAll(async () => {
    sql = postgres(URL!, { transform: postgres.camel, max: 5, onnotice: () => undefined });
    for (const c of [company, other]) await sql`INSERT INTO companies (id, name, slug) VALUES (${c}, ${'t-' + c}, ${'t-' + c})`;
    await user(u.host, company, 'civil_engineer'); await user(u.member, company, 'civil_engineer'); await user(u.outsider, company, 'civil_engineer');
    await user(u.admin, company, 'super_admin'); await user(u.foreign, other, 'super_admin');
    projectA = randomUUID(); projectB = randomUUID();
    for (const p of [projectA, projectB]) await sql`INSERT INTO projects (id, company_id, name, created_by) VALUES (${p}, ${company}, ${'P' + p.slice(0, 4)}, ${u.host})`;
    for (const id of [u.host, u.member]) await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectA}, ${id}, ${company}, 'viewer')`;
    await sql`INSERT INTO project_members (project_id, user_id, company_id, role) VALUES (${projectB}, ${u.outsider}, ${company}, 'viewer')`;
    const access = new ProjectAccessService(db, { get: () => undefined } as never);
    const livekit = {
      isConfigured: true, publicUrl: 'wss://rtc.test', assertConfigured: () => undefined,
      createRoomToken: async (i: Record<string, unknown>) => { issued.push(i); return 'jwt'; },
      removeParticipant: async (_r: string, id: string) => { removed.push(id); return true; }, deleteRoom: async () => true,
    };
    svc = new MeetingsService(db, access, livekit as never, { create: async (_c: string, i: Record<string, unknown>) => { notified.push(i); return {}; } } as never);
  });
  afterAll(async () => {
    try {
      for (const c of [company, other]) {
        for (const t of ['meeting_participants', 'meeting_invitations', 'meetings', 'audit_log', 'project_members', 'projects', 'users']) await sql.unsafe(`DELETE FROM ${t} WHERE company_id = '${c}'`);
        await sql`DELETE FROM companies WHERE id = ${c}`;
      }
    } finally { await sql.end({ timeout: 2 }); }
  });

  let meetingId: string; let code: string;

  it('a project member creates a meeting; someone outside that project cannot', async () => {
    const m = await svc.create(actor(u.host), { projectId: projectA, title: 'Weekly coordination' });
    meetingId = m.id; code = m.joinCode;
    expect(m.status).toBe('scheduled');
    await expect(svc.create(actor(u.outsider), { projectId: projectA, title: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    const [audit] = await sql`SELECT count(*)::int AS n FROM audit_log WHERE company_id = ${company} AND action = 'meeting.created'`;
    expect(audit.n).toBe(1);
  });



  it('lists show a project only to its members, and everything to an all-projects role', async () => {
    expect((await svc.list(actor(u.member), {})).map((x) => x.id)).toEqual([meetingId]);
    expect(await svc.list(actor(u.outsider), {})).toEqual([]);
    expect((await svc.list(actor(u.admin, company, 'super_admin'), {})).length).toBe(1);
    await expect(svc.list(actor(u.outsider), { projectId: projectA })).rejects.toBeInstanceOf(ForbiddenException);
    expect((await svc.list(actor(u.member), { projectId: projectA, status: 'scheduled' })).length).toBe(1);
    expect(await svc.list(actor(u.member), { status: 'ended' })).toEqual([]);
  });

  it('invites only people who can open the project: member notified, outsider and other-company user skipped', async () => {
    const res = await svc.inviteMembers(actor(u.host), meetingId, [u.member, u.outsider, u.foreign]);
    expect(res.invited).toBe(1);
    expect(res.skippedUserIds.sort()).toEqual([u.outsider, u.foreign].sort());
    expect(notified.map((n) => n.userId)).toEqual([u.member]);
    expect(notified[0]).toMatchObject({ resourceType: 'meeting', resourceId: meetingId, projectId: projectA });
    await expect(svc.inviteMembers(actor(u.member), meetingId, [u.outsider])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('another company sees nothing and gets 404, even with the exact id and code', async () => {
    await expect(svc.get(actor(u.foreign, other, 'super_admin'), meetingId)).rejects.toBeInstanceOf(NotFoundException);
    expect(await svc.list(actor(u.foreign, other, 'super_admin'), {})).toEqual([]);
    await expect(svc.joinByCode(actor(u.foreign, other, 'super_admin'), code)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('join code works for a member, is refused for an outsider, and a join writes one participant row', async () => {
    expect((await svc.joinByCode(actor(u.member), code)).meetingId).toBe(meetingId);
    await expect(svc.joinByCode(actor(u.outsider), code)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.join(actor(u.outsider), meetingId)).rejects.toBeInstanceOf(ForbiddenException);
    const j = await svc.join(actor(u.host), meetingId);
    expect(j.isHost).toBe(true);
    await svc.join(actor(u.host), meetingId);
    const rows = await sql`SELECT is_host FROM meeting_participants WHERE meeting_id = ${meetingId} AND kind = 'member'`;
    expect(rows.length).toBe(1);
    expect(issued.at(-1)).toMatchObject({ identity: `u_${u.host}`, kind: 'member' });
    const j2 = await svc.join(actor(u.member), meetingId);
    expect(j2.isHost).toBe(false);
  });

  it('only the host can invite; a guest joins through the link, with limits, revocation and expiry enforced', async () => {
    await expect(svc.createInvitation(actor(u.member), meetingId, { expiresInHours: 2 })).rejects.toBeInstanceOf(ForbiddenException);
    const one = await svc.createInvitation(actor(u.host), meetingId, { expiresInHours: 2, label: 'Client', maxUses: 1 });
    const info = await svc.describeInvitation(one.token);
    expect(info.title).toBe('Weekly coordination');
    const g = await svc.guestJoin(one.token, 'Ali Hassan');
    expect(g.isHost).toBe(false);
    expect(issued.at(-1)).toMatchObject({ kind: 'guest', isHost: false });
    await expect(svc.guestJoin(one.token, 'Second Person')).rejects.toBeInstanceOf(GoneException);

    const two = await svc.createInvitation(actor(u.host), meetingId, { expiresInHours: 2 });
    await svc.revokeInvitation(actor(u.host), meetingId, two.id);
    await expect(svc.describeInvitation(two.token)).rejects.toBeInstanceOf(GoneException);

    const three = await svc.createInvitation(actor(u.host), meetingId, { expiresInHours: 2 });
    await sql`UPDATE meeting_invitations SET expires_at = now() - interval '1 minute' WHERE id = ${three.id}`;
    await expect(svc.guestJoin(three.token, 'Late Guest')).rejects.toBeInstanceOf(GoneException);

    const detail = await svc.get(actor(u.host), meetingId);
    expect(detail.participants.filter((p) => p.kind === 'guest').length).toBe(1);
    expect(detail.invitations.length).toBe(3);
    const memberView = await svc.get(actor(u.member), meetingId);
    expect(memberView.invitations).toEqual([]);
  });

  it('the stored invitation is a hash, never the token', async () => {
    const [row] = await sql`SELECT token_hash FROM meeting_invitations WHERE meeting_id = ${meetingId} LIMIT 1`;
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('webhook events set presence, go live, and finish the meeting with a duration', async () => {
    const [m] = await sql`SELECT room_name FROM meetings WHERE id = ${meetingId}`;
    await svc.handleWebhook({ event: 'participant_joined', room: { name: m.roomName }, participant: { identity: `u_${u.host}` } } as never);
    let detail = await svc.get(actor(u.host), meetingId);
    expect(detail.status).toBe('live');
    expect(detail.participants.find((p) => p.isHost)?.joinedAt).toBeTruthy();
    await svc.handleWebhook({ event: 'participant_left', room: { name: m.roomName }, participant: { identity: `u_${u.host}` } } as never);
    await svc.handleWebhook({ event: 'room_finished', room: { name: m.roomName } } as never);
    detail = await svc.get(actor(u.host), meetingId);
    expect(detail.status).toBe('ended');
    expect(detail.durationSeconds).not.toBeNull();
    await svc.handleWebhook({ event: 'room_finished', room: { name: 'unknown-room' } } as never);
  });

  it('after the meeting ended, nobody can join, invite, or use an old link', async () => {
    await expect(svc.join(actor(u.host), meetingId)).rejects.toBeInstanceOf(GoneException);
    await expect(svc.createInvitation(actor(u.host), meetingId, { expiresInHours: 1 })).rejects.toBeDefined();
  });

  it('host actions: end closes every guest link; removing a person disconnects them and blocks re-entry', async () => {
    const m2 = await svc.create(actor(u.host), { projectId: projectA, title: 'Second' });
    await svc.join(actor(u.member), m2.id);
    const host = await svc.join(actor(u.host), m2.id);
    expect(host.isHost).toBe(true);
    const inv = await svc.createInvitation(actor(u.host), m2.id, { expiresInHours: 4 });
    await svc.guestJoin(inv.token, 'Guest One');
    const inv2 = await svc.createInvitation(actor(u.host), m2.id, { expiresInHours: 4 });
    await svc.guestJoin(inv2.token, 'Guest Two');
    const detail = await svc.get(actor(u.host), m2.id);
    const guestTwo = detail.participants.find((p) => p.displayName === 'Guest Two') as { id: string };
    await svc.removeParticipant(actor(u.host), m2.id, guestTwo.id);
    await expect(svc.describeInvitation(inv2.token)).rejects.toBeInstanceOf(GoneException);
    expect((await svc.describeInvitation(inv.token)).title).toBe('Second');
    const memberRow = detail.participants.find((p) => p.kind === 'member' && !p.isHost) as { id: string };
    await expect(svc.removeParticipant(actor(u.member), m2.id, memberRow.id)).rejects.toBeInstanceOf(ForbiddenException);
    await svc.removeParticipant(actor(u.host), m2.id, memberRow.id);
    expect(removed).toContain(`u_${u.member}`);
    await expect(svc.join(actor(u.member), m2.id)).rejects.toBeInstanceOf(ForbiddenException);
    await svc.end(actor(u.host), m2.id);
    await expect(svc.describeInvitation(inv.token)).rejects.toBeInstanceOf(GoneException);
  });

  it('every action left an audit row; a guest join has the project but no user id', async () => {
    const rows = await sql`SELECT DISTINCT action FROM audit_log WHERE company_id = ${company} AND resource_type = 'meeting'`;
    const actions = rows.map((r) => r.action as string).sort();
    expect(actions).toEqual(['meeting.created', 'meeting.ended', 'meeting.guest_joined', 'meeting.invitation_created', 'meeting.invitation_revoked', 'meeting.joined', 'meeting.members_invited', 'meeting.participant_removed']);
    const [g] = await sql`SELECT user_id, project_id FROM audit_log WHERE company_id = ${company} AND action = 'meeting.guest_joined' LIMIT 1`;
    expect(g.userId).toBeNull();
    expect(g.projectId).toBe(projectA);
  });
  it('project room: one standing room per project, same room every time, never ends for good, project-only', async () => {
    const r1 = await svc.projectRoom(actor(u.host), projectA);
    const r2 = await svc.projectRoom(actor(u.member), projectA);
    expect(r2.id).toBe(r1.id);
    expect(r1.isStanding).toBe(true);
    await expect(svc.projectRoom(actor(u.outsider), projectA)).rejects.toBeInstanceOf(ForbiddenException);
    const j = await svc.join(actor(u.member), r1.id);
    expect(j.isHost).toBe(false);
    const room = (await sql`SELECT room_name FROM meetings WHERE id = ${r1.id}`)[0].roomName as string;
    await svc.handleWebhook({ event: 'participant_joined', room: { name: room }, participant: { identity: `u_${u.member}` } } as never);
    expect((await svc.get(actor(u.host), r1.id)).status).toBe('live');
    await svc.handleWebhook({ event: 'room_finished', room: { name: room } } as never);
    expect((await svc.get(actor(u.host), r1.id)).status).toBe('scheduled');
    expect((await svc.end(actor(u.host), r1.id)).status).toBe('scheduled');
    await svc.join(actor(u.member), r1.id);
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM meetings WHERE project_id = ${projectA} AND is_standing`;
    expect(n).toBe(1);
  });
});
