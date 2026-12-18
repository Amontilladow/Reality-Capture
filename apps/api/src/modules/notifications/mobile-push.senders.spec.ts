import * as http2 from 'node:http2';
import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ApnsSender, FcmSender, isRetryable, type MobilePushMessage } from './mobile-push.senders';

// SIMULATED providers: FCM is a fake fetch, APNs is a local HTTP/2 server. This proves our timeout and
// error-classification logic, not delivery to Google or Apple.

const msg: MobilePushMessage = { dedupeTag: 'n1', title: 'M4OS', body: 'You have a new notification.', priority: 'normal', data: { notificationId: 'n1' } };
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const creds = { projectId: 'proj', clientEmail: 'sa@proj.iam', privateKey: rsa };

function fakeFetch(handlers: { token?: () => Response | Promise<Response>; send?: () => Response | Promise<Response> }): { fn: typeof fetch; calls: { url: string; body?: string }[] } {
  const calls: { url: string; body?: string }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body as string | undefined });
    if (String(url).includes('oauth2')) return (handlers.token ?? (() => new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }), { status: 200 })))();
    return (handlers.send ?? (() => new Response('{}', { status: 200 })))();
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const fcmErr = (status: number, errorCode?: string) => () => new Response(JSON.stringify({ error: { details: errorCode ? [{ errorCode }] : [] } }), { status });

describe('FcmSender', () => {
  it('sends a display tag and NO collapse key, with the generic text', async () => {
    const f = fakeFetch({}); const r = await new FcmSender(creds, f.fn).send('tok', msg);
    expect(r).toEqual({ ok: true });
    const sent = JSON.parse(f.calls.find(c => c.url.includes('fcm.googleapis'))!.body!);
    expect(sent.message.android).not.toHaveProperty('collapse_key');
    expect(sent.message.android.notification).toMatchObject({ title: 'M4OS', body: 'You have a new notification.', tag: 'n1' });
    expect(sent.message.data).toEqual({ notificationId: 'n1' });
  });

  it.each([
    [404, undefined, 'invalid'], [200 + 200, 'UNREGISTERED', 'invalid'], [403, 'SENDER_ID_MISMATCH', 'invalid'],
    [401, undefined, 'auth'], [403, 'PERMISSION_DENIED', 'auth'],
    [429, undefined, 'rate_limited'], [500, undefined, 'transient'], [503, undefined, 'transient'],
    [418, undefined, 'other'],
  ])('HTTP %i %s is classified %s', async (status, code, kind) => {
    const f = fakeFetch({ send: fcmErr(status, code) });
    const r = await new FcmSender(creds, f.fn).send('tok', msg);
    expect(r).toMatchObject({ ok: false, kind });
  });

  it('a 401 drops the cached access token so the next attempt re-authenticates', async () => {
    let tokenCalls = 0; let sendCalls = 0;
    const f = fakeFetch({ token: () => { tokenCalls += 1; return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }), { status: 200 }); }, send: () => (++sendCalls === 1 ? fcmErr(401)() : new Response('{}', { status: 200 })) });
    const s = new FcmSender(creds, f.fn);
    expect((await s.send('tok', msg)).ok).toBe(false);
    expect((await s.send('tok', msg)).ok).toBe(true);
    expect(tokenCalls).toBe(2);
  });

  it('Google token endpoint: a rejected service account is an auth error, its 5xx/429 are not', async () => {
    expect(await new FcmSender(creds, fakeFetch({ token: () => new Response('{}', { status: 400 }) }).fn).send('t', msg)).toMatchObject({ kind: 'auth' });
    expect(await new FcmSender(creds, fakeFetch({ token: () => new Response('{}', { status: 503 }) }).fn).send('t', msg)).toMatchObject({ kind: 'transient' });
    expect(await new FcmSender(creds, fakeFetch({ token: () => new Response('{}', { status: 429 }) }).fn).send('t', msg)).toMatchObject({ kind: 'rate_limited' });
  });

  it('a stalled provider is cut off by the timeout and reported as transient', async () => {
    const stalled = (async (_u: string, init?: RequestInit) => new Promise((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)); })) as unknown as typeof fetch;
    const t0 = Date.now();
    const r = await new FcmSender(creds, stalled, 80).send('tok', msg);
    expect(r).toMatchObject({ ok: false, kind: 'transient' });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('a network failure is transient', async () => {
    const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect(await new FcmSender(creds, down).send('tok', msg)).toMatchObject({ kind: 'transient' });
  });

  it('only transient and rate-limited results are retryable', () => {
    expect(isRetryable({ ok: false, kind: 'transient', detail: '' })).toBe(true);
    expect(isRetryable({ ok: false, kind: 'rate_limited', detail: '' })).toBe(true);
    for (const kind of ['invalid', 'auth', 'other'] as const) expect(isRetryable({ ok: false, kind, detail: '' })).toBe(false);
    expect(isRetryable({ ok: true })).toBe(false);
  });
});

describe('ApnsSender (local HTTP/2 server)', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const apnsCreds = { keyPem: ec, keyId: 'K', teamId: 'T', bundleId: 'com.test', production: false };
  let server: http2.Http2Server; let base = ''; let behave: (res: http2.Http2ServerResponse) => void = (r) => { r.statusCode = 200; r.end(); };
  beforeAll(async () => {
    server = http2.createServer((req, res) => { req.resume(); req.on('end', () => behave(res)); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise((r) => server.close(r)); });
  const reply = (status: number, reason?: string) => (res: http2.Http2ServerResponse) => { res.statusCode = status; res.end(reason ? JSON.stringify({ reason }) : ''); };

  it.each([
    [200, undefined, 'ok'], [410, undefined, 'invalid'], [400, 'BadDeviceToken', 'invalid'], [400, 'DeviceTokenNotForTopic', 'invalid'],
    [403, 'InvalidProviderToken', 'auth'], [429, 'TooManyRequests', 'rate_limited'], [503, 'ServiceUnavailable', 'transient'],
    [403, 'ExpiredProviderToken', 'transient'], [400, 'PayloadTooLarge', 'other'],
  ])('HTTP %i %s -> %s', async (status, reason, kind) => {
    behave = reply(status as number, reason as string | undefined);
    const r = await new ApnsSender(apnsCreds, base, 2000).send('devicetoken', msg);
    if (kind === 'ok') expect(r).toEqual({ ok: true }); else expect(r).toMatchObject({ ok: false, kind });
  });

  it('a server that accepts the connection and never answers is cut off by the timeout', async () => {
    behave = () => { /* never respond */ };
    const t0 = Date.now();
    const r = await new ApnsSender(apnsCreds, base, 150).send('devicetoken', msg);
    expect(r).toMatchObject({ ok: false, kind: 'transient' });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('an unreachable server is transient, not a hang', async () => {
    const r = await new ApnsSender(apnsCreds, 'http://127.0.0.1:1', 1500).send('devicetoken', msg);
    expect(r).toMatchObject({ ok: false, kind: 'transient' });
  });
});
