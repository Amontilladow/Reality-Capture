import { BadRequestException, ForbiddenException, GoneException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import type { AuthenticatedUser } from '@engineeringos/types';
import type { WebhookEvent } from 'livekit-server-sdk';
import { DatabaseService } from '../../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { generateToken, hashToken, isTokenShape } from '../qr-links/qr-link-token';
import { LivekitService } from './livekit.service';
import type { CreateInvitationDto, CreateMeetingDto } from './dto/meetings.dto';

type Actor = Pick<AuthenticatedUser, 'id' | 'companyId' | 'companyRole'>;

interface MeetingRow {
  id: string; companyId: string; projectId: string; title: string; description: string | null; hostId: string | null;
  roomName: string; joinCode: string; status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  isStanding: boolean; scheduledFor: Date | null; startedAt: Date | null; endedAt: Date | null; createdAt: Date;
}

export interface JoinResult { serverUrl: string; token: string; roomName: string; meetingId: string; title: string; displayName: string; isHost: boolean }

// Letters and digits that cannot be misread when someone reads a code out loud.
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function makeJoinCode(): string {
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}
export function formatJoinCode(code: string): string { return `${code.slice(0, 3)}-${code.slice(3, 7)}-${code.slice(7)}`; }
export function normalizeJoinCode(input: string): string { return input.toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Communication and Meetings. The server decides everything that matters: which project a meeting belongs to,
// who may join, the room name, the identity inside the room and what a token allows. Nothing the browser sends
// (project id, room name, identity) is trusted without being checked here against the database.
@Injectable()
export class MeetingsService {
  private readonly logger = new Logger(MeetingsService.name);
  constructor(
    private readonly db: DatabaseService,
    private readonly access: ProjectAccessService,
    private readonly livekit: LivekitService,
    private readonly notifications: NotificationsService,
  ) {}

  status() { return { configured: this.livekit.isConfigured }; }

  // ── Helpers ────────────────────────────────────────────────────────────────
  private async audit(companyId: string, projectId: string | null, userId: string | null, action: string, resourceId: string, metadata: Record<string, unknown>) {
    try {
      await this.db.withTenant(companyId, (sql) => sql`
        INSERT INTO audit_log (company_id, project_id, user_id, action, resource_type, resource_id, metadata, source)
        VALUES (${companyId}, ${projectId}, ${userId}, ${action}, 'meeting', ${resourceId}, ${JSON.stringify(metadata)}::jsonb, 'api')`);
    } catch (e) { this.logger.warn(`audit write failed (${action}): ${(e as Error).message}`); }
  }

  private async requireProject(u: Actor, projectId: string): Promise<void> {
    if (!(await this.access.canAccessProject(u.companyId, u.id, u.companyRole, projectId))) throw new ForbiddenException('You do not have access to this project.');
  }

  private async loadMeeting(u: Actor, id: string): Promise<MeetingRow> {
    const [m] = await this.db.withTenant(u.companyId, (sql) => sql<MeetingRow[]>`SELECT * FROM meetings WHERE id = ${id} AND company_id = ${u.companyId}`);
    if (!m) throw new NotFoundException('Meeting not found.');
    await this.requireProject(u, m.projectId);
    return m;
  }

  private isHost(u: Actor, m: MeetingRow): boolean {
    return m.hostId === u.id || this.access.hasAllProjectsAccess(u.companyRole);
  }

  private view(m: MeetingRow & { hostName?: string | null; projectName?: string | null; participantCount?: number; liveCount?: number }) {
    return {
      id: m.id, projectId: m.projectId, projectName: m.projectName ?? null, title: m.title, description: m.description,
      hostId: m.hostId, hostName: m.hostName ?? null, status: m.status, joinCode: formatJoinCode(m.joinCode),
      isStanding: Boolean(m.isStanding), scheduledFor: m.scheduledFor, startedAt: m.startedAt, endedAt: m.endedAt, createdAt: m.createdAt,
      durationSeconds: m.isStanding ? null : m.startedAt ? Math.max(0, Math.round(((m.endedAt ? new Date(m.endedAt).getTime() : Date.now()) - new Date(m.startedAt).getTime()) / 1000)) : null,
      participantCount: Number(m.participantCount ?? 0), liveCount: Number(m.liveCount ?? 0),
    };
  }

  // ── Meetings (signed-in) ───────────────────────────────────────────────────
  async create(u: Actor, dto: CreateMeetingDto) {
    await this.requireProject(u, dto.projectId);
    const [project] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT id FROM projects WHERE id = ${dto.projectId} AND company_id = ${u.companyId}`);
    if (!project) throw new NotFoundException('Project not found.');
    const scheduledFor = dto.scheduledFor ? new Date(dto.scheduledFor) : null;
    if (scheduledFor && Number.isNaN(scheduledFor.getTime())) throw new BadRequestException('The scheduled time is not valid.');
    const roomName = `m4os-${randomBytes(16).toString('hex')}`;
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql<MeetingRow[]>`
      INSERT INTO meetings (company_id, project_id, title, description, host_id, room_name, join_code, scheduled_for)
      VALUES (${u.companyId}, ${dto.projectId}, ${dto.title.trim()}, ${dto.description?.trim() || null}, ${u.id}, ${roomName}, ${makeJoinCode()}, ${scheduledFor})
      RETURNING *`);
    await this.audit(u.companyId, dto.projectId, u.id, 'meeting.created', row.id, { title: row.title, scheduledFor });
    return this.view(row);
  }

  // The project's standing room: created on first use, then the same room every time. Anyone who can open the
  // project can join; the creator and the all-projects roles run it. It never ends for good: ending it clears the room
  // and closes its guest links, and it is ready again at once.
  async projectRoom(u: Actor, projectId: string) {
    await this.requireProject(u, projectId);
    const [project] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT id, name FROM projects WHERE id = ${projectId} AND company_id = ${u.companyId}`);
    if (!project) throw new NotFoundException('Project not found.');
    const find = () => this.db.withTenant(u.companyId, (sql) => sql<MeetingRow[]>`SELECT * FROM meetings WHERE project_id = ${projectId} AND company_id = ${u.companyId} AND is_standing`);
    let [row] = await find();
    if (!row) {
      await this.db.withTenant(u.companyId, (sql) => sql`
        INSERT INTO meetings (company_id, project_id, title, host_id, room_name, join_code, is_standing)
        VALUES (${u.companyId}, ${projectId}, ${`${project.name as string} project room`.slice(0, 200)}, ${u.id}, ${`m4os-${randomBytes(16).toString('hex')}`}, ${makeJoinCode()}, true)
        ON CONFLICT (project_id) WHERE is_standing DO NOTHING`);
      [row] = await find();
      await this.audit(u.companyId, projectId, u.id, 'meeting.project_room_created', row.id, {});
    }
    return this.view(row);
  }

  // Only meetings of projects the caller can open. The project list is computed here (not through the
  // log/enforce switch of the older modules) because meetings are new and are always enforced.
  async list(u: Actor, opts: { projectId?: string; status?: string; limit?: number }) {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    if (opts.projectId) await this.requireProject(u, opts.projectId);
    const all = this.access.hasAllProjectsAccess(u.companyRole);
    const rows = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT m.*, (h.first_name || ' ' || h.last_name) AS host_name, p.name AS project_name,
             (SELECT count(*) FROM meeting_participants x WHERE x.meeting_id = m.id) AS participant_count,
             (SELECT count(*) FROM meeting_participants x WHERE x.meeting_id = m.id AND x.joined_at IS NOT NULL AND x.left_at IS NULL AND x.removed_at IS NULL) AS live_count
      FROM meetings m
      JOIN projects p ON p.id = m.project_id
      LEFT JOIN users h ON h.id = m.host_id
      WHERE m.company_id = ${u.companyId}
        ${opts.projectId ? sql`AND m.project_id = ${opts.projectId}` : sql``}
        ${opts.status ? sql`AND m.status = ${opts.status}` : sql``}
        ${all ? sql`` : sql`AND (EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = m.project_id AND pm.user_id = ${u.id})
                              OR EXISTS (SELECT 1 FROM project_permission_grants g WHERE g.project_id = m.project_id AND g.user_id = ${u.id}))`}
      ORDER BY COALESCE(m.scheduled_for, m.created_at) DESC
      LIMIT ${limit}`);
    return rows.map((r) => this.view(r as unknown as MeetingRow));
  }

  async get(u: Actor, id: string) {
    const m = await this.loadMeeting(u, id);
    const participants = await this.db.withTenant(u.companyId, (sql) => sql`
      SELECT id, kind, display_name, is_host, joined_at, left_at, removed_at, token_issued_at
      FROM meeting_participants WHERE meeting_id = ${id} AND company_id = ${u.companyId} ORDER BY token_issued_at`);
    const host = this.isHost(u, m);
    const invitations = host ? await this.listInvitations(u, id) : [];
    return { ...this.view(m), isHost: host, participants, invitations };
  }

  async joinByCode(u: Actor, code: string): Promise<{ meetingId: string }> {
    const [m] = await this.db.withTenant(u.companyId, (sql) => sql<MeetingRow[]>`
      SELECT * FROM meetings WHERE join_code = ${normalizeJoinCode(code)} AND company_id = ${u.companyId}`);
    // Same answer for "no such code" and "a project you cannot open": a code never reveals which projects exist.
    if (!m || !(await this.access.canAccessProject(u.companyId, u.id, u.companyRole, m.projectId))) throw new NotFoundException('No meeting matches that code.');
    return { meetingId: m.id };
  }

  async join(u: Actor, id: string): Promise<JoinResult> {
    this.livekit.assertConfigured();
    const m = await this.loadMeeting(u, id);
    if (m.status === 'ended' || m.status === 'cancelled') throw new GoneException('This meeting has ended.');
    const [user] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT first_name, last_name FROM users WHERE id = ${u.id} AND company_id = ${u.companyId}`);
    const displayName = user ? `${user.firstName} ${user.lastName}`.trim() : 'M4OS user';
    const isHost = this.isHost(u, m);
    const identity = `u_${u.id}`;
    const [existing] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT removed_at FROM meeting_participants WHERE meeting_id = ${m.id} AND identity = ${identity}`);
    if (existing?.removedAt && !isHost) throw new ForbiddenException('The host has removed you from this meeting.');
    await this.db.withTenant(u.companyId, (sql) => sql`
      INSERT INTO meeting_participants (company_id, meeting_id, user_id, kind, display_name, identity, is_host)
      VALUES (${u.companyId}, ${m.id}, ${u.id}, 'member', ${displayName}, ${identity}, ${isHost})
      ON CONFLICT (meeting_id, identity) DO UPDATE SET display_name = EXCLUDED.display_name, is_host = EXCLUDED.is_host, token_issued_at = now()`);
    const token = await this.livekit.createRoomToken({ identity, name: displayName, roomName: m.roomName, kind: 'member', isHost });
    await this.audit(u.companyId, m.projectId, u.id, 'meeting.joined', m.id, { kind: 'member' });
    return { serverUrl: this.livekit.publicUrl, token, roomName: m.roomName, meetingId: m.id, title: m.title, displayName, isHost };
  }

  async end(u: Actor, id: string) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can end this meeting.');
    if (m.status === 'ended') return { id, status: 'ended' };
    const standing = Boolean(m.isStanding);
    await this.db.withTenant(u.companyId, async (sql) => {
      if (standing) await sql`UPDATE meetings SET status = 'scheduled', started_at = NULL, ended_at = NULL WHERE id = ${id} AND company_id = ${u.companyId}`;
      else await sql`UPDATE meetings SET status = 'ended', ended_at = now(), started_at = COALESCE(started_at, now()) WHERE id = ${id} AND company_id = ${u.companyId}`;
      await sql`UPDATE meeting_participants SET left_at = COALESCE(left_at, now()) WHERE meeting_id = ${id} AND company_id = ${u.companyId} AND joined_at IS NOT NULL`;
      // Every guest link of an ended meeting is closed at the same moment.
      await sql`UPDATE meeting_invitations SET revoked_at = COALESCE(revoked_at, now()), revoked_by = ${u.id} WHERE meeting_id = ${id} AND company_id = ${u.companyId}`;
    });
    await this.livekit.deleteRoom(m.roomName);
    await this.audit(u.companyId, m.projectId, u.id, 'meeting.ended', id, {});
    return { id, status: standing ? 'scheduled' : 'ended' };
  }

  async removeParticipant(u: Actor, id: string, participantId: string) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can remove people.');
    const [p] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT id, identity, is_host, invitation_id FROM meeting_participants WHERE id = ${participantId} AND meeting_id = ${id} AND company_id = ${u.companyId}`);
    if (!p) throw new NotFoundException('Participant not found.');
    if (p.isHost) throw new BadRequestException('The host cannot be removed.');
    await this.db.withTenant(u.companyId, async (sql) => {
      await sql`UPDATE meeting_participants SET removed_at = now() WHERE id = ${participantId} AND company_id = ${u.companyId}`;
      // A removed guest could simply open the same link again, so the link they used is turned off with them.
      if (p.invitationId) await sql`UPDATE meeting_invitations SET revoked_at = COALESCE(revoked_at, now()), revoked_by = ${u.id} WHERE id = ${p.invitationId} AND company_id = ${u.companyId}`;
    });
    await this.livekit.removeParticipant(m.roomName, p.identity as string);
    await this.audit(u.companyId, m.projectId, u.id, 'meeting.participant_removed', id, { participantId });
    return { id: participantId, removed: true };
  }

  // ── Guest invitations ──────────────────────────────────────────────────────
  async createInvitation(u: Actor, id: string, dto: CreateInvitationDto) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can invite guests.');
    if (m.status === 'ended' || m.status === 'cancelled') throw new BadRequestException('This meeting has ended.');
    const token = generateToken();
    const expiresAt = new Date(Date.now() + dto.expiresInHours * 3_600_000);
    const [row] = await this.db.withTenant(u.companyId, (sql) => sql`
      INSERT INTO meeting_invitations (company_id, meeting_id, token_hash, label, expires_at, max_uses, created_by)
      VALUES (${u.companyId}, ${id}, ${hashToken(token)}, ${dto.label?.trim() || null}, ${expiresAt}, ${dto.maxUses ?? null}, ${u.id})
      RETURNING id`);
    await this.audit(u.companyId, m.projectId, u.id, 'meeting.invitation_created', id, { invitationId: row.id, expiresAt, maxUses: dto.maxUses ?? null });
    // The raw token is returned exactly once; only its hash is stored.
    return { id: row.id as string, token, path: `/m/${token}`, expiresAt: expiresAt.toISOString(), label: dto.label?.trim() || null };
  }

  // Notify chosen colleagues. Only people who already have access to the meeting's project are
  // notified, so this can never widen access; everyone else is reported back as skipped.
  async inviteMembers(u: Actor, id: string, userIds: string[]) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can invite colleagues.');
    if (m.status === 'ended' || m.status === 'cancelled') throw new BadRequestException('This meeting has ended.');
    const wanted = [...new Set(userIds)].filter((x) => x !== u.id);
    const people = wanted.length
      ? await this.db.withTenant(u.companyId, (sql) => sql`SELECT id, company_role FROM users WHERE id = ANY(${wanted}::uuid[]) AND company_id = ${u.companyId} AND is_active = true`)
      : [];
    const [host] = await this.db.withTenant(u.companyId, (sql) => sql`SELECT first_name, last_name FROM users WHERE id = ${u.id} AND company_id = ${u.companyId}`);
    const hostName = host ? `${host.firstName} ${host.lastName}`.trim() : 'A colleague';
    const when = m.scheduledFor ? ` Scheduled for ${new Date(m.scheduledFor as Date).toUTCString()}.` : '';
    const invited: string[] = [];
    for (const p of people as Array<{ id: string; companyRole: string }>) {
      if (!(await this.access.canAccessProject(u.companyId, p.id, p.companyRole, m.projectId as string))) continue;
      try {
        await this.notifications.create(u.companyId, {
          userId: p.id, type: 'meeting_invited', title: `${hostName} invited you to a meeting`,
          body: `${m.title}.${when} Open it from Communication & Meetings.`,
          resourceType: 'meeting', resourceId: id, projectId: m.projectId as string, createdBy: u.id,
          category: 'announcement', priority: 'normal',
        });
        invited.push(p.id);
      } catch { /* one failed notification must not stop the others */ }
    }
    const skipped = wanted.filter((x) => !invited.includes(x));
    await this.audit(u.companyId, m.projectId as string, u.id, 'meeting.members_invited', id, { invited: invited.length, skipped: skipped.length });
    return { invited: invited.length, skippedUserIds: skipped };
  }

  async listInvitations(u: Actor, id: string) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can see guest links.');
    return this.db.withTenant(u.companyId, (sql) => sql`
      SELECT id, label, expires_at, revoked_at, max_uses, use_count, created_at
      FROM meeting_invitations WHERE meeting_id = ${id} AND company_id = ${u.companyId} ORDER BY created_at DESC LIMIT 50`);
  }

  async revokeInvitation(u: Actor, id: string, invitationId: string) {
    const m = await this.loadMeeting(u, id);
    if (!this.isHost(u, m)) throw new ForbiddenException('Only the host, or a manager, can turn off a guest link.');
    const res = await this.db.withTenant(u.companyId, (sql) => sql`
      UPDATE meeting_invitations SET revoked_at = COALESCE(revoked_at, now()), revoked_by = ${u.id}
      WHERE id = ${invitationId} AND meeting_id = ${id} AND company_id = ${u.companyId} RETURNING id`);
    if (!res.length) throw new NotFoundException('Invitation not found.');
    await this.audit(u.companyId, m.projectId, u.id, 'meeting.invitation_revoked', id, { invitationId });
    return { id: invitationId, revoked: true };
  }

  // ── Guests (no M4OS account; the link is the credential) ──────────────────
  private async loadInvitation(token: string) {
    if (!isTokenShape(token)) throw new NotFoundException('This invitation does not exist.');
    const [inv] = await this.db.withSystemBypass((sql) => sql`
      SELECT i.id, i.company_id, i.meeting_id, i.expires_at, i.revoked_at, i.max_uses, i.use_count,
             m.title, m.status, m.project_id, m.room_name, m.scheduled_for
      FROM meeting_invitations i JOIN meetings m ON m.id = i.meeting_id
      WHERE i.token_hash = ${hashToken(token)}`);
    if (!inv) throw new NotFoundException('This invitation does not exist.');
    if (inv.revokedAt) throw new GoneException('This invitation has been turned off by the host.');
    if (new Date(inv.expiresAt as Date) <= new Date()) throw new GoneException('This invitation has expired.');
    if (inv.status === 'ended' || inv.status === 'cancelled') throw new GoneException('This meeting has ended.');
    return inv;
  }

  // What a guest sees before entering a name: the meeting title and whether it is open. No project name, no people.
  async describeInvitation(token: string) {
    const inv = await this.loadInvitation(token);
    return { title: inv.title as string, status: inv.status as string, scheduledFor: inv.scheduledFor, expiresAt: new Date(inv.expiresAt as Date).toISOString(), available: this.livekit.isConfigured };
  }

  async guestJoin(token: string, displayNameRaw: string): Promise<JoinResult> {
    this.livekit.assertConfigured();
    const inv = await this.loadInvitation(token);
    const displayName = displayNameRaw.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (displayName.length < 2) throw new BadRequestException('Please enter your name.');
    const companyId = inv.companyId as string;
    const identity = `g_${randomBytes(12).toString('hex')}`;
    // The use counter is bumped by one conditional statement, so two people cannot both take the last place.
    const claimed = await this.db.withTenant(companyId, (sql) => sql`
      UPDATE meeting_invitations SET use_count = use_count + 1
      WHERE id = ${inv.id} AND company_id = ${companyId} AND revoked_at IS NULL AND expires_at > now()
        AND (max_uses IS NULL OR use_count < max_uses) RETURNING id`);
    if (!claimed.length) throw new GoneException('This invitation can no longer be used.');
    await this.db.withTenant(companyId, (sql) => sql`
      INSERT INTO meeting_participants (company_id, meeting_id, invitation_id, kind, display_name, identity)
      VALUES (${companyId}, ${inv.meetingId}, ${inv.id}, 'guest', ${displayName}, ${identity})`);
    const livekitToken = await this.livekit.createRoomToken({ identity, name: displayName, roomName: inv.roomName as string, kind: 'guest', isHost: false });
    await this.audit(companyId, inv.projectId as string, null, 'meeting.guest_joined', inv.meetingId as string, { invitationId: inv.id, displayName });
    return { serverUrl: this.livekit.publicUrl, token: livekitToken, roomName: inv.roomName as string, meetingId: inv.meetingId as string, title: inv.title as string, displayName, isHost: false };
  }

  // ── LiveKit webhook ────────────────────────────────────────────────────────
  // Already signature-verified by the caller. Updates presence and the meeting's start, end and duration.
  async handleWebhook(event: WebhookEvent): Promise<void> {
    const roomName = event.room?.name;
    if (!roomName) return;
    const [m] = await this.db.withSystemBypass((sql) => sql<MeetingRow[]>`SELECT * FROM meetings WHERE room_name = ${roomName}`);
    if (!m) return;
    const identity = event.participant?.identity;
    switch (event.event) {
      case 'participant_joined':
        await this.db.withTenant(m.companyId, async (sql) => {
          if (identity) await sql`UPDATE meeting_participants SET joined_at = now(), left_at = NULL WHERE meeting_id = ${m.id} AND identity = ${identity}`;
          if (m.status === 'scheduled') await sql`UPDATE meetings SET status = 'live', started_at = COALESCE(started_at, now()) WHERE id = ${m.id} AND status = 'scheduled'`;
        });
        break;
      case 'participant_left':
        if (identity) await this.db.withTenant(m.companyId, (sql) => sql`UPDATE meeting_participants SET left_at = now() WHERE meeting_id = ${m.id} AND identity = ${identity}`);
        break;
      case 'room_finished':
        await this.db.withTenant(m.companyId, async (sql) => {
          if (m.isStanding) await sql`UPDATE meetings SET status = 'scheduled', started_at = NULL, ended_at = NULL WHERE id = ${m.id}`;
          else await sql`UPDATE meetings SET status = 'ended', ended_at = COALESCE(ended_at, now()), started_at = COALESCE(started_at, now()) WHERE id = ${m.id} AND status IN ('scheduled', 'live')`;
          await sql`UPDATE meeting_participants SET left_at = COALESCE(left_at, now()) WHERE meeting_id = ${m.id} AND joined_at IS NOT NULL`;
        });
        break;
      default:
        break;
    }
  }
}
