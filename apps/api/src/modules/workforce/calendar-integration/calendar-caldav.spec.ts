import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CalendarIntegrationService } from './calendar-integration.service';
import { CredentialEncryptionService } from '../../../common/crypto/credential-encryption.service';
import { CalDavError, type CalDavClient } from './caldav-client';
import type { DatabaseService } from '../../../database/database.service';
import type { ConfigService } from '@nestjs/config';
import type { GoogleCalendarClient } from './google-calendar-client';
import type { OutlookCalendarClient } from './outlook-calendar-client';

const companyId = 'company-1';
const userId = 'user-1';
const input = { calendarUrl: 'https://cal.example.com/moe/work/', username: ' moe ', password: 'app-pass-1' };

function make(sqlMock: jest.Mock, caldav?: Partial<CalDavClient>) {
  Object.assign(sqlMock, { json: (v: unknown) => ({ __json: v }) });
  const db = { withTenant: jest.fn((_c: string, fn: (sql: unknown) => unknown) => fn(sqlMock)) };
  const config = { get: jest.fn((k: string) => (k === 'app.credentialEncryptionKey' ? 'a'.repeat(32) : 'secret')) };
  const enc = new CredentialEncryptionService(config as unknown as ConfigService);
  const svc = new CalendarIntegrationService(
    db as unknown as DatabaseService, config as unknown as ConfigService,
    { isConfigured: jest.fn(() => true) } as unknown as GoogleCalendarClient, enc,
    { isConfigured: () => false } as unknown as OutlookCalendarClient,
    caldav as unknown as CalDavClient,
  );
  return { svc, enc };
}

describe('CalDAV connection', () => {
  const prev = process.env.CALDAV_ENABLED;
  beforeEach(() => { process.env.CALDAV_ENABLED = 'true'; });
  afterAll(() => { if (prev === undefined) delete process.env.CALDAV_ENABLED; else process.env.CALDAV_ENABLED = prev; });

  it('stays off until CALDAV_ENABLED is set, and refuses to connect', async () => {
    delete process.env.CALDAV_ENABLED;
    const { svc } = make(jest.fn(), { validateConnection: jest.fn() });
    expect(svc.configuredProviders().caldav).toBe(false);
    await expect(svc.connectCaldav(companyId, userId, input)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is offered when the client exists, with no OAuth setup', () => {
    expect(make(jest.fn(), {}).svc.configuredProviders().caldav).toBe(true);
    expect(make(jest.fn()).svc.configuredProviders().caldav).toBe(false);
  });

  it('refuses the OAuth route for caldav', () => {
    expect(() => make(jest.fn(), {}).svc.getAuthorizeUrl(companyId, userId, 'caldav', 'calendar')).toThrow(BadRequestException);
  });

  it('validates, then stores the password encrypted and the settings as json', async () => {
    const sqlMock = jest.fn().mockResolvedValue([]);
    const validateConnection = jest.fn().mockResolvedValue(undefined);
    const { svc, enc } = make(sqlMock, { validateConnection });
    await svc.connectCaldav(companyId, userId, input);
    expect(validateConnection).toHaveBeenCalledWith({ calendarUrl: input.calendarUrl, username: 'moe', password: 'app-pass-1' });
    const values = sqlMock.mock.calls[0].slice(1) as unknown[];
    expect(values).not.toContain('app-pass-1');
    const [, , ciphertext, iv, authTag, json] = values as [string, string, string, string, string, { __json: unknown }];
    expect(enc.decrypt({ ciphertext, iv, authTag })).toBe('app-pass-1');
    expect(json.__json).toEqual({ calendarUrl: input.calendarUrl, username: 'moe' });
  });

  it.each([
    ['an http address', { ...input, calendarUrl: 'http://cal.example.com/x/' }, undefined],
    ['a private address', { ...input, calendarUrl: 'https://10.0.0.5/x/' }, undefined],
    ['rejected credentials', input, new CalDavError('The calendar server rejected the credentials', 401)],
    ['an unreachable server', input, new Error('ECONNREFUSED 10.1.2.3:443')],
  ])('does not store %s and gives a safe message', async (_n, body, clientError) => {
    const sqlMock = jest.fn();
    const validateConnection = jest.fn().mockImplementation(() => (clientError ? Promise.reject(clientError) : Promise.resolve()));
    const { svc } = make(sqlMock, { validateConnection });
    const err = await svc.connectCaldav(companyId, userId, body).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(JSON.stringify((err as BadRequestException).getResponse())).not.toMatch(/10\.1\.2\.3|ECONNREFUSED/);
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('reads events with the decrypted password and records use', async () => {
    const { svc, enc } = make(jest.fn(), {});
    const e = enc.encrypt('app-pass-1');
    const sqlMock = jest.fn()
      .mockResolvedValueOnce([{ providerConfig: { calendarUrl: input.calendarUrl, username: 'moe' }, accessTokenCiphertext: e.ciphertext, accessTokenIv: e.iv, accessTokenAuthTag: e.authTag }])
      .mockResolvedValueOnce([]);
    const listEventsInRange = jest.fn().mockResolvedValue([{ id: 'x', title: 'T' }]);
    const made = make(sqlMock, { listEventsInRange });
    const events = await made.svc.listEvents(companyId, userId, 'caldav', '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z');
    expect(events).toHaveLength(1);
    expect(listEventsInRange).toHaveBeenCalledWith({ calendarUrl: input.calendarUrl, username: 'moe', password: 'app-pass-1' }, '2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z');
    expect(sqlMock).toHaveBeenCalledTimes(2);
    void svc;
  });

  it('reports not connected when there is no row', async () => {
    const { svc } = make(jest.fn().mockResolvedValue([]), {});
    await expect(svc.listEvents(companyId, userId, 'caldav', 'a', 'b')).rejects.toBeInstanceOf(NotFoundException);
  });
});
