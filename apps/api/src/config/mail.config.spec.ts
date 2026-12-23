import mailConfig from './mail.config';

describe('mail centre config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const vars = ['MAIL_CENTRE_ENABLED', 'MAIL_MICROSOFT_CLIENT_ID', 'MAIL_MICROSOFT_CLIENT_SECRET', 'MAIL_MICROSOFT_TENANT', 'MAIL_MICROSOFT_REDIRECT_URI'];

  it('is off by default and limited to work/school accounts', () => {
    for (const v of vars) delete process.env[v];
    expect(mailConfig()).toEqual({ enabled: false, microsoft: { clientId: '', clientSecret: '', tenant: 'organizations', redirectUri: '' } });
  });

  it('only the exact string "true" turns the feature on', () => {
    for (const [value, enabled] of [['true', true], ['TRUE', false], ['1', false], ['yes', false]] as const) {
      process.env.MAIL_CENTRE_ENABLED = value;
      expect(mailConfig().enabled).toBe(enabled);
    }
  });

  it('reads its own Entra app registration, independent of the send-only integration', () => {
    Object.assign(process.env, {
      MAIL_MICROSOFT_CLIENT_ID: 'cid', MAIL_MICROSOFT_CLIENT_SECRET: 'sec', MAIL_MICROSOFT_TENANT: 'contoso.onmicrosoft.com',
      MAIL_MICROSOFT_REDIRECT_URI: 'https://api.example/mail/microsoft/callback', MICROSOFT_OAUTH_CLIENT_ID: 'other',
    });
    expect(mailConfig().microsoft).toEqual({ clientId: 'cid', clientSecret: 'sec', tenant: 'contoso.onmicrosoft.com', redirectUri: 'https://api.example/mail/microsoft/callback' });
  });
});
