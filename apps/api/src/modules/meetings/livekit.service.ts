import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AccessToken, RoomServiceClient, WebhookReceiver, type WebhookEvent } from 'livekit-server-sdk';

export interface RoomTokenInput {
  identity: string;
  name: string;
  roomName: string;
  kind: 'member' | 'guest';
  isHost: boolean;
}

// The one place that talks to LiveKit. The API key and secret never leave the server: the browser only ever
// receives a short-lived room token minted here. Media does not pass through this API at all; the browser
// connects straight to the LiveKit server named by LIVEKIT_URL, which is a separate deployment (LiveKit Cloud
// or a self-hosted server). With the three variables unset the whole feature reports "not configured".
@Injectable()
export class LivekitService {
  private readonly logger = new Logger(LivekitService.name);
  static readonly TOKEN_TTL_SECONDS = 2 * 60 * 60;

  private get url(): string { return (process.env.LIVEKIT_URL ?? '').trim(); }
  private get apiKey(): string { return (process.env.LIVEKIT_API_KEY ?? '').trim(); }
  private get apiSecret(): string { return (process.env.LIVEKIT_API_SECRET ?? '').trim(); }

  get isConfigured(): boolean {
    return Boolean(this.url && this.apiKey && this.apiSecret);
  }

  // The address the browser connects to (wss://...). A https:// value is accepted and converted.
  get publicUrl(): string {
    return this.url.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  }

  assertConfigured(): void {
    if (!this.isConfigured) throw new ServiceUnavailableException('Meetings are not switched on for this deployment yet (the video server is not configured).');
  }

  async createRoomToken(input: RoomTokenInput): Promise<string> {
    this.assertConfigured();
    const token = new AccessToken(this.apiKey, this.apiSecret, {
      identity: input.identity,
      name: input.name,
      ttl: LivekitService.TOKEN_TTL_SECONDS,
      metadata: JSON.stringify({ kind: input.kind, host: input.isHost }),
    });
    // Room-scoped, minimum grants: join one named room, publish and subscribe. No room creation, listing or
    // administration is ever put in a browser token; removing a person goes through this API instead.
    token.addGrant({
      room: input.roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    return token.toJwt();
  }

  private roomClient(): RoomServiceClient {
    this.assertConfigured();
    return new RoomServiceClient(this.url.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:'), this.apiKey, this.apiSecret);
  }

  // Best effort: a LiveKit outage must not stop the host from ending a meeting in M4OS.
  async removeParticipant(roomName: string, identity: string): Promise<boolean> {
    try { await this.roomClient().removeParticipant(roomName, identity); return true; }
    catch (e) { this.logger.warn(`removeParticipant failed: ${(e as Error).message}`); return false; }
  }

  async deleteRoom(roomName: string): Promise<boolean> {
    try { await this.roomClient().deleteRoom(roomName); return true; }
    catch (e) { this.logger.warn(`deleteRoom failed: ${(e as Error).message}`); return false; }
  }

  // Verifies the Authorization header LiveKit signs every webhook with. Throws when the signature is wrong.
  async verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<WebhookEvent> {
    this.assertConfigured();
    return new WebhookReceiver(this.apiKey, this.apiSecret).receive(rawBody, authHeader);
  }
}
