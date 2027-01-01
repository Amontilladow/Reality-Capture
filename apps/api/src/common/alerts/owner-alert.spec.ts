import { ownerAlertUrl, sendOwnerAlert } from './owner-alert';
import { OwnerAlertsService } from './owner-alerts.service';

describe('owner phone alerts (ntfy)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => { global.fetch = realFetch; });

  const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

  it('is off without OWNER_ALERT_NTFY_URL, or with a value that is not an http(s) URL', async () => {
    expect(ownerAlertUrl(env({}))).toBeNull();
    expect(ownerAlertUrl(env({ OWNER_ALERT_NTFY_URL: '  ' }))).toBeNull();
    expect(ownerAlertUrl(env({ OWNER_ALERT_NTFY_URL: 'not a url' }))).toBeNull();
    expect(ownerAlertUrl(env({ OWNER_ALERT_NTFY_URL: 'file:///etc/passwd' }))).toBeNull();
    expect(await sendOwnerAlert({ title: 't', message: 'm' }, env({}))).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POSTs the message to the topic with title, priority, tags and the optional token', async () => {
    const ok = await sendOwnerAlert(
      { title: 'M4OS down: Project data', message: 'Check Render.', priority: 'urgent', tags: ['rotating_light'] },
      env({ OWNER_ALERT_NTFY_URL: 'https://ntfy.sh/abc123', OWNER_ALERT_NTFY_TOKEN: 'tk' }),
    );
    expect(ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://ntfy.sh/abc123');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('Check Render.');
    expect(init.headers).toMatchObject({ Title: 'M4OS down: Project data', Priority: 'urgent', Tags: 'rotating_light', Authorization: 'Bearer tk' });
  });

  it('strips non-ASCII from the title header and sends no Authorization without a token', async () => {
    await sendOwnerAlert({ title: 'Café ✓ up', message: 'm' }, env({ OWNER_ALERT_NTFY_URL: 'https://ntfy.sh/x' }));
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Title).toBe('Caf  up');
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.headers.Priority).toBe('default');
  });

  it('never throws: a network error or a refused request returns false', async () => {
    const e = env({ OWNER_ALERT_NTFY_URL: 'https://ntfy.sh/x' });
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await sendOwnerAlert({ title: 't', message: 'm' }, e)).toBe(false);
    fetchMock.mockResolvedValueOnce({ ok: false });
    expect(await sendOwnerAlert({ title: 't', message: 'm' }, e)).toBe(false);
  });

  it('the service sends once per key within its cooldown, and again after it', () => {
    const svc = new OwnerAlertsService();
    const a = { title: 't', message: 'm' };
    expect(svc.notify('ai', a, 1000, 0)).toBe(true);
    expect(svc.notify('ai', a, 1000, 500)).toBe(false);
    expect(svc.notify('other', a, 1000, 500)).toBe(true);
    expect(svc.notify('ai', a, 1000, 1000)).toBe(true);
    expect(svc.notify('ai', a, 0, 1000)).toBe(true); // no cooldown: every call sends
  });
});
