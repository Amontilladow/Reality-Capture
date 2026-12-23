import type { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '@engineeringos/types';
import { OutlookIntegrationController } from './outlook-integration.controller';
import type { OutlookIntegrationService } from './outlook-integration.service';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';

describe('OutlookIntegrationController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  const settings = (outcome: string) => ({ url: `https://app.example/projects/email-settings?outlook=${outcome}`, statusCode: 302 });
  let svc: Record<string, jest.Mock>;
  let ctrl: OutlookIntegrationController;
  beforeEach(() => {
    svc = {
      getAuthorizeUrl: jest.fn(() => 'https://consent.example/authorize?state=s'),
      handleCallback: jest.fn(async () => undefined),
      getStatus: jest.fn(async () => ({ connected: true })),
      testConnection: jest.fn(async () => ({ ok: true })),
      disconnect: jest.fn(async () => undefined),
    };
    const config = { get: (k: string) => (k === 'app.frontendUrl' ? 'https://app.example' : undefined) } as unknown as ConfigService;
    ctrl = new OutlookIntegrationController(svc as unknown as OutlookIntegrationService, config);
  });

  it('getAuthorizeUrl builds the consent url for the caller', async () => {
    expect(await ctrl.getAuthorizeUrl(u)).toEqual({ data: { url: 'https://consent.example/authorize?state=s' }, error: null });
    expect(svc.getAuthorizeUrl).toHaveBeenCalledWith('c1', 'u1');
  });

  it('callback completes the connection with code + state and redirects to "connected"', async () => {
    expect(await ctrl.callback({ code: 'abc', state: 'signed' })).toEqual(settings('connected'));
    expect(svc.handleCallback).toHaveBeenCalledWith('abc', 'signed');
  });

  it('callback redirects to "declined" when the user refuses consent, without touching the service', async () => {
    expect(await ctrl.callback({ error: 'access_denied' })).toEqual(settings('declined'));
    expect(svc.handleCallback).not.toHaveBeenCalled();
  });

  it.each([
    [{ error: 'server_error', code: 'abc', state: 's' }],
    [{ state: 's' }],
    [{ code: 'abc' }],
  ])('callback redirects to "failed" for an incomplete or errored callback (%o)', async (query) => {
    expect(await ctrl.callback(query)).toEqual(settings('failed'));
    expect(svc.handleCallback).not.toHaveBeenCalled();
  });

  it('callback redirects to "failed" when the token exchange or state check throws', async () => {
    svc.handleCallback.mockRejectedValueOnce(new Error('bad state'));
    expect(await ctrl.callback({ code: 'abc', state: 'forged' })).toEqual(settings('failed'));
  });

  it('status, test and disconnect act on the caller\'s own mailbox', async () => {
    expect(await ctrl.getStatus(u)).toEqual({ data: { connected: true }, error: null });
    expect(await ctrl.testConnection(u)).toEqual({ data: { ok: true }, error: null });
    expect(await ctrl.disconnect(u)).toEqual({ data: { disconnected: true }, error: null });
    for (const m of ['getStatus', 'testConnection', 'disconnect']) expect(svc[m]).toHaveBeenCalledWith('c1', 'u1');
  });

  it('only the OAuth callback is public', () => {
    const p = OutlookIntegrationController.prototype;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.callback)).toBe(true);
    for (const h of [p.getAuthorizeUrl, p.getStatus, p.testConnection, p.disconnect]) expect(Reflect.getMetadata(IS_PUBLIC_KEY, h)).toBeUndefined();
  });
});
