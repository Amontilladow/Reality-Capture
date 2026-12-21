import { createHash } from 'crypto';
import type { AddressInfo } from 'net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AccessToken } from 'livekit-server-sdk';
import { LivekitWebhookController } from './meetings.controller';
import { LivekitService } from './livekit.service';
import { MeetingsModule } from './meetings.module';
import { MeetingsService } from './meetings.service';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';

// The webhook route does not use notifications; a stub keeps the queues and Redis out of this HTTP test.
@Module({ providers: [{ provide: NotificationsService, useValue: {} }], exports: [NotificationsService] })
class NotificationsStubModule {}
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';

// A real HTTP round trip through Nest's own body handling, with a body signed exactly the way LiveKit signs
// (JWT over the API secret carrying the SHA-256 of the raw bytes, sent as application/webhook+json).
const KEY = 'devkey';
const SECRET = 's'.repeat(40);
const body = JSON.stringify({ event: 'participant_joined', room: { name: 'm4os-room' }, participant: { identity: 'u_1' }, id: 'EV_1', createdAt: '1' });

async function signed(raw: string, secret = SECRET) {
  const t = new AccessToken(KEY, secret);
  t.sha256 = createHash('sha256').update(raw).digest('base64');
  return t.toJwt();
}

describe('LiveKit webhook over HTTP', () => {
  let app: INestApplication;
  let base: string;
  const handle = jest.fn(async () => undefined);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.LIVEKIT_URL = 'wss://rtc.example.com'; process.env.LIVEKIT_API_KEY = KEY; process.env.LIVEKIT_API_SECRET = SECRET;
    const mod = await Test.createTestingModule({ imports: [MeetingsModule] })
      .overrideModule(NotificationsModule).useModule(NotificationsStubModule)
      .overrideProvider(MeetingsService).useValue({ handleWebhook: handle })
      .overrideProvider(DatabaseService).useValue({})
      .overrideProvider(ProjectAccessService).useValue({})
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => { await app.close(); process.env = { ...env }; });
  beforeEach(() => handle.mockClear());

  const post = (raw: string, headers: Record<string, string>) => fetch(`${base}/webhooks/livekit`, { method: 'POST', body: raw, headers });

  it('accepts a correctly signed application/webhook+json event and hands it to the service', async () => {
    const res = await post(body, { 'content-type': 'application/webhook+json', authorization: await signed(body) });
    expect(res.status).toBe(200);
    expect(handle).toHaveBeenCalledTimes(1);
    expect((handle.mock.calls[0] as unknown[])[0]).toMatchObject({ event: 'participant_joined', room: { name: 'm4os-room' } });
  });

  it('also accepts the same event sent as application/json', async () => {
    const res = await post(body, { 'content-type': 'application/json', authorization: await signed(body) });
    expect(res.status).toBe(200);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing signature, a signature from another secret, and a body changed after signing', async () => {
    const ct = { 'content-type': 'application/webhook+json' };
    expect((await post(body, ct)).status).toBe(401);
    expect((await post(body, { ...ct, authorization: await signed(body, 'x'.repeat(40)) })).status).toBe(401);
    expect((await post(body.replace('u_1', 'u_2'), { ...ct, authorization: await signed(body) })).status).toBe(401);
    expect(handle).not.toHaveBeenCalled();
  });

  it('rejects an oversized body without reading it all into the service', async () => {
    const big = 'x'.repeat(300 * 1024);
    const res = await post(big, { 'content-type': 'application/webhook+json', authorization: await signed(big) });
    expect(res.status).toBe(413);
    expect(handle).not.toHaveBeenCalled();
  });

  it('the controller is wired to the real LivekitService', () => {
    expect(app.get(LivekitWebhookController)).toBeDefined();
    expect(app.get(LivekitService).isConfigured).toBe(true);
  });
});
