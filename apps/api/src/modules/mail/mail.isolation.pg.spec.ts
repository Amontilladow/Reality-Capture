/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles and loosely typed HTTP/DB rows */
import { CanActivate, ExecutionContext, INestApplication, Injectable, Module, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'net';
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';
import { CredentialEncryptionService } from '../../common/crypto/credential-encryption.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { MailController, MailEnabledGuard } from './mail.controller';
import { MailAccountsService } from './mail-accounts.service';
import { MailService } from './mail.service';
import { MailMicrosoftClient } from './mail-microsoft.client';

// ════════════════════════════════════════════════════════════════════════════════════════════
// Mail Centre cross-user isolation, against a REAL Postgres (RLS as the app_user role), real HTTP,
// the real controller/service/store/encryption. Faked: the Microsoft Graph HTTP service (it answers
// with the bearer token it was called with, so a response reveals WHICH mailbox was read) and the
// Microsoft token endpoint. The authentication guard is a test double that trusts two headers;
// the real JwtAuthGuard is covered by the repository's authorization matrix, not here.
//
// SAFETY: runs only when MAIL_PG_URL (app_user) and MAIL_PG_ADMIN_URL (superuser, used to seed and
// inspect) are set, both on localhost, database name containing "scratch" or "test".
// ════════════════════════════════════════════════════════════════════════════════════════════

const APP_URL = process.env.MAIL_PG_URL;
const ADMIN_URL = process.env.MAIL_PG_ADMIN_URL;
const enabled = !!APP_URL && !!ADMIN_URL;
const d = enabled ? describe : describe.skip;

function assertDisposable(url: string) {
  const u = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(u.hostname) || !/(scratch|test)/.test(u.pathname)) {
    throw new Error('Refusing to run: the database must be local and named *scratch* or *test*.');
  }
}

const CO_A = '11111111-1111-4111-8111-111111111111';
const CO_B = '22222222-2222-4222-8222-222222222222';
const U_A1 = 'a0000000-0000-4000-8000-000000000001'; // engineer A
const U_A2 = 'a0000000-0000-4000-8000-000000000002'; // engineer B, same company
const U_CA = 'a0000000-0000-4000-8000-000000000003'; // company admin, same company
const U_B1 = 'b0000000-0000-4000-8000-000000000001'; // other company
const U_PENDING = 'a0000000-0000-4000-8000-000000000009';
const ROLES: Record<string, string> = { [U_CA]: 'company_admin' };

const graphCalls: Array<{ token: string; method: string; url: string }> = [];

// Graph calls are answered here; every other fetch (the test's own HTTP
// requests to the app under test) goes to the real network stack.
const realFetch = global.fetch;
const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
function fakeGraph(url: string, init: RequestInit = {}): Response {
  const token = String((init.headers as Record<string, string>)?.Authorization).replace('Bearer ', '');
  const method = (init.method ?? 'GET').toLowerCase();
  graphCalls.push({ token, method, url });
  if (method !== 'get') return json({ id: 'draft-1' });
  if (/\/me\/mailFolders\?/.test(url)) return json({ value: [{ id: 'f1', displayName: 'Inbox', unreadItemCount: 1, totalItemCount: 2 }] });
  if (/\/me\/mailFolders\/[a-z]+\?/.test(url)) return json({ id: 'f1' });
  if (/\/attachments\//.test(url)) return json({ name: 'a.txt', contentType: 'text/plain', contentBytes: Buffer.from(`secret-of:${token}`).toString('base64') });
  if (/\/messages\?/.test(url)) return json({ value: [{ id: `m-${token}`, subject: `mailbox-of:${token}`, receivedDateTime: '2026-01-01T00:00:00Z', isRead: false }] });
  if (/\/me\/messages\//.test(url)) return json({ id: 'm1', subject: `mailbox-of:${token}`, body: { contentType: 'text', content: `body-of:${token}` }, attachments: [] });
  return json({});
}
const fetchSpy = jest.fn((input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return url.startsWith('https://graph.microsoft.com/') ? Promise.resolve(fakeGraph(url, init)) : realFetch(input, init);
});

const refreshed = { accessToken: 'new-access', refreshToken: 'new-refresh', expiresAt: new Date(Date.now() + 3600_000).toISOString(), scopes: 'Mail.ReadWrite' };
const fakeMs = { refresh: jest.fn(async () => refreshed), buildAuthorizeUrl: jest.fn(() => 'https://login.example/authorize'), exchangeCode: jest.fn() };

const cfg: Record<string, unknown> = { 'mail.enabled': true, 'jwt.accessSecret': 'test-only-secret', 'app.frontendUrl': 'https://m4os.test', 'app.credentialEncryptionKey': 'a-test-encryption-key-of-32-chars-minimum!!' };
const fakeConfig = { get: (k: string) => cfg[k] };

@Injectable()
class TestAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const id = req.headers['x-test-user'];
    if (!id) throw new UnauthorizedException();
    req.user = { id, companyId: req.headers['x-test-company'], companyRole: ROLES[id as string] ?? 'civil_engineer', pendingApproval: id === U_PENDING };
    return true;
  }
}

d('Mail Centre isolation (real Postgres, real HTTP)', () => {
  let app: INestApplication;
  let base: string;
  let admin: postgres.Sql;
  let sqlApp: postgres.Sql;
  let accounts: MailAccountsService;
  let enc: CredentialEncryptionService;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    global.fetch = fetchSpy as typeof fetch;
    assertDisposable(APP_URL!); assertDisposable(ADMIN_URL!);
    admin = postgres(ADMIN_URL!, { max: 2 });
    sqlApp = postgres(APP_URL!, { max: 6, transform: postgres.camel, types: { bigint: int8AsNumber } });
    const db = new DatabaseService(sqlApp as any);
    enc = new CredentialEncryptionService(fakeConfig as any);
    accounts = new MailAccountsService(db, enc);

    @Module({
      controllers: [MailController],
      providers: [
        { provide: ConfigService, useValue: fakeConfig },
        { provide: DatabaseService, useValue: db },
        { provide: CredentialEncryptionService, useValue: enc },
        { provide: MailMicrosoftClient, useValue: fakeMs },
        MailAccountsService, MailService, MailEnabledGuard, TestAuthGuard,
        { provide: APP_GUARD, useClass: TestAuthGuard },
      ],
    })
    class TestModule {}

    const mod = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.setGlobalPrefix('api/v1');
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
  });

  beforeEach(async () => {
    graphCalls.length = 0; fakeMs.refresh.mockClear();
    cfg['mail.enabled'] = true;
    await admin`TRUNCATE companies CASCADE`;
    await admin`INSERT INTO companies (id,name,slug) VALUES (${CO_A},'Scratch A','scratch-a'),(${CO_B},'Scratch B','scratch-b')`;
    for (const [id, co, em, role] of [
      [U_A1, CO_A, 'a1@a.test', 'civil_engineer'], [U_A2, CO_A, 'a2@a.test', 'civil_engineer'], [U_CA, CO_A, 'ca@a.test', 'company_admin'],
      [U_B1, CO_B, 'b1@b.test', 'civil_engineer'], [U_PENDING, CO_A, 'p@a.test', 'civil_engineer'],
    ]) await admin`INSERT INTO users (id,company_id,email,first_name,last_name,company_role) VALUES (${id},${co},${em},'T','U',${role})`;
    const future = new Date(Date.now() + 3600_000).toISOString();
    ids.a1 = await accounts.create(CO_A, U_A1, { provider: 'microsoft', email: 'a1@a.test', secret: 'tokenA1', refreshToken: 'refreshA1', tokenExpiresAt: future });
    ids.a2 = await accounts.create(CO_A, U_A2, { provider: 'microsoft', email: 'a2@a.test', secret: 'tokenA2', refreshToken: 'refreshA2', tokenExpiresAt: future });
    ids.b1 = await accounts.create(CO_B, U_B1, { provider: 'microsoft', email: 'b1@b.test', secret: 'tokenB1', refreshToken: 'refreshB1', tokenExpiresAt: future });
    ids.imap = await accounts.create(CO_A, U_A1, { provider: 'imap', email: 'a1@gmail.test', secret: 'imap-password-A1', config: { imapHost: 'imap.example.com', imapPort: 993, smtpHost: 'smtp.example.com', smtpPort: 465, username: 'a1@gmail.test' } });
  });

  afterAll(async () => { global.fetch = realFetch; await app?.close(); await admin?.end(); await sqlApp?.end(); });

  const as = (user: string, company: string) => ({ 'x-test-user': user, 'x-test-company': company });
  const A1 = as(U_A1, CO_A), A2 = as(U_A2, CO_A), CA = as(U_CA, CO_A), B1 = as(U_B1, CO_B);
  const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
    fetch(`${base}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });

  // The full surface that takes an account id.
  const routes = (a: string) => [
    ['GET', `/mail/accounts/${a}/folders`], ['GET', `/mail/accounts/${a}/messages?folderId=f1`],
    ['GET', `/mail/accounts/${a}/messages/m1`], ['GET', `/mail/accounts/${a}/messages/m1/attachments/at1`],
    ['PATCH', `/mail/accounts/${a}/messages/m1`, { isRead: true }], ['POST', `/mail/accounts/${a}/messages/m1/archive`],
    ['DELETE', `/mail/accounts/${a}/messages/m1`], ['DELETE', `/mail/accounts/${a}`],
  ] as Array<[string, string, unknown?]>;

  it('owner reads their own mailbox and only their own token is used', async () => {
    const r = await call('GET', `/mail/accounts/${ids.a1}/messages?folderId=f1`, A1);
    expect(r.status).toBe(200);
    expect(JSON.stringify(await r.json())).toContain('mailbox-of:tokenA1');
    expect(graphCalls.length).toBeGreaterThan(0);
    expect(new Set(graphCalls.map((c) => c.token))).toEqual(new Set(['tokenA1']));
  });

  it('lists only the caller\'s own accounts, with no secret fields', async () => {
    const r = await call('GET', '/mail/accounts', A1);
    const body = JSON.stringify(await r.json());
    expect(body).toContain('a1@a.test'); expect(body).toContain('a1@gmail.test');
    expect(body).not.toContain('a2@a.test'); expect(body).not.toContain('b1@b.test');
    expect(body).not.toMatch(/token|secret|ciphertext|password|refresh/i);
  });

  it.each([
    ['another engineer in the same company', A2],
    ['a company admin of the same company', CA],
    ['a user in another company', B1],
  ])('%s gets 404 on every route of someone else\'s account and nothing reaches the provider', async (_n, who) => {
    for (const [method, path, body] of routes(ids.a1)) {
      const r = await call(method, path, who as any, body);
      expect([method, path, r.status]).toEqual([method, path, 404]);
    }
    expect(graphCalls).toHaveLength(0);
    // and the account survived the DELETE attempt
    const [{ n }] = await admin`SELECT count(*)::int AS n FROM mail_accounts WHERE id = ${ids.a1}`;
    expect(n).toBe(1);
  });

  it('send and draft with another user\'s account id are 404 and send nothing', async () => {
    for (const p of ['send', 'drafts']) {
      const fd = new FormData();
      fd.set('payload', JSON.stringify({ to: ['x@example.com'], subject: 's', bodyText: 'b' }));
      const r = await fetch(`${base}/mail/accounts/${ids.a1}/${p}`, { method: 'POST', headers: A2, body: fd });
      expect(r.status).toBe(404);
    }
    expect(graphCalls).toHaveLength(0);
  });

  it('send as owner reaches the provider with only the owner\'s token', async () => {
    const fd = new FormData();
    fd.set('payload', JSON.stringify({ to: ['x@example.com'], subject: 'hello', bodyText: 'b' }));
    fd.append('attachments', new Blob(['file-bytes']), 'f.txt');
    const r = await fetch(`${base}/mail/accounts/${ids.a1}/send`, { method: 'POST', headers: A1, body: fd });
    expect(r.status).toBe(201);
    expect(graphCalls.some((c) => c.url.endsWith('/send'))).toBe(true);
    expect(new Set(graphCalls.map((c) => c.token))).toEqual(new Set(['tokenA1']));
  });

  it('malformed or hostile account ids are 404, not 500, and never reach SQL as anything but a parameter', async () => {
    for (const bad of ['not-a-uuid', '..%2F..%2Fetc', "1'%20OR%20'1'='1", '00000000-0000-0000-0000-000000000000']) {
      const r = await call('GET', `/mail/accounts/${bad}/folders`, A1);
      expect([bad, r.status]).toEqual([bad, 404]);
    }
  });

  it('unauthenticated requests are rejected', async () => {
    expect((await call('GET', '/mail/accounts', {})).status).toBe(401);
    expect((await call('GET', `/mail/accounts/${ids.a1}/folders`, {})).status).toBe(401);
  });

  it('a user awaiting approval is refused', async () => {
    expect((await call('GET', '/mail/accounts', as(U_PENDING, CO_A))).status).toBe(403);
  });

  it('every route is 404 while the feature flag is off', async () => {
    cfg['mail.enabled'] = false;
    expect((await call('GET', '/mail/accounts', A1)).status).toBe(404);
    expect((await call('GET', `/mail/accounts/${ids.a1}/folders`, A1)).status).toBe(404);
    expect((await call('GET', '/mail/microsoft/callback?code=x&state=y', {})).status).toBe(404);
  });

  it('a pagination cursor that is not a Graph URL is refused before any call (token cannot be sent elsewhere)', async () => {
    const r = await call('GET', `/mail/accounts/${ids.a1}/messages?folderId=f1&cursor=${encodeURIComponent('https://attacker.example/steal')}`, A1);
    expect(r.status).toBe(400);
    expect(graphCalls).toHaveLength(0);
  });

  it('attachments download with forcing headers', async () => {
    const r = await call('GET', `/mail/accounts/${ids.a1}/messages/m1/attachments/at1`, A1);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await r.text()).toBe('secret-of:tokenA1');
  });

  it('tokens and passwords are encrypted at rest (SQL alone does not reveal them)', async () => {
    const rows = await admin`SELECT secret_ciphertext, refresh_ciphertext, config::text AS config FROM mail_accounts`;
    const dump = JSON.stringify(rows);
    for (const secret of ['tokenA1', 'tokenA2', 'tokenB1', 'refreshA1', 'imap-password-A1']) expect(dump).not.toContain(secret);
    expect((await accounts.getOwned(CO_A, U_A1, ids.a1)).secret).toBe('tokenA1');
  });

  it('row-level security: another company\'s tenant context sees none of these rows, nor does an empty context', async () => {
    const asTenant = (co: string | null) => sqlApp.begin(async (tx: any) => {
      if (co) await tx`SELECT set_config('app.current_company_id', ${co}, true)`;
      return tx`SELECT id FROM mail_accounts`;
    });
    expect((await asTenant(CO_B)).map((r: any) => r.id)).toEqual([ids.b1]);
    expect((await asTenant(CO_A)).length).toBe(3);
    // No tenant context at all: the query either errors or returns nothing, never rows.
    const none = await asTenant(null).then((r: any) => r.length, () => 0);
    expect(none).toBe(0);
  });

  it('the service refuses to hand out another user\'s account even inside the right company', async () => {
    await expect(accounts.getOwned(CO_A, U_A2, ids.a1)).rejects.toMatchObject({ status: 404 });
    await expect(accounts.getOwned(CO_B, U_B1, ids.a1)).rejects.toMatchObject({ status: 404 });
    expect(await accounts.remove(CO_A, U_A2, ids.a1)).toBe(false);
  });

  it('an expired access token is refreshed, the rotated refresh token is persisted, and the call uses the new token', async () => {
    await admin`UPDATE mail_accounts SET token_expires_at = NOW() - interval '1 minute' WHERE id = ${ids.a1}`;
    const r = await call('GET', `/mail/accounts/${ids.a1}/folders`, A1);
    expect(r.status).toBe(200);
    expect(fakeMs.refresh).toHaveBeenCalledWith('refreshA1');
    expect(new Set(graphCalls.map((c) => c.token))).toEqual(new Set(['new-access']));
    const stored = await accounts.getOwned(CO_A, U_A1, ids.a1);
    expect(stored.secret).toBe('new-access'); expect(stored.refreshToken).toBe('new-refresh');
  });

  it('a revoked grant is reported as needing reconnection (409), never 401, and is recorded', async () => {
    await admin`UPDATE mail_accounts SET token_expires_at = NOW() - interval '1 minute' WHERE id = ${ids.a1}`;
    fakeMs.refresh.mockRejectedValueOnce(new Error('invalid_grant'));
    const r = await call('GET', `/mail/accounts/${ids.a1}/folders`, A1);
    expect(r.status).toBe(409);
    expect(JSON.stringify(await r.json())).toContain('MAIL_AUTHORIZATION_REQUIRED');
    const list = JSON.stringify(await (await call('GET', '/mail/accounts', A1)).json());
    expect(list).toContain('authorization_required');
  });

  it('disconnecting deletes the credentials, and the account is then unreachable', async () => {
    expect((await call('DELETE', `/mail/accounts/${ids.a1}`, A1)).status).toBe(200);
    expect((await call('GET', `/mail/accounts/${ids.a1}/folders`, A1)).status).toBe(404);
    const [{ n }] = await admin`SELECT count(*)::int AS n FROM mail_accounts WHERE id = ${ids.a1}`;
    expect(n).toBe(0);
    // other users' accounts are unaffected
    expect((await call('GET', `/mail/accounts/${ids.a2}/folders`, A2)).status).toBe(200);
  });

  it('only the OAuth callback is public', () => {
    const reflector = new Reflector();
    const proto = MailController.prototype as any;
    const publicRoutes = Object.getOwnPropertyNames(proto).filter((n) => n !== 'constructor' && reflector.get(IS_PUBLIC_KEY, proto[n]));
    expect(publicRoutes).toEqual(['callback']);
  });
});
