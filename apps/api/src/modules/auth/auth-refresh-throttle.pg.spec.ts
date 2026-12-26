/**
 * HTTP behaviour of POST /auth/refresh: the rate limit and cookie validation together, on real PostgreSQL.
 * DISPOSABLE DATABASE ONLY. Skipped unless INVITE_PG_URL (runtime role app_user) and INVITE_PG_ADMIN_URL
 * (owner role) are set, and the database name contains "scratch" or "test".
 * Uses the REAL AuthController, AuthService, DatabaseService and ThrottlerGuard. Synthetic data only.
 */
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { createHash, randomBytes, randomUUID } from 'crypto';
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

const RT = process.env.INVITE_PG_URL; const ADM = process.env.INVITE_PG_ADMIN_URL;
const ok = !!RT && !!ADM && /scratch|test/.test(new URL(RT).pathname);
const d = ok ? describe : describe.skip;

d('POST /auth/refresh: rate limit and cookie validation', () => {
  let rt: ReturnType<typeof postgres>; let adm: ReturnType<typeof postgres>;
  let app: INestApplication; let base: string;
  const company = randomUUID();
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  const newSession = async (expired = false) => {
    const user = randomUUID(); const token = randomBytes(48).toString('hex');
    await adm`INSERT INTO users (id, company_id, email, first_name, last_name, company_role, is_active)
      VALUES (${user}, ${company}, ${`rl-${user}@x.test`}, 'R', 'L', 'super_admin', true)`;
    await adm`INSERT INTO refresh_tokens (user_id, company_id, token_hash, expires_at)
      VALUES (${user}, ${company}, ${sha(token)}, ${new Date(Date.now() + (expired ? -60_000 : 3_600_000)).toISOString()})`;
    return { user, token };
  };

  // The address is what Express derives behind one trusted proxy (main.ts), so each test gets its own bucket.
  const call = async (path: string, forwardedFor: string, token?: string, body: object = {}) => {
    const res = await fetch(`${base}/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': forwardedFor, ...(token ? { cookie: `eos_refresh_token=${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const next = /eos_refresh_token=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1];
    return { status: res.status, next, setCookie: res.headers.get('set-cookie') };
  };

  beforeAll(async () => {
    rt = postgres(RT!, { max: 4, onnotice: () => {}, transform: postgres.camel, types: { bigint: int8AsNumber } });
    adm = postgres(ADM!, { max: 2, onnotice: () => {}, transform: postgres.camel });
    await adm`INSERT INTO companies (id, name, slug) VALUES (${company}, ${`rl-${company}`}, ${`rl-${company}`})`;
    const moduleRef = await Test.createTestingModule({
      // Same bucket as app.module.ts.
      imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }])],
      controllers: [AuthController],
      providers: [
        AuthService,
        { provide: DatabaseService, useValue: new DatabaseService(rt as never) },
        { provide: JwtService, useValue: new JwtService({}) },
        { provide: ConfigService, useValue: { get: (k: string) => (({ 'jwt.accessSecret': 'test-only', 'jwt.accessExpiresIn': '15m', 'jwt.refreshExpiresIn': '30d' }) as Record<string, string>)[k] } },
        { provide: EmailService, useValue: {} },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    nest.set('trust proxy', 1); // as main.ts
    nest.use(cookieParser());
    await nest.listen(0, '127.0.0.1');
    app = nest; base = `http://127.0.0.1:${(nest.getHttpServer().address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await app?.close();
    if (adm) {
      await adm`DELETE FROM refresh_tokens WHERE company_id = ${company}`;
      await adm`DELETE FROM users WHERE company_id = ${company}`;
      await adm`DELETE FROM companies WHERE id = ${company}`;
    }
    await rt?.end(); await adm?.end();
  });

  it('allows 60 renewals a minute, refuses the 61st, and the refusal does not consume the session', async () => {
    let { token, user } = await newSession();
    for (let i = 0; i < 60; i++) {
      const r = await call('refresh', '198.51.100.1', token);
      expect(r.status).toBe(200);
      token = r.next!;
    }
    const refused = await call('refresh', '198.51.100.1', token);
    expect(refused.status).toBe(429);
    expect(refused.setCookie).toBeNull();
    const [row] = await adm`SELECT revoked_at FROM refresh_tokens WHERE user_id = ${user} AND token_hash = ${sha(token)}`;
    expect(row.revokedAt).toBeNull();
  }, 30_000);

  it('rejects a missing, unknown, expired or already used cookie', async () => {
    const ip = '198.51.100.2';
    expect((await call('refresh', ip)).status).toBe(401);
    expect((await call('refresh', ip, randomBytes(48).toString('hex'))).status).toBe(401);
    expect((await call('refresh', ip, (await newSession(true)).token)).status).toBe(401);
    const { token } = await newSession();
    expect((await call('refresh', ip, token)).status).toBe(200);
    expect((await call('refresh', ip, token)).status).toBe(401);
  });

  it('counts rejected cookies against the same limit', async () => {
    const ip = '198.51.100.3';
    for (let i = 0; i < 60; i++) expect((await call('refresh', ip, randomBytes(8).toString('hex'))).status).toBe(401);
    expect((await call('refresh', ip, (await newSession()).token)).status).toBe(429);
  }, 30_000);

  it('is shared by every user behind one address, and separate between addresses', async () => {
    const sessions = await Promise.all(Array.from({ length: 12 }, () => newSession()));
    for (let round = 0; round < 5; round++) {
      for (const s of sessions) {
        const r = await call('refresh', '198.51.100.4', s.token);
        expect(r.status).toBe(200);
        s.token = r.next!;
      }
    }
    expect((await call('refresh', '198.51.100.4', sessions[0].token)).status).toBe(429);
    expect((await call('refresh', '198.51.100.5', sessions[1].token)).status).toBe(200);
  }, 30_000);

  it('a client cannot get a new bucket by prefixing its own X-Forwarded-For entry', async () => {
    for (let i = 0; i < 60; i++) await call('refresh', `10.0.0.${i}, 198.51.100.6`);
    expect((await call('refresh', '10.9.9.9, 198.51.100.6')).status).toBe(429);
  }, 30_000);

  it('login stays at 10 a minute', async () => {
    const body = { email: `nobody-${company}@x.test`, password: 'not-a-real-password' };
    for (let i = 0; i < 10; i++) expect((await call('login', '198.51.100.7', undefined, body)).status).toBe(401);
    expect((await call('login', '198.51.100.7', undefined, body)).status).toBe(429);
  }, 30_000);
});
