import { MicrosoftIdentity, emailFromIdToken } from './microsoft-identity';
import { isOAuthAuthRejection } from '../net/oauth-auth-rejection';

const cfg = { tenant: 'organizations', clientId: 'cid', clientSecret: 'secret', redirectUri: 'https://app.example/cb', scopes: 'offline_access Mail.Send', prompt: 'consent' as const };

function idToken(claims: object): string {
  return ['h', Buffer.from(JSON.stringify(claims)).toString('base64url'), 's'].join('.');
}

describe('MicrosoftIdentity', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('builds the authorize URL from the feature config', () => {
    const url = new URL(new MicrosoftIdentity(cfg).authorizeUrl('st'));
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'cid', redirect_uri: 'https://app.example/cb', response_type: 'code', response_mode: 'query',
      scope: 'offline_access Mail.Send', prompt: 'consent', state: 'st',
    });
  });

  it('posts a form-encoded code exchange to the token endpoint', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'a', expires_in: 3600, scope: 's' }), { status: 200 }));
    global.fetch = fetchMock;
    const res = await new MicrosoftIdentity(cfg).exchangeCode('the-code');
    expect(res.access_token).toBe('a');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://login.microsoftonline.com/organizations/oauth2/v2.0/token');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
      client_id: 'cid', client_secret: 'secret', scope: 'offline_access Mail.Send',
      grant_type: 'authorization_code', code: 'the-code', redirect_uri: 'https://app.example/cb',
    });
  });

  it('surfaces a dead refresh token so callers ask the user to reconnect', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    const err = await new MicrosoftIdentity(cfg).refresh('old').catch((e: unknown) => e);
    expect(isOAuthAuthRejection(err)).toBe(true);
  });

  it('treats a provider outage as transient', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('busy', { status: 503 }));
    const err = await new MicrosoftIdentity(cfg).refresh('old').catch((e: unknown) => e);
    expect(isOAuthAuthRejection(err)).toBe(false);
  });

  it('reads the email from the ID token, falling back to preferred_username', () => {
    expect(emailFromIdToken(idToken({ email: 'a@b.test' }))).toBe('a@b.test');
    expect(emailFromIdToken(idToken({ preferred_username: 'c@d.test' }))).toBe('c@d.test');
    expect(() => emailFromIdToken(idToken({}))).toThrow(/email claim/);
    expect(() => emailFromIdToken('nope')).toThrow(/Malformed/);
  });
});
