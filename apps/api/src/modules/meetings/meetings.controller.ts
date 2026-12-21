import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, RawBodyRequest, Req, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CreateInvitationDto, InviteMembersDto, ProjectRoomDto, CreateMeetingDto, GuestJoinDto, JoinByCodeDto } from './dto/meetings.dto';
import { LivekitService } from './livekit.service';
import { MeetingsService } from './meetings.service';
import { ok } from '../../common/http/ok-response';

@ApiTags('meetings')
@ApiBearerAuth()
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly svc: MeetingsService) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the video server is configured for this deployment' })
  async status() { return ok(this.svc.status()); }

  @Post()
  @ApiOperation({ summary: 'Create a meeting inside a project the caller can open' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateMeetingDto) { return ok(await this.svc.create(u, dto)); }

  @Get()
  @ApiOperation({ summary: 'Meetings of the projects the caller can open' })
  async list(@CurrentUser() u: AuthenticatedUser, @Query('projectId') projectId?: string, @Query('status') status?: string, @Query('limit') limit?: string) {
    const okStatus = status && ['scheduled', 'live', 'ended', 'cancelled'].includes(status) ? status : undefined;
    const okProject = projectId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId) ? projectId : undefined;
    return ok(await this.svc.list(u, { projectId: okProject, status: okStatus, limit: limit ? Number(limit) || undefined : undefined }));
  }

  @Post('project-room')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async projectRoom(@CurrentUser() u: AuthenticatedUser, @Body() dto: ProjectRoomDto) {
    return ok(await this.svc.projectRoom(u, dto.projectId));
  }

  @Post('join-by-code')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Find a meeting by its short code' })
  async joinByCode(@CurrentUser() u: AuthenticatedUser, @Body() dto: JoinByCodeDto) { return ok(await this.svc.joinByCode(u, dto.code)); }

  @Get(':id')
  async get(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return ok(await this.svc.get(u, id)); }

  @Post(':id/join')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Get a short-lived room token for this meeting' })
  async join(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return ok(await this.svc.join(u, id)); }

  @Post(':id/end')
  @HttpCode(200)
  async end(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return ok(await this.svc.end(u, id)); }

  @Delete(':id/participants/:participantId')
  async removeParticipant(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('participantId', ParseUUIDPipe) pid: string) {
    return ok(await this.svc.removeParticipant(u, id, pid));
  }

  @Post(':id/invitations')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async createInvitation(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateInvitationDto) {
    return ok(await this.svc.createInvitation(u, id, dto));
  }

  @Post(':id/invite-members')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async inviteMembers(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InviteMembersDto) {
    return ok(await this.svc.inviteMembers(u, id, dto.userIds));
  }

  @Delete(':id/invitations/:invitationId')
  async revokeInvitation(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('invitationId', ParseUUIDPipe) iid: string) {
    return ok(await this.svc.revokeInvitation(u, id, iid));
  }
}

// Guests: no sign-in, the invitation link is the only credential. Every route is throttled.
@ApiTags('meetings')
@Controller('public/meetings')
export class MeetingsPublicController {
  constructor(private readonly svc: MeetingsService) {}

  @Public()
  @Get(':token')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async open(@Param('token') token: string) { return ok(await this.svc.describeInvitation(token)); }

  @Public()
  @Post(':token/join')
  @HttpCode(200)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  async join(@Param('token') token: string, @Body() dto: GuestJoinDto) { return ok(await this.svc.guestJoin(token, dto.displayName)); }
}

// LiveKit calls this when people connect or leave. Nothing in the body is trusted until the signature LiveKit
// puts in the Authorization header has been checked against the shared secret.
@ApiExcludeController()
@Controller('webhooks/livekit')
export class LivekitWebhookController {
  constructor(private readonly svc: MeetingsService, private readonly livekit: LivekitService) {}

  @Public()
  @SkipThrottle()
  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>, @Headers('authorization') auth?: string) {
    const raw = req.rawBody?.toString('utf8');
    if (!raw || !auth) throw new UnauthorizedException('Missing signature.');
    let event;
    try { event = await this.livekit.verifyWebhook(raw, auth); }
    catch { throw new UnauthorizedException('Invalid signature.'); }
    await this.svc.handleWebhook(event);
    return { ok: true };
  }
}
