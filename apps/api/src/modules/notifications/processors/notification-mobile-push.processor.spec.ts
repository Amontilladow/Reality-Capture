import { NotificationMobilePushProcessor } from './notification-mobile-push.processor';

// SIMULATED: database and MobilePushService are mocks. Proves the job reloads the record, applies the person's
// preview choice, and only asks Bull to retry when a provider failure is genuinely retryable.
function make(rows: { notification?: unknown; prefs?: unknown }, summary: Record<string, number>) {
  const withTenant = jest.fn((_c: string, cb: (sql: unknown) => unknown) => cb((strings: TemplateStringsArray) => {
    const q = strings.join('?');
    if (q.includes('FROM notifications')) return Promise.resolve(rows.notification ? [rows.notification] : []);
    return Promise.resolve([{ preferences: rows.prefs }]);
  }));
  const deliver = jest.fn().mockResolvedValue({ sent: 0, skipped: 0, invalid: 0, retryable: 0, failed: 0, ...summary });
  const p = new NotificationMobilePushProcessor({ withTenant } as never, { deliver } as never);
  return { p, deliver };
}
const job = { data: { companyId: 'c1', userId: 'u1', notificationId: 'n1' } } as never;
const rec = { id: 'n1', title: 'T', body: 'B', resourceType: 'issue', resourceId: 'i1', projectId: 'p1', priority: 'normal' };

describe('NotificationMobilePushProcessor', () => {
  it('reloads the notification and uses the generic preview by default', async () => {
    const { p, deliver } = make({ notification: rec, prefs: {} }, { sent: 1 });
    await p.handle(job);
    expect(deliver).toHaveBeenCalledWith('c1', 'u1', expect.objectContaining({ id: 'n1', title: 'T' }), 'generic', 1);
  });
  it('uses the person\'s explicit preview choice', async () => {
    const { p, deliver } = make({ notification: rec, prefs: { notifications: { mobilePushPreview: 'title' } } }, { sent: 1 });
    await p.handle(job);
    expect(deliver.mock.calls[0][3]).toBe('title');
  });
  it('an unknown stored preview falls back to generic', async () => {
    const { p, deliver } = make({ notification: rec, prefs: { notifications: { mobilePushPreview: 'everything' } } }, {});
    await p.handle(job);
    expect(deliver.mock.calls[0][3]).toBe('generic');
  });
  it('does nothing when the notification no longer exists', async () => {
    const { p, deliver } = make({}, {});
    await p.handle(job);
    expect(deliver).not.toHaveBeenCalled();
  });
  it('throws (so Bull retries with backoff) only when some device failed transiently', async () => {
    await expect(make({ notification: rec, prefs: {} }, { retryable: 1 }).p.handle(job)).rejects.toThrow(/retry/i);
    await expect(make({ notification: rec, prefs: {} }, { failed: 1, invalid: 1, skipped: 1 }).p.handle(job)).resolves.toBeUndefined();
  });
});
