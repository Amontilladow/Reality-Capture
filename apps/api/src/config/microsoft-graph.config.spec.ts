import microsoftGraphConfig from './microsoft-graph.config';

describe('microsoft graph config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const vars = ['MICROSOFT_OAUTH_CLIENT_ID', 'MICROSOFT_OAUTH_CLIENT_SECRET', 'MICROSOFT_OAUTH_TENANT', 'MICROSOFT_OAUTH_REDIRECT_URI', 'MICROSOFT_CALENDAR_REDIRECT_URI'];

  it('defaults to work/school accounts only (never "common") and leaves calendar off', () => {
    for (const v of vars) delete process.env[v];
    expect(microsoftGraphConfig()).toEqual({ clientId: '', clientSecret: '', tenant: 'organizations', redirectUri: '', calendarRedirectUri: '' });
  });

  it('reads the app registration and both redirect URIs', () => {
    Object.assign(process.env, {
      MICROSOFT_OAUTH_CLIENT_ID: 'cid', MICROSOFT_OAUTH_CLIENT_SECRET: 'sec', MICROSOFT_OAUTH_TENANT: 'tenant-guid',
      MICROSOFT_OAUTH_REDIRECT_URI: 'https://api/outlook/callback', MICROSOFT_CALENDAR_REDIRECT_URI: 'https://api/calendar/callback',
    });
    expect(microsoftGraphConfig()).toEqual({
      clientId: 'cid', clientSecret: 'sec', tenant: 'tenant-guid', redirectUri: 'https://api/outlook/callback', calendarRedirectUri: 'https://api/calendar/callback',
    });
  });
});
