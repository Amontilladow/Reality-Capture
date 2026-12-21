import { CalendarIntegrationController } from './calendar-integration.controller';
import { signOAuthState, verifyOAuthState, type OAuthReturnTo } from './oauth-state.util';

// Regression: the Google OAuth callback must send the browser to routes that exist in the web app
// (apps/web/src/App.tsx): /projects/workforce for the Workforce page, /projects/my-calendar for the
// personal calendar. It used to redirect to /workforce, which is not an application route.

const FRONTEND = 'https://www.m4os.com';
const SECRET = 'test-secret';

function build(handleCallback: () => Promise<unknown>) {
  const svc = {
    handleCallback: jest.fn(handleCallback),
    returnToFromState: (state: string | undefined): OAuthReturnTo => {
      if (!state) return 'workforce';
      try { return verifyOAuthState(SECRET, state).returnTo ?? 'workforce'; } catch { return 'workforce'; }
    },
  };
  const config = { get: (k: string) => (k === 'app.frontendUrl' ? FRONTEND : undefined) };
  return { controller: new CalendarIntegrationController(svc as never, config as never), svc };
}

describe('Google Calendar OAuth callback redirect', () => {
  const workforceState = signOAuthState(SECRET, 'c1', 'u1', 'google_calendar');
  const calendarState = signOAuthState(SECRET, 'c1', 'u1', 'google_calendar', 'calendar');

  it('connected: Workforce flow lands on /projects/workforce with the outcome', async () => {
    const { controller, svc } = build(async () => undefined);
    const res = await controller.callback({ code: 'abc', state: workforceState } as never);
    expect(res).toEqual({ url: `${FRONTEND}/projects/workforce?calendar=connected`, statusCode: 302 });
    expect(svc.handleCallback).toHaveBeenCalledWith('abc', workforceState);
  });

  it('connected: personal-calendar flow keeps its own page and provider parameter', async () => {
    const { controller } = build(async () => undefined);
    const res = await controller.callback({ code: 'abc', state: calendarState } as never);
    expect(res).toEqual({ url: `${FRONTEND}/projects/my-calendar?calendar=connected&provider=google_calendar`, statusCode: 302 });
  });

  it('declined (access_denied) and failed (other error, missing code or state) report the right outcome and still reach the app', async () => {
    const { controller, svc } = build(async () => undefined);
    expect(await controller.callback({ error: 'access_denied', state: workforceState } as never)).toMatchObject({ url: `${FRONTEND}/projects/workforce?calendar=declined` });
    expect(await controller.callback({ error: 'server_error', state: workforceState } as never)).toMatchObject({ url: `${FRONTEND}/projects/workforce?calendar=failed` });
    expect(await controller.callback({ state: workforceState } as never)).toMatchObject({ url: `${FRONTEND}/projects/workforce?calendar=failed` });
    expect(await controller.callback({ code: 'abc' } as never)).toMatchObject({ url: `${FRONTEND}/projects/workforce?calendar=failed` });
    expect(svc.handleCallback).not.toHaveBeenCalled();
  });

  it('a callback that throws (bad or tampered state, exchange failure) redirects with failed and no leakage of the error', async () => {
    const { controller } = build(async () => { throw new Error('Invalid OAuth state signature'); });
    const res = (await controller.callback({ code: 'abc', state: workforceState } as never)) as { url: string };
    expect(res.url).toBe(`${FRONTEND}/projects/workforce?calendar=failed`);
    expect(res.url).not.toContain('Invalid');
  });

  it('a tampered state falls back to the Workforce page (never an open redirect or another host)', async () => {
    const { controller } = build(async () => undefined);
    const res = (await controller.callback({ code: 'abc', state: 'x.y' } as never)) as { url: string };
    expect(res.url.startsWith(`${FRONTEND}/projects/`)).toBe(true);
  });
});
