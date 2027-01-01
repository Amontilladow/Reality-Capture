import { createHmac } from 'crypto';
import { execFileSync } from 'child_process';
import { client, PASSWORD, PROJECT_A, signIn } from './client';

// The assembled application over HTTP with its own JwtAuthGuard and JwtStrategy: tokens here are the ones
// /auth/login really issued, or deliberately damaged copies of them.
const documents = `/projects/${PROJECT_A}/documents`;

function resign(token: string, change: Record<string, unknown>, secret: string): string {
  const [header, payload] = token.split('.');
  const claims = { ...JSON.parse(Buffer.from(payload, 'base64url').toString()), ...change };
  const unsigned = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);

describe('sign-in', () => {
  it('refuses a wrong password and an unknown address in the same words', async () => {
    const call = client();
    const wrong = await call('POST', '/auth/login', { body: { email: 'admin@a.test', password: 'Wrong-Pass-1' } });
    const unknown = await call('POST', '/auth/login', { body: { email: 'nobody@a.test', password: PASSWORD } });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body!.error!.message).toBe(unknown.body!.error!.message);
  });

  it('refuses a malformed request with 400', async () => {
    expect((await client()('POST', '/auth/login', { body: { email: 'not-an-email', password: PASSWORD } })).status).toBe(400);
  });

  it('never returns the password hash, and keeps the refresh cookie away from scripts', async () => {
    const res = await client()('POST', '/auth/login', { body: { email: 'admin@a.test', password: PASSWORD } });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|password_hash/);
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly/i);
  });

  it('limits repeated attempts from one address', async () => {
    const call = client();
    const statuses: number[] = [];
    // A new address each time, so that the limit on one address does not answer first.
    for (let i = 0; i < 11; i++) statuses.push((await call('POST', '/auth/login', { body: { email: `flood${i}@a.test`, password: 'Wrong-Pass-1' } })).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
  });
});

describe('repeated guesses at one address from many machines', () => {
  const guess = (email: string, password = 'Wrong-Pass-1') => client()('POST', '/auth/login', { body: { email, password } });
  const statuses = async (email: string, times: number) => {
    const seen: number[] = [];
    for (let i = 0; i < times; i++) seen.push((await guess(email)).status);
    return seen;
  };

  it('locks the address after three, even for the right password, and does the same for an unknown one', async () => {
    // An account no other suite signs in to: it stays locked for the rest of the run.
    expect(await statuses('guessed@a.test', 3)).toEqual(Array(3).fill(401));
    const locked = await guess('GUESSED@a.test', PASSWORD);
    expect(locked.status).toBe(429);
    await statuses('nobody-locked@a.test', 3);
    const unknown = await guess('nobody-locked@a.test');
    expect(unknown.status).toBe(429);
    expect(unknown.body!.error!.message).toBe(locked.body!.error!.message);
  });

  it('starts counting again after a successful sign-in', async () => {
    await statuses('office@a.test', 2);
    expect((await guess('office@a.test', PASSWORD)).status).toBe(200);
    expect(await statuses('office@a.test', 2)).toEqual(Array(2).fill(401));
    expect((await guess('office@a.test', PASSWORD)).status).toBe(200);
  });
});

describe('access tokens', () => {
  let session: Awaited<ReturnType<typeof signIn>>;
  beforeAll(async () => { session = await signIn('admin@a.test'); });
  const status = async (token?: string) => (await session.call('GET', documents, { token })).status;

  it('accepts the token that sign-in issued', async () => { expect(await status(session.token)).toBe(200); });
  it('refuses a request with no token', async () => { expect(await status()).toBe(401); });
  it('refuses text that is not a token', async () => { expect(await status('not.a.token')).toBe(401); });

  it('refuses an expired token, and accepts the same token re-signed with a valid expiry', async () => {
    const secret = process.env.STACK_JWT_SECRET!;
    expect(await status(resign(session.token, { exp: now() - 60 }, secret))).toBe(401);
    expect(await status(resign(session.token, { exp: now() + 60 }, secret))).toBe(200);
  });

  it('refuses a token signed with another key', async () => {
    expect(await status(resign(session.token, {}, 'an-attackers-own-signing-key-0123456789'))).toBe(401);
  });

  it('refuses an unsigned (alg none) token', async () => {
    const [, payload] = session.token.split('.');
    expect(await status(`${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload}.`)).toBe(401);
  });
});

describe('sessions', () => {
  it('renews with the refresh token, and stops renewing after sign-out', async () => {
    const { call, token, refreshToken } = await signIn('member@a.test');
    const renewed = await call('POST', '/auth/refresh', { body: { refreshToken } });
    expect(renewed.status).toBe(200);
    const next = renewed.body!.data.tokens as { accessToken: string; refreshToken: string };
    expect((await call('GET', documents, { token: next.accessToken })).status).toBe(200);

    expect((await call('POST', '/auth/logout', { token, body: { refreshToken: next.refreshToken } })).status).toBe(204);
    expect((await call('POST', '/auth/refresh', { body: { refreshToken: next.refreshToken } })).status).toBe(401);
  });

  it('ends every session of the account when a used token comes back later', async () => {
    const first = await signIn('member@a.test');
    const other = await signIn('member@a.test');
    const renew = (refreshToken: string) => first.call('POST', '/auth/refresh', { body: { refreshToken } });
    const renewed = await renew(first.refreshToken);
    const next = (renewed.body!.data.tokens as { refreshToken: string }).refreshToken;

    // Straight away: two tabs racing. Refused, nothing else happens.
    expect((await renew(first.refreshToken)).status).toBe(401);
    // The stack's database is the local one; age the exchange instead of waiting a minute.
    const url = new URL(process.env.STACK_PG_ADMIN_URL!);
    url.pathname = '/m4os_stack_test';
    execFileSync('psql', [url.toString(), '-c', "UPDATE refresh_tokens SET revoked_at = revoked_at - INTERVAL '2 minutes' WHERE token_hash LIKE 'rotated:%'"]);

    expect((await renew(first.refreshToken)).status).toBe(401);
    expect((await renew(next)).status).toBe(401);
    expect((await renew(other.refreshToken)).status).toBe(401);
  });
});

it('asks for twelve characters when a password is set, not when one is used to sign in', async () => {
  const reset = (newPassword: string) => client()('POST', '/auth/reset-password', { body: { token: 'no-such-token', newPassword } });
  expect((await reset('Eleven-char')).body!.error!.message).toMatch(/12 characters/);
  expect((await reset('Twelve-chars')).body!.error!.message).not.toMatch(/characters/);
  expect((await client()('POST', '/auth/login', { body: { email: 'nobody-short@a.test', password: 'short1' } })).status).toBe(401);
});
