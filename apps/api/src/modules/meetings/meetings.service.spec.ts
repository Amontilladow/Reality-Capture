/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles stand in for the database client and services */
import type { AuthenticatedUser } from '@engineeringos/types';
import { BadRequestException, ForbiddenException, GoneException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { generateToken } from '../qr-links/qr-link-token';
import { formatJoinCode, MeetingsService, normalizeJoinCode } from './meetings.service';
import { LivekitService } from './livekit.service';

const COMPANY = 'c0000000-0000-0000-0000-000000000001';
const PROJECT = 'p0000000-0000-0000-0000-000000000001';
type Actor = Pick<AuthenticatedUser, 'id' | 'companyId' | 'companyRole'>;
const MEMBER: Actor = { id: 'u0000000-0000-0000-0000-000000000001', companyId: COMPANY, companyRole: 'engineer' as Actor['companyRole'] };
const MANAGER: Actor = { id: 'u0000000-0000-0000-0000-000000000002', companyId: COMPANY, companyRole: 'company_admin' as Actor['companyRole'] };

const meeting = (over: Record<string, unknown> = {}) => ({
  id: 'm0000000-0000-0000-0000-000000000001', companyId: COMPANY, projectId: PROJECT, title: 'Weekly coordination', description: null,
  hostId: MEMBER.id, roomName: 'm4os-room', joinCode: 'abcdefghjk', status: 'scheduled', scheduledFor: null, startedAt: null, endedAt: null, createdAt: new Date(), ...over,
});

// Each tagged-template call returns the next queued result, so a test reads like the order of statements it expects.
function make(opts: { rows?: unknown[][]; bypass?: unknown[]; canAccess?: boolean; configured?: boolean } = {}) {
  const queue = [...(opts.rows ?? [])];
  const statements: string[] = [];
  const sql: any = (strings: TemplateStringsArray) => { statements.push(strings.join('?').replace(/\s+/g, ' ').trim()); return Promise.resolve(queue.shift() ?? []); };
  const db: any = {
    withSystemBypass: jest.fn(async () => opts.bypass ?? []),
    withTenant: jest.fn(async (_c: string, fn: (s: unknown) => unknown) => fn(sql)),
  };
  const access: any = { hasAllProjectsAccess: (r: string) => r === 'company_admin', canAccessProject: jest.fn(async () => opts.canAccess ?? true) };
  const livekit: any = {
    isConfigured: opts.configured ?? true, publicUrl: 'wss://rtc.example.com',
    assertConfigured: jest.fn(() => { if (opts.configured === false) throw new ServiceUnavailableException('off'); }),
    createRoomToken: jest.fn(async () => 'jwt-token'), removeParticipant: jest.fn(async () => true), deleteRoom: jest.fn(async () => true),
  };
  const notifications: any = { create: jest.fn(async () => ({})) };
  return { svc: new MeetingsService(db, access, livekit, notifications), db, access, livekit, notifications, statements };
}

describe('MeetingsService project authorization', () => {
  it('refuses to create a meeting in a project the caller cannot open', async () => {
    const { svc, db } = make({ canAccess: false });
    await expect(svc.create(MEMBER, { projectId: PROJECT, title: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('refuses to join, read or end a meeting of a project the caller cannot open', async () => {
    const rows = () => [[meeting()]];
    for (const run of [(s: MeetingsService) => s.join(MEMBER, 'm'), (s: MeetingsService) => s.get(MEMBER, 'm'), (s: MeetingsService) => s.end(MEMBER, 'm')]) {
      const { svc, livekit } = make({ rows: rows(), canAccess: false });
      await expect(run(svc)).rejects.toBeInstanceOf(ForbiddenException);
      expect(livekit.createRoomToken).not.toHaveBeenCalled();
    }
  });

  it('answers 404 for an unknown meeting id', async () => {
    const { svc } = make({ rows: [[]] });
    await expect(svc.join(MEMBER, 'm')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a join code for a project the caller cannot open looks the same as a wrong code', async () => {
    const { svc } = make({ rows: [[meeting()]], canAccess: false });
    await expect(svc.joinByCode(MEMBER, 'abc-defg-hjk')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('MeetingsService joining', () => {
  it('mints a token from server-side values only and records the participant', async () => {
    const { svc, livekit, statements } = make({ rows: [[meeting()], [{ firstName: 'Sara', lastName: 'Khan' }], [], []] });
    const res = await svc.join(MEMBER, 'm');
    expect(livekit.createRoomToken).toHaveBeenCalledWith({ identity: `u_${MEMBER.id}`, name: 'Sara Khan', roomName: 'm4os-room', kind: 'member', isHost: true });
    expect(res).toMatchObject({ serverUrl: 'wss://rtc.example.com', token: 'jwt-token', roomName: 'm4os-room', isHost: true });
    expect(statements.some((s) => s.includes('INSERT INTO meeting_participants'))).toBe(true);
    expect(statements.some((s) => s.includes('INSERT INTO audit_log'))).toBe(true);
  });

  it('a project member who is not the host joins without host rights', async () => {
    const { svc, livekit } = make({ rows: [[meeting({ hostId: MANAGER.id })], [{ firstName: 'A', lastName: 'B' }], [], []] });
    await svc.join(MEMBER, 'm');
    expect(livekit.createRoomToken).toHaveBeenCalledWith(expect.objectContaining({ isHost: false }));
  });

  it('refuses an ended meeting with 410 and a person the host removed with 403', async () => {
    await expect(make({ rows: [[meeting({ status: 'ended' })]] }).svc.join(MEMBER, 'm')).rejects.toBeInstanceOf(GoneException);
    const removed = make({ rows: [[meeting({ hostId: MANAGER.id })], [{ firstName: 'A', lastName: 'B' }], [{ removedAt: new Date() }]] });
    await expect(removed.svc.join(MEMBER, 'm')).rejects.toBeInstanceOf(ForbiddenException);
    expect(removed.livekit.createRoomToken).not.toHaveBeenCalled();
  });

  it('reports "not configured" instead of failing when the video server variables are missing', async () => {
    const { svc } = make({ configured: false });
    await expect(svc.join(MEMBER, 'm')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(svc.status()).toEqual({ configured: false });
  });
});

describe('MeetingsService host-only actions', () => {
  it('only the host or a manager can invite, end or remove', async () => {
    const other = () => [[meeting({ hostId: MANAGER.id })]];
    await expect(make({ rows: other() }).svc.createInvitation(MEMBER, 'm', { expiresInHours: 2 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make({ rows: other() }).svc.end(MEMBER, 'm')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make({ rows: other() }).svc.removeParticipant(MEMBER, 'm', 'p')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make({ rows: other() }).svc.revokeInvitation(MEMBER, 'm', 'i')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a manager who is not the host may act', async () => {
    const { svc } = make({ rows: [[meeting()], [{ id: 'inv' }], []] });
    const inv = await svc.createInvitation(MANAGER, 'm', { expiresInHours: 4, label: 'Client' });
    expect(inv.path).toBe(`/m/${inv.token}`);
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it('ending closes the room, revokes every guest link and cannot remove the host', async () => {
    const e = make({ rows: [[meeting()], [], [], [], []] });
    await e.svc.end(MEMBER, 'm');
    expect(e.livekit.deleteRoom).toHaveBeenCalledWith('m4os-room');
    expect(e.statements.some((s) => s.includes('UPDATE meeting_invitations SET revoked_at'))).toBe(true);
    const r = make({ rows: [[meeting()], [{ id: 'p', identity: 'u_x', isHost: true }]] });
    await expect(r.svc.removeParticipant(MEMBER, 'm', 'p')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removing a participant disconnects them from the room', async () => {
    const r = make({ rows: [[meeting()], [{ id: 'p', identity: 'g_abc', isHost: false, invitationId: 'inv-1' }], [], [], []] });
    await r.svc.removeParticipant(MEMBER, 'm', 'p');
    expect(r.livekit.removeParticipant).toHaveBeenCalledWith('m4os-room', 'g_abc');
    expect(r.statements.some((s) => s.includes('UPDATE meeting_invitations SET revoked_at'))).toBe(true);
  });

  it('refuses to invite to an ended meeting', async () => {
    await expect(make({ rows: [[meeting({ status: 'ended' })]] }).svc.createInvitation(MEMBER, 'm', { expiresInHours: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('MeetingsService guest invitations', () => {
  const inv = (over: Record<string, unknown> = {}) => ({
    id: 'i1', companyId: COMPANY, meetingId: 'm1', expiresAt: new Date(Date.now() + 3_600_000), revokedAt: null, maxUses: null, useCount: 0,
    title: 'Weekly coordination', status: 'live', projectId: PROJECT, roomName: 'm4os-room', scheduledFor: null, ...over,
  });

  it('404s a malformed token without touching the database', async () => {
    const { svc, db } = make();
    await expect(svc.describeInvitation('nope')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.withSystemBypass).not.toHaveBeenCalled();
  });

  it('404 unknown, 410 revoked, 410 expired, 410 ended meeting', async () => {
    const t = generateToken();
    await expect(make({ bypass: [] }).svc.describeInvitation(t)).rejects.toBeInstanceOf(NotFoundException);
    await expect(make({ bypass: [inv({ revokedAt: new Date() })] }).svc.describeInvitation(t)).rejects.toBeInstanceOf(GoneException);
    await expect(make({ bypass: [inv({ expiresAt: new Date(Date.now() - 1000) })] }).svc.describeInvitation(t)).rejects.toBeInstanceOf(GoneException);
    await expect(make({ bypass: [inv({ status: 'ended' })] }).svc.describeInvitation(t)).rejects.toBeInstanceOf(GoneException);
  });

  it('what a guest sees before joining is the meeting title only', async () => {
    const out = await make({ bypass: [inv()] }).svc.describeInvitation(generateToken());
    expect(Object.keys(out).sort()).toEqual(['available', 'expiresAt', 'scheduledFor', 'status', 'title']);
  });

  it('a guest gets a room-scoped token with a server-made identity and never host rights', async () => {
    const { svc, livekit } = make({ bypass: [inv()], rows: [[{ id: 'i1' }], [], []] });
    const res = await svc.guestJoin(generateToken(), '  Ali   <b>Hassan</b> ');
    const arg = livekit.createRoomToken.mock.calls[0][0];
    expect(arg.identity).toMatch(/^g_[0-9a-f]{24}$/);
    expect(arg).toMatchObject({ roomName: 'm4os-room', kind: 'guest', isHost: false });
    expect(arg.name).not.toMatch(/[<>]/);
    expect(res.isHost).toBe(false);
  });

  it('refuses a guest name that is empty, and a link whose last use was just taken', async () => {
    await expect(make({ bypass: [inv()] }).svc.guestJoin(generateToken(), ' < > ')).rejects.toBeInstanceOf(BadRequestException);
    const used = make({ bypass: [inv({ maxUses: 1, useCount: 1 })], rows: [[]] });
    await expect(used.svc.guestJoin(generateToken(), 'Ali Hassan')).rejects.toBeInstanceOf(GoneException);
    expect(used.livekit.createRoomToken).not.toHaveBeenCalled();
  });
});

describe('MeetingsService webhook', () => {
  it('ignores an unknown room', async () => {
    const { svc, db } = make({ bypass: [] });
    await svc.handleWebhook({ event: 'participant_joined', room: { name: 'x' } } as any);
    expect(db.withTenant).not.toHaveBeenCalled();
  });

  it('marks the meeting live on the first join and finished when the room ends', async () => {
    const joined = make({ bypass: [meeting()], rows: [[], []] });
    await joined.svc.handleWebhook({ event: 'participant_joined', room: { name: 'm4os-room' }, participant: { identity: 'u_1' } } as any);
    expect(joined.statements.some((s) => s.includes("SET status = 'live'"))).toBe(true);
    const done = make({ bypass: [meeting({ status: 'live' })], rows: [[], []] });
    await done.svc.handleWebhook({ event: 'room_finished', room: { name: 'm4os-room' } } as any);
    expect(done.statements.some((s) => s.includes("SET status = 'ended'"))).toBe(true);
  });
});

describe('join codes', () => {
  it('formats and normalizes', () => {
    expect(formatJoinCode('abcdefghjk')).toBe('abc-defg-hjk');
    expect(normalizeJoinCode('ABC-defg-HJK')).toBe('abcdefghjk');
  });
});

describe('LivekitService', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('is off without all three variables and on with them', () => {
    delete process.env.LIVEKIT_URL; delete process.env.LIVEKIT_API_KEY; delete process.env.LIVEKIT_API_SECRET;
    expect(new LivekitService().isConfigured).toBe(false);
    process.env.LIVEKIT_URL = 'https://rtc.example.com'; process.env.LIVEKIT_API_KEY = 'k'; process.env.LIVEKIT_API_SECRET = 's'.repeat(40);
    const lk = new LivekitService();
    expect(lk.isConfigured).toBe(true);
    expect(lk.publicUrl).toBe('wss://rtc.example.com');
  });

  it('mints a short-lived JWT limited to one room, with no admin or room-create grant', async () => {
    process.env.LIVEKIT_URL = 'wss://rtc.example.com'; process.env.LIVEKIT_API_KEY = 'devkey'; process.env.LIVEKIT_API_SECRET = 's'.repeat(40);
    const jwt = await new LivekitService().createRoomToken({ identity: 'g_1', name: 'Ali', roomName: 'room-a', kind: 'guest', isHost: false });
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(payload.iss).toBe('devkey');
    expect(payload.sub).toBe('g_1');
    expect(payload.video).toMatchObject({ room: 'room-a', roomJoin: true, canPublish: true, canSubscribe: true });
    expect(payload.video.roomAdmin).toBeUndefined();
    expect(payload.video.roomCreate).toBeUndefined();
    expect(payload.exp - payload.nbf).toBeLessThanOrEqual(LivekitService.TOKEN_TTL_SECONDS + 5);
  });

  it('rejects a webhook with a wrong signature', async () => {
    process.env.LIVEKIT_URL = 'wss://rtc.example.com'; process.env.LIVEKIT_API_KEY = 'devkey'; process.env.LIVEKIT_API_SECRET = 's'.repeat(40);
    await expect(new LivekitService().verifyWebhook('{"event":"room_finished"}', 'not-a-jwt')).rejects.toBeDefined();
  });
});

describe('MeetingsService inviting colleagues', () => {
  const other = '33333333-3333-4333-8333-333333333333';
  const denied = '44444444-4444-4444-8444-444444444444';

  it('notifies only people who can open the project, and reports the rest as skipped', async () => {
    const r = make({ rows: [[meeting()], [{ id: other, companyRole: 'engineer' }, { id: denied, companyRole: 'engineer' }], [{ firstName: 'Sara', lastName: 'Khan' }], []] });
    r.access.canAccessProject.mockImplementation(async (_c: string, uid: string) => uid !== denied);
    const res = await r.svc.inviteMembers(MEMBER, 'm', [other, denied, MEMBER.id]);
    expect(res).toEqual({ invited: 1, skippedUserIds: [denied] });
    expect(r.notifications.create).toHaveBeenCalledTimes(1);
    expect(r.notifications.create.mock.calls[0][1]).toMatchObject({ userId: other, resourceType: 'meeting', resourceId: 'm', type: 'meeting_invited' });
  });

  it('only the host or a manager may invite', async () => {
    const r = make({ rows: [[meeting({ hostId: MANAGER.id })]] });
    await expect(r.svc.inviteMembers(MEMBER, 'm', [other])).rejects.toBeInstanceOf(ForbiddenException);
    expect(r.notifications.create).not.toHaveBeenCalled();
  });
});
