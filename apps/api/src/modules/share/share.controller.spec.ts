import { EventEmitter } from 'events';
import { createHmac } from 'crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { SharePublicController, ShareStoredController } from './share.controller';
import type { ShareSignalingService } from './share-signaling.service';
import type { ShareStoredService } from './share-stored.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

// Same inlined metadata key as auth.controller.spec.ts.
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});
const config = (env: Record<string, string | undefined>) => ({ get: (k: string) => env[k] }) as unknown as ConfigService;

describe('SharePublicController', () => {
  let signaling: Record<string, jest.Mock>;
  let stored: Record<string, jest.Mock>;
  const make = (env: Record<string, string | undefined> = {}) =>
    new SharePublicController(signaling as unknown as ShareSignalingService, stored as unknown as ShareStoredService, config(env));
  beforeEach(() => {
    signaling = stub();
    stored = stub();
  });

  describe('getConfig', () => {
    it('falls back to the public STUN servers and offers no TURN when none is configured', () => {
      expect(make().getConfig()).toEqual({
        data: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] },
        error: null,
      });
    });

    it('mints short-lived HMAC TURN credentials when a shared secret is set', () => {
      const before = Math.floor(Date.now() / 1000);
      const res = make({ SHARE_STUN_URLS: ' stun:a , ,stun:b', SHARE_TURN_URLS: 'turn:t1,turns:t2', SHARE_TURN_SECRET: 's3cret', SHARE_TURN_USERNAME: 'ignored' }).getConfig();
      const [stun, turn] = res.data.iceServers;
      expect(stun).toEqual({ urls: ['stun:a', 'stun:b'] });
      expect(turn.urls).toEqual(['turn:t1', 'turns:t2']);
      const [expiry, nonce] = turn.username!.split(':');
      expect(Number(expiry)).toBeGreaterThanOrEqual(before + 6 * 3600);
      expect(Number(expiry)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 6 * 3600);
      expect(nonce).toMatch(/^[0-9a-f]{8}$/);
      expect(turn.credential).toBe(createHmac('sha1', 's3cret').update(turn.username!).digest('base64'));
    });

    it('uses a static TURN username/credential when no secret is set', () => {
      const res = make({ SHARE_TURN_URLS: 'turn:t1', SHARE_TURN_USERNAME: 'bob', SHARE_TURN_CREDENTIAL: 'pw' }).getConfig();
      expect(res.data.iceServers[1]).toEqual({ urls: ['turn:t1'], username: 'bob', credential: 'pw' });
      const noCred = make({ SHARE_TURN_URLS: 'turn:t1', SHARE_TURN_USERNAME: 'bob' }).getConfig();
      expect(noCred.data.iceServers[1].credential).toBe('');
    });

    it('omits TURN when urls are set but neither secret nor username is', () => {
      expect(make({ SHARE_TURN_URLS: 'turn:t1' }).getConfig().data.iceServers).toHaveLength(1);
    });
  });

  describe('events (SSE)', () => {
    const fakeRes = () => {
      const r = new EventEmitter() as EventEmitter & Record<string, jest.Mock>;
      r.status = jest.fn(() => r);
      r.json = jest.fn(() => r);
      r.setHeader = jest.fn();
      r.flushHeaders = jest.fn();
      r.write = jest.fn();
      return r;
    };
    afterEach(() => jest.useRealTimers());

    it('answers a join error with its HTTP status and the error envelope, without opening a stream', () => {
      signaling.join.mockImplementation(() => { throw new ConflictException('This share already has a sender.'); });
      const res = fakeRes();
      make().events('room', 'sender', new EventEmitter() as unknown as Request, res as unknown as Response);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({ data: null, error: { code: 'CONFLICT', message: 'This share already has a sender.', requestId: undefined } });
      expect(res.flushHeaders).not.toHaveBeenCalled();
    });

    it('answers a non-HTTP join error with 500 and never shows its raw text', () => {
      signaling.join.mockImplementation(() => { throw new Error('boom'); });
      const res = fakeRes();
      make().events('room', 'sender', new EventEmitter() as unknown as Request, res as unknown as Response);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ data: null, error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', requestId: undefined } });
    });

    it('opens an event stream, says hello, pings, relays sends and leaves the room exactly once on close', () => {
      jest.useFakeTimers();
      let send!: (event: string, data: unknown) => void;
      signaling.join.mockImplementation((_room: string, _role: string, s: typeof send) => {
        send = s;
        return { peer: { id: 'p1', token: 't1' }, peers: [{ id: 'p0', role: 'sender' }] };
      });
      signaling.leave.mockImplementation(() => undefined);
      const req = new EventEmitter();
      const res = fakeRes();
      make().events('room1', 'receiver', req as unknown as Request, res as unknown as Response);

      expect(signaling.join).toHaveBeenCalledWith('room1', 'receiver', expect.any(Function));
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream; charset=utf-8');
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache, no-transform');
      expect(res.setHeader).toHaveBeenCalledWith('X-Accel-Buffering', 'no');
      expect(res.write).toHaveBeenNthCalledWith(1, 'retry: 3000\n\n');
      expect(res.write).toHaveBeenNthCalledWith(2, `event: hello\ndata: ${JSON.stringify({ peerId: 'p1', token: 't1', peers: [{ id: 'p0', role: 'sender' }] })}\n\n`);

      jest.advanceTimersByTime(20_000);
      expect(res.write).toHaveBeenLastCalledWith(': ping\n\n');
      send('signal', { a: 1 });
      expect(res.write).toHaveBeenLastCalledWith('event: signal\ndata: {"a":1}\n\n');

      req.emit('close');
      res.emit('error', new Error('late'));
      expect(signaling.leave).toHaveBeenCalledTimes(1);
      expect(signaling.leave).toHaveBeenCalledWith('room1', 'p1');
      const writes = res.write.mock.calls.length;
      send('signal', { b: 2 });
      jest.advanceTimersByTime(60_000);
      expect(res.write).toHaveBeenCalledTimes(writes);
    });
  });

  it('signal relays the message to the room and acknowledges', () => {
    signaling.relay.mockImplementation(() => undefined);
    const dto = { from: 'a'.repeat(16), token: 'b'.repeat(32), to: 'c'.repeat(16), payload: 'xyz' };
    expect(make().signal('room1', dto)).toEqual({ data: { ok: true }, error: null });
    expect(signaling.relay).toHaveBeenCalledWith('room1', dto);
  });

  it('download returns the stored share\'s public links', async () => {
    expect(await make().download('s1')).toEqual({ data: { from: 'publicDownload', args: ['s1'] }, error: null });
  });

  it('every public route is marked public and the abusable ones are throttled', () => {
    const p = SharePublicController.prototype;
    for (const h of [p.getConfig, p.events, p.signal, p.download]) expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBe(true);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.events)).toBe(60);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.signal)).toBe(600);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.download)).toBe(30);
  });
});

describe('ShareStoredController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let stored: Record<string, jest.Mock>;
  let ctrl: ShareStoredController;
  beforeEach(() => {
    stored = stub();
    ctrl = new ShareStoredController(stored as unknown as ShareStoredService);
  });

  const dto = { id: 'x'.repeat(16), fileSizes: [1], manifestBytes: 10 };
  const cases: Array<[keyof ShareStoredController, unknown[], string, unknown[]]> = [
    ['list', [u], 'list', [u]],
    ['create', [u, dto], 'create', [u, dto]],
    ['parts', [u, 's1', 'o1', { partNumbers: [1, 2] }], 'partUrls', [u, 's1', 'o1', [1, 2]]],
    ['complete', [u, 's1', 'o1'], 'completeObject', [u, 's1', 'o1']],
    ['finalize', [u, 's1'], 'finalize', [u, 's1']],
    ['remove', [u, 's1'], 'remove', [u, 's1']],
  ];

  it.each(cases)('%s passes the signed-in user and ids to the stored-share service and wraps it in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(stored[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('stored-share routes require sign-in, and create/parts are throttled', () => {
    const p = ShareStoredController.prototype;
    for (const h of [p.list, p.create, p.parts, p.remove]) expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBeUndefined();
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.create)).toBe(20);
    expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', p.parts)).toBe(300);
  });
});
