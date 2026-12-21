const sendNotification = jest.fn();
jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: (...args: unknown[]) => sendNotification(...args) }));

import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../../database/database.service';
import { WebPushService, buildPushPayload } from './web-push.service';

type Cb = (sql: unknown) => unknown;

function makeService(env: Record<string, string | undefined>, results: unknown[] = []) {
  const config = { get: jest.fn((k: string) => env[k]) } as unknown as ConfigService;
  const queries: string[] = [];
  let i = 0;
  const withTenant = jest.fn((_companyId: string, cb: Cb) => cb((strings: TemplateStringsArray) => {
    queries.push(strings.join('?').replace(/\s+/g, ' ').trim());
    return Promise.resolve(results[i++] ?? []);
  }));
  const db = { withTenant } as unknown as DatabaseService;
  return { svc: new WebPushService(config, db), withTenant, queries };
}

const keys = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' };
const sub = { id: 's1', endpoint: 'https://push.example/1', p256dh: 'k', auth: 'a' };

describe('buildPushPayload (lock-screen privacy)', () => {
  const rec = { id: 'n1', title: 'RFI-204 rejected', body: 'Tower B level 3 slab clash', resourceType: 'site_drawing', resourceId: 'd1', projectId: 'p1' };

  it('default preview is generic: only M4OS and a generic line, nothing from the record', () => {
    const p = buildPushPayload(rec);
    expect(p).toEqual({ title: 'M4OS', body: 'You have a new notification.', url: '/projects/p1/site-drawings?drawing=d1', tag: 'n1', priority: 'normal' });
    const everything = JSON.stringify(p);
    for (const leak of ['RFI-204', 'Tower B', 'slab', 'rejected']) expect(everything).not.toContain(leak);
  });

  it('there is no alternative field or fallback carrying the full text', () => {
    expect(Object.keys(buildPushPayload(rec)).sort()).toEqual(['body', 'priority', 'tag', 'title', 'url']);
    expect(Object.keys(buildPushPayload(rec, 'generic'))).not.toContain('data');
  });

  it('the person can choose to show the title only, or the full text; both are explicit opt-ins', () => {
    expect(buildPushPayload(rec, 'title').body).toBe('RFI-204 rejected');
    expect(buildPushPayload(rec, 'full').body).toBe('RFI-204 rejected\nTower B level 3 slab clash');
    expect(buildPushPayload(rec, 'title').title).toBe('M4OS');
  });

  it('opens the same page as the bell for the record the notification is about; the url holds only opaque ids', () => {
    expect(buildPushPayload(rec).url).toBe('/projects/p1/site-drawings?drawing=d1');
  });

  it('falls back to the Notifications page when there is no record to open', () => {
    expect(buildPushPayload({ id: 'n2', title: 'Hello', body: 'More' }).url).toBe('/notifications');
  });

  it('carries the priority so critical notifications can vibrate longer and stay on screen', () => {
    expect(buildPushPayload({ id: 'n3', title: 'Hold point', priority: 'critical' }).priority).toBe('critical');
  });
});

describe('WebPushService', () => {
  beforeEach(() => sendNotification.mockReset());

  it('stays off, and hides its public key, until both VAPID keys are set', async () => {
    const { svc, withTenant } = makeService({ VAPID_PUBLIC_KEY: 'pub' });
    expect(svc.isConfigured()).toBe(false);
    expect(svc.getPublicKey()).toBeNull();
    expect(await svc.sendToUser('c1', 'u1', { id: 'n1', title: 't' })).toBe(0);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('sends to each of the person\'s devices', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const { svc } = makeService(keys, [[sub, { ...sub, id: 's2', endpoint: 'https://push.example/2' }]]);
    expect(svc.getPublicKey()).toBe('pub');
    expect(await svc.sendToUser('c1', 'u1', { id: 'n1', title: 't' })).toBe(2);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it('what is actually handed to the push service is generic by default and honours an explicit preview; a timeout is set', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const { svc } = makeService(keys, [[sub]]);
    const n = { id: 'n1', title: 'Secret title', body: 'Secret body' };
    await svc.sendToUser('c1', 'u1', n);
    const [, sentDefault, opts] = sendNotification.mock.calls[0];
    expect(sentDefault).not.toContain('Secret');
    expect(JSON.parse(sentDefault).body).toBe('You have a new notification.');
    expect(opts).toMatchObject({ timeout: 10000 });
    await makeService(keys, [[sub]]).svc.sendToUser('c1', 'u1', n, 'full');
    expect(JSON.parse(sendNotification.mock.calls[1][1]).body).toBe('Secret title\nSecret body');
  });

  it('a push service that stalls or fails for one device does not stop the rest', async () => {
    sendNotification.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })).mockResolvedValueOnce({ statusCode: 201 });
    const { svc } = makeService(keys, [[sub, { ...sub, id: 's2', endpoint: 'https://push.example/2' }]]);
    await expect(svc.sendToUser('c1', 'u1', { id: 'n1', title: 't' })).resolves.toBe(1);
  });

  it('removes a device the push service says is gone, and never throws', async () => {
    sendNotification.mockRejectedValue(Object.assign(new Error('Gone'), { statusCode: 410 }));
    const { svc, queries } = makeService(keys, [[sub]]);
    await expect(svc.sendToUser('c1', 'u1', { id: 'n1', title: 't' })).resolves.toBe(0);
    expect(queries.some((q) => q.startsWith('DELETE FROM push_subscriptions WHERE id ='))).toBe(true);
  });

  it('moves a shared device to whoever subscribes on it now', async () => {
    const { svc, queries } = makeService(keys);
    await svc.subscribe('c1', 'u2', { endpoint: 'https://push.example/1', keys: { p256dh: 'k', auth: 'a' } }, 'UA');
    expect(queries[0]).toContain('DELETE FROM push_subscriptions WHERE endpoint =');
    expect(queries[1]).toContain('INSERT INTO push_subscriptions');
  });
});
