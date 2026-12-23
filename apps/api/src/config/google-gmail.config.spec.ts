import gmailConfig from './google-gmail.config';

describe('gmail config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('is empty by default and ignores the calendar OAuth client', () => {
    for (const v of ['GMAIL_OAUTH_CLIENT_ID', 'GMAIL_OAUTH_CLIENT_SECRET', 'GMAIL_OAUTH_REDIRECT_URI']) delete process.env[v];
    process.env.GOOGLE_OAUTH_CLIENT_ID = 'calendar-client';
    expect(gmailConfig()).toEqual({ clientId: '', clientSecret: '', redirectUri: '' });
  });

  it('reads its own GMAIL_OAUTH_* variables', () => {
    Object.assign(process.env, { GMAIL_OAUTH_CLIENT_ID: 'cid', GMAIL_OAUTH_CLIENT_SECRET: 'sec', GMAIL_OAUTH_REDIRECT_URI: 'https://api/gmail/callback' });
    expect(gmailConfig()).toEqual({ clientId: 'cid', clientSecret: 'sec', redirectUri: 'https://api/gmail/callback' });
  });
});
