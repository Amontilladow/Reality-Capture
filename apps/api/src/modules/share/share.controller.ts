import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes } from 'crypto';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ShareSignalingService } from './share-signaling.service';
import { ShareStoredService } from './share-stored.service';
import { CreateStoredShareDto, SharePartUrlsDto, ShareSignalDto } from './dto/share.dto';

const HEARTBEAT_MS = 20_000;

// Live sharing: public, because recipients usually have no M4OS account and
// nothing is stored. The server relays encrypted handshake messages only.
@ApiTags('share')
@Controller('share')
export class SharePublicController {
  constructor(
    private readonly signaling: ShareSignalingService,
    private readonly stored: ShareStoredService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('config')
  @ApiOperation({ summary: 'ICE (STUN/TURN) servers for peer-to-peer sharing' })
  getConfig() {
    const list: { urls: string[]; username?: string; credential?: string }[] = [];
    const split = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const stun = split(this.config.get<string>('SHARE_STUN_URLS') || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478');
    if (stun.length) list.push({ urls: stun });
    const turn = split(this.config.get<string>('SHARE_TURN_URLS'));
    const secret = this.config.get<string>('SHARE_TURN_SECRET');
    const user = this.config.get<string>('SHARE_TURN_USERNAME');
    if (turn.length && secret) {
      // coturn "use-auth-secret": short-lived credentials, nothing long-lived reaches the browser.
      const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:${randomBytes(4).toString('hex')}`;
      list.push({ urls: turn, username, credential: createHmac('sha1', secret).update(username).digest('base64') });
    } else if (turn.length && user) {
      list.push({ urls: turn, username: user, credential: this.config.get<string>('SHARE_TURN_CREDENTIAL') ?? '' });
    }
    return { data: { iceServers: list }, error: null };
  }

  @Public()
  @Get('rooms/:room/events')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Signaling stream for one live share (Server-Sent Events)' })
  events(@Param('room') room: string, @Query('role') role: string, @Req() req: Request, @Res() res: Response): void {
    let closed = false;
    const send = (event: string, data: unknown) => { if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    let joined: ReturnType<ShareSignalingService['join']>;
    try {
      joined = this.signaling.join(room, role, send);
    } catch (err) {
      const status = err instanceof HttpException ? err.getStatus() : 500;
      res.status(status).json({ data: null, error: { message: err instanceof Error ? err.message : 'Error' } });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    send('hello', { peerId: joined.peer.id, token: joined.peer.token, peers: joined.peers });
    const hb = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, HEARTBEAT_MS);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(hb);
      this.signaling.leave(room, joined.peer.id);
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
  }

  @Public()
  @Post('rooms/:room/signal')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({ summary: 'Relay one encrypted signaling message to a peer in the share' })
  signal(@Param('room') room: string, @Body() dto: ShareSignalDto) {
    this.signaling.relay(room, dto);
    return { data: { ok: true }, error: null };
  }

  @Public()
  @Get('stored/:id')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Download links (encrypted objects) for a stored share' })
  async download(@Param('id') id: string) {
    return { data: await this.stored.publicDownload(id), error: null };
  }
}

// Stored shares: signed-in users only, so the storage bill can't be used as
// free hosting by anonymous visitors. 3 GB per share, 20 GB per user, 15 days.
@ApiTags('share')
@ApiBearerAuth()
@Controller('share/my')
export class ShareStoredController {
  constructor(private readonly stored: ShareStoredService) {}

  @Get() async list(@CurrentUser() u: AuthenticatedUser) { return { data: await this.stored.list(u), error: null }; }

  @Post() @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateStoredShareDto) {
    return { data: await this.stored.create(u, dto), error: null };
  }

  @Post(':id/objects/:obj/parts') @HttpCode(200) @Throttle({ default: { limit: 300, ttl: 60_000 } })
  async parts(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Param('obj') obj: string, @Body() dto: SharePartUrlsDto) {
    return { data: await this.stored.partUrls(u, id, obj, dto.partNumbers), error: null };
  }

  @Post(':id/objects/:obj/complete') @HttpCode(200)
  async complete(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Param('obj') obj: string) {
    return { data: await this.stored.completeObject(u, id, obj), error: null };
  }

  @Post(':id/finalize') @HttpCode(200)
  async finalize(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return { data: await this.stored.finalize(u, id), error: null };
  }

  @Delete(':id') @HttpCode(200)
  async remove(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return { data: await this.stored.remove(u, id), error: null };
  }
}
