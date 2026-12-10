/* eslint-disable @typescript-eslint/no-explicit-any -- reading the private logger of the service under test */
import type { ConfigService } from '@nestjs/config';

// Same jest.mock('ioredis', ...) convention as ai-usage.service.spec.ts
// (this service's own sibling Redis consumer); see that file's comment
// for the full rationale.
const setMock = jest.fn();
const existsMock = jest.fn();
const delMock = jest.fn();

jest.mock('ioredis', () => jest.fn().mockImplementation(() => ({
  set: setMock, exists: existsMock, del: delMock, on: jest.fn(), disconnect: jest.fn(),
})));

import { SessionRevocationService, REDIS_INVALIDATION_ALERT } from './session-revocation.service';

describe('SessionRevocationService', () => {
  function makeService(accessExpiresIn = '15m') {
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'jwt.accessExpiresIn') return accessExpiresIn;
        if (key === 'redis.host') return 'localhost';
        if (key === 'redis.port') return 6379;
        return undefined;
      }),
    };
    const svc = new SessionRevocationService(config as unknown as ConfigService);
    return { svc };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allowFutureAccess removes the deny-list entry so a returning user is not rejected; a Redis failure is swallowed', async () => {
    const { svc } = makeService();
    await svc.allowFutureAccess('user-1');
    expect(delMock).toHaveBeenCalledWith('auth:deactivated:user-1');
    delMock.mockRejectedValueOnce(new Error('redis down'));
    await expect(svc.allowFutureAccess('user-1')).resolves.toBeUndefined();
  });

  // Initial authorization / denial write.
  it('denyFutureAccess sets a Redis key for the user with a TTL of the access-token lifetime plus a 60s safety margin', async () => {
    const { svc } = makeService('15m');

    await svc.denyFutureAccess('user-1');

    expect(setMock).toHaveBeenCalledWith('auth:deactivated:user-1', '1', 'PX', 15 * 60_000 + 60_000);
  });

  it('denyFutureAccess parses a differently-configured access-token lifetime correctly', async () => {
    const { svc } = makeService('1h');

    await svc.denyFutureAccess('user-2');

    expect(setMock).toHaveBeenCalledWith('auth:deactivated:user-2', '1', 'PX', 60 * 60_000 + 60_000);
  });

  // Owner decision 3 Dec 2026: a failed Redis write must never fail a committed deactivation.
  describe('denyFutureAccess is best-effort and idempotent', () => {
    it('retries and succeeds when Redis recovers within the retry window', async () => {
      const { svc } = makeService();
      setMock.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('OK');
      await expect(svc.denyFutureAccess('user-1')).resolves.toBe(true);
      expect(setMock).toHaveBeenCalledTimes(2);
    });
    it('uses the exact alert tag that the operations alert rule matches', () => {
      expect(REDIS_INVALIDATION_ALERT).toBe('SECURITY_ALERT[redis-session-invalidation-failed]');
    });
    it('never throws when every attempt fails: returns false and logs one ERROR line with the alert tag', async () => {
      const { svc } = makeService();
      const err = jest.spyOn((svc as any).logger, 'error').mockImplementation(() => undefined);
      setMock.mockRejectedValue(new Error('Stream isn\'t writeable'));
      await expect(svc.denyFutureAccess('user-1')).resolves.toBe(false);
      expect(setMock).toHaveBeenCalledTimes(3);
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0][0])).toContain(REDIS_INVALIDATION_ALERT);
      expect(String(err.mock.calls[0][0])).toContain('user-1');
      setMock.mockReset();
    });
    it('is idempotent: repeating it writes the same key and value', async () => {
      const { svc } = makeService();
      setMock.mockResolvedValue('OK');
      await svc.denyFutureAccess('user-1'); await svc.denyFutureAccess('user-1');
      expect(setMock.mock.calls[0]).toEqual(setMock.mock.calls[1]);
    });
  });

  // Normal read path.
  it('isDenied returns true when the deny-list key exists', async () => {
    const { svc } = makeService();
    existsMock.mockResolvedValueOnce(1);

    await expect(svc.isDenied('user-1')).resolves.toBe(true);
    expect(existsMock).toHaveBeenCalledWith('auth:deactivated:user-1');
  });

  it('isDenied returns false when the deny-list key does not exist', async () => {
    const { svc } = makeService();
    existsMock.mockResolvedValueOnce(0);

    await expect(svc.isDenied('user-1')).resolves.toBe(false);
  });

  // Failure handling: a Redis outage must fail OPEN on this read path, not
  // lock every user in the app out on a transient infra blip.
  it('isDenied fails open (returns false) when Redis throws', async () => {
    const { svc } = makeService();
    existsMock.mockRejectedValueOnce(new Error('connection refused'));

    await expect(svc.isDenied('user-1')).resolves.toBe(false);
  });
});
