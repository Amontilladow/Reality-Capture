import { isOAuthAuthRejection } from './oauth-auth-rejection';
import { HttpRequestError } from '../http/request-json';

const httpError = (status: number, data?: unknown) =>
  new HttpRequestError(status, 'https://login.example.com/token', data === undefined ? '' : JSON.stringify(data));

describe('isOAuthAuthRejection', () => {
  it.each([
    ['token endpoint 400 invalid_grant (revoked refresh token)', httpError(400, { error: 'invalid_grant', error_description: 'AADSTS70000' })],
    ['token endpoint 400 interaction_required', httpError(400, { error: 'interaction_required' })],
    ['API 401 with a bad access token', httpError(401)],
    ['IMAP EAUTH', Object.assign(new Error('Invalid credentials'), { code: 'EAUTH' })],
    ['IMAP authenticationFailed', Object.assign(new Error('auth'), { authenticationFailed: true })],
    ['thrown invalid_grant sentinel', new Error('invalid_grant')],
  ])('needs reconnect: %s', (_label, e) => {
    expect(isOAuthAuthRejection(e)).toBe(true);
  });

  it.each([
    ['provider 503', httpError(503, { error: 'temporarily_unavailable' })],
    ['provider 500', httpError(500)],
    ['rate limited 429', httpError(429)],
    ['other 400 (bad request we sent)', httpError(400, { error: 'invalid_request' })],
    ['timeout', Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' })],
    ['network down', Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })],
    ['null', null],
    ['an unrelated object shaped like an old axios error', Object.assign(new Error('x'), { response: { status: 401 } })],
  ])('transient, not a reconnect: %s', (_label, e) => {
    expect(isOAuthAuthRejection(e)).toBe(false);
  });
});
