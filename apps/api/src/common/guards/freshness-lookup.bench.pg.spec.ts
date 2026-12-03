/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles for ExecutionContext and ConfigService */
import * as net from 'net';
import postgres from 'postgres';
import * as fs from 'fs';
import * as path from 'path';
import { SessionFreshnessGuard } from './session-freshness.guard';
import { DatabaseService } from '../../database/database.service';

// Benchmark and failure tests for the single-statement session freshness lookup, against a
// 20-connection pool (the production setting in database.module.ts) with injected network latency.
//
// DISPOSABLE LOCAL DATABASES ONLY. Runs only when AUTHZ_BENCH=1 and both AUTHZ_PG_URL (RLS-subject
// runtime role) and AUTHZ_PG_ADMIN_URL are set to localhost scratch/test databases. It truncates and
// re-seeds synthetic data, so it must never run at the same time as phase2-matrix.pg.spec.ts.
//
//   AUTHZ_BENCH=1 AUTHZ_PG_URL=... AUTHZ_PG_ADMIN_URL=... npx jest src/common/guards/freshness-lookup.bench.pg.spec.ts
const APP_URL = process.env.AUTHZ_PG_URL;
const ADMIN_URL = process.env.AUTHZ_PG_ADMIN_URL;
const enabled = Boolean(process.env.AUTHZ_BENCH === '1' && APP_URL && ADMIN_URL);
const d = enabled ? describe : describe.skip;

function assertDisposable(url: string) {
  const u = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(u.hostname) || !/scratch|test/i.test(u.pathname)) throw new Error('refusing to run: not a local scratch database');
}

// A TCP relay that adds `oneWayMs` of latency in each direction, to emulate a database that is not on loopback.
function delayProxy(targetHost: string, targetPort: number, oneWayMs: number): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const sockets = new Set<net.Socket>();
    const relay = (from: net.Socket, to: net.Socket) => {
      let chain = Promise.resolve();
      from.on('data', (chunk) => {
        const at = Date.now() + oneWayMs;
        chain = chain.then(() => new Promise<void>((r) => setTimeout(() => { if (!to.destroyed) to.write(chunk); r(); }, Math.max(0, at - Date.now()))));
      });
      from.on('close', () => to.destroy()); from.on('error', () => to.destroy());
    };
    const server = net.createServer((client) => {
      const upstream = net.connect(targetPort, targetHost);
      sockets.add(client); sockets.add(upstream);
      client.setNoDelay(true); upstream.setNoDelay(true);
      if (oneWayMs === 0) { client.pipe(upstream); upstream.pipe(client); client.on('error', () => upstream.destroy()); upstream.on('error', () => client.destroy()); }
      else { relay(client, upstream); relay(upstream, client); }
    });
    server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => { sockets.forEach((s) => s.destroy()); server.close(); } }));
  });
}

const pool = (port: number, max = 20) => {
  const u = new URL(APP_URL!);
  return postgres({ host: '127.0.0.1', port, database: u.pathname.slice(1), username: u.username, password: u.password, max, idle_timeout: 30, connect_timeout: 10,
    connection: { statement_timeout: 60_000 }, transform: postgres.camel, onnotice: () => {} });
};

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const U = (n: string) => `a0000000-0000-4000-8000-0000000000${n}`;
const USER_IDS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '0a', '0b', '0c'].map(U);

const pct = (xs: number[], q: number) => { const a = [...xs].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };
const r2 = (n: number) => Math.round(n * 100) / 100;

d('freshness lookup: single statement vs transaction, 20-connection pool', () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    assertDisposable(APP_URL!); assertDisposable(ADMIN_URL!);
    admin = postgres(ADMIN_URL!, { max: 3, onnotice: () => {} });
    await admin.unsafe('TRUNCATE companies CASCADE');
    await admin.unsafe(fs.readFileSync(path.join(__dirname, '../../../test/fixtures/authz-matrix-seed.sql'), 'utf8'));
  });
  afterAll(async () => { await admin?.end(); });

  // The two lookups under comparison. `old` is exactly what withTenant() + SELECT did before this change.
  const oldLookup = (db: DatabaseService, companyId: string, id: string) => db.withTenant(companyId, (sql) => sql`
    SELECT company_role, is_active FROM users WHERE id = ${id} AND company_id = ${companyId}`);
  const newLookup = (db: DatabaseService, companyId: string, id: string) => db.query`
    SELECT u.company_role, u.is_active
    FROM (SELECT set_config('app.current_company_id', ${companyId}, true) AS company_id) ctx
    CROSS JOIN LATERAL (SELECT company_role, is_active FROM users WHERE id = ${id} AND company_id = ctx.company_id::uuid) u`;

  it('correctness: both lookups return the same answer for every seeded user, and nothing for a wrong company', async () => {
    const sql = pool(Number(new URL(APP_URL!).port), 20); const db = new DatabaseService(sql);
    try {
      for (const id of USER_IDS) {
        const o = await oldLookup(db, A, id); const n = await newLookup(db, A, id);
        expect(n.length).toBe(1); expect(n[0].companyRole).toBe(o[0].companyRole); expect(n[0].isActive).toBe(o[0].isActive);
        expect((await newLookup(db, B, id)).length).toBe(0);          // another company's context cannot see the user
      }
      expect((await newLookup(db, A, '00000000-0000-4000-8000-000000000000')).length).toBe(0);
    } finally { await sql.end(); }
  });

  it('no tenant context leaks onto pooled connections after 5,000 lookups (every one of 20 connections inspected)', async () => {
    const sql = pool(Number(new URL(APP_URL!).port), 20); const db = new DatabaseService(sql);
    try {
      await Promise.all(Array.from({ length: 5000 }, (_, i) => newLookup(db, A, USER_IDS[i % USER_IDS.length])));
      const seen = await Promise.all(Array.from({ length: 200 }, () => sql`SELECT pg_backend_pid() AS pid, current_setting('app.current_company_id', true) AS ctx`));
      const pids = new Set(seen.map((r) => r[0].pid));
      expect(pids.size).toBeGreaterThan(1);
      for (const r of seen) expect(['', null]).toContain(r[0].ctx);
    } finally { await sql.end(); }
  }, 120_000);

  it('benchmark: transaction lookup vs single statement, pool of 20, latency 0, 1 and 3 ms round trip', async () => {
    const upstreamPort = Number(new URL(APP_URL!).port);
    const lines: string[] = [];
    for (const rtt of [0, 1, 3]) {
      const proxy = await delayProxy('127.0.0.1', upstreamPort, rtt / 2);
      for (const [name, fn] of [['transaction', oldLookup], ['single', newLookup]] as const) {
        for (const conc of [1, 20, 100, 200]) {
          const sql = pool(proxy.port, 20); const db = new DatabaseService(sql);
          try {
            const total = conc === 1 ? 150 : Math.max(600, conc * 6);
            for (let i = 0; i < 30; i++) await fn(db, A, USER_IDS[i % 12]); // warm-up (prepared statements, connections)
            const lat: number[] = []; let next = 0; let errors = 0;
            const t0 = process.hrtime.bigint();
            await Promise.all(Array.from({ length: conc }, async () => {
              while (next < total) {
                const i = next++; const s = process.hrtime.bigint();
                try { await fn(db, A, USER_IDS[i % 12]); } catch { errors++; }
                lat.push(Number(process.hrtime.bigint() - s) / 1e6);
              }
            }));
            const secs = Number(process.hrtime.bigint() - t0) / 1e9;
            lines.push(`rtt=${rtt}ms ${name.padEnd(11)} in-flight=${String(conc).padStart(3)} ${String(Math.round(total / secs)).padStart(6)} req/s  p50=${r2(pct(lat, 0.5))}ms p95=${r2(pct(lat, 0.95))}ms p99=${r2(pct(lat, 0.99))}ms errors=${errors}`);
            expect(errors).toBe(0);
          } finally { await sql.end(); }
        }
      }
      proxy.close();
    }
    console.log(`[bench] pool=20 freshness lookup\n${lines.join('\n')}`);
  }, 600_000);

  const ctx = (user: any) => ({ getHandler: () => ({}), getClass: () => ({}), switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
  const makeGuard = (db: DatabaseService) => new SessionFreshnessGuard(
    { getAllAndOverride: () => false } as any, { get: (k: string) => (k === 'app.sessionFreshnessDbCheck' ? 'all' : undefined) } as any, db,
    { hasAllProjectsAccess: () => false } as any, { isStale: async () => false } as any);

  it('pool saturation: with all 20 connections busy for 1.5 s, 100 guard checks queue, then all succeed (nothing is admitted unverified, nothing is lost)', async () => {
    const sql = pool(Number(new URL(APP_URL!).port), 20); const db = new DatabaseService(sql); const guard = makeGuard(db);
    try {
      const hogs = Array.from({ length: 20 }, () => sql`SELECT pg_sleep(1.5)`.execute()); // .execute() starts the query now (postgres.js queries are lazy)
      await new Promise((r) => setTimeout(r, 100));
      const t0 = Date.now();
      const results = await Promise.all(Array.from({ length: 100 }, () => guard.canActivate(ctx({ id: U('08'), companyId: A, companyRole: 'civil_engineer' })).then(() => 'ok', (e) => `${e.status}:${e.response?.code}`)));
      const ms = Date.now() - t0; await Promise.all(hogs);
      console.log(`[saturation] 100 checks behind 20 busy connections: ${ms} ms to drain, outcomes ${JSON.stringify(results.reduce((m: any, r) => ((m[r] = (m[r] ?? 0) + 1), m), {}))}`);
      expect(results.every((r) => r === 'ok')).toBe(true);
      expect(ms).toBeGreaterThanOrEqual(1300);
    } finally { await sql.end(); }
  }, 60_000);

  it('statement timeout: a lookup that exceeds the timeout is refused with 503 SESSION_CHECK_UNAVAILABLE, not admitted', async () => {
    const u = new URL(APP_URL!);
    const sql = postgres({ host: '127.0.0.1', port: Number(u.port), database: u.pathname.slice(1), username: u.username, password: u.password, max: 20, connection: { statement_timeout: 50 }, transform: postgres.camel, onnotice: () => {} });
    const guard = makeGuard(new DatabaseService(sql));
    let holder: any;
    try {
      // make the users read slow for this role only, via a lock held by the admin connection
      holder = await admin.reserve();
      await holder.unsafe('BEGIN'); await holder.unsafe('LOCK TABLE users IN ACCESS EXCLUSIVE MODE');
      const t0 = Date.now();
      const r = await guard.canActivate(ctx({ id: U('08'), companyId: A, companyRole: 'civil_engineer' })).then(() => 'admitted', (e) => `${e.status}:${e.response?.code}`);
      console.log(`[timeout] lookup blocked by a table lock was refused after ${Date.now() - t0} ms: ${r}`);
      expect(r).toBe('503:SESSION_CHECK_UNAVAILABLE');
    } finally { if (holder) { await holder.unsafe('ROLLBACK').catch(() => undefined); holder.release(); } await sql.end(); }
  }, 30_000);

  // Killing connections while queries are in flight is covered by test/scripts/postgres-kill-probe.js, a
  // standalone Node script: postgres.js 3.4.9 surfaces some of those errors as process-level unhandled
  // rejections, which a Jest test cannot observe without being failed by them.

  it('database unreachable (nothing listening): refused with 503 within the connect timeout, never admitted', async () => {
    const dead = await new Promise<number>((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const u = new URL(APP_URL!);
    const sql = postgres({ host: '127.0.0.1', port: dead, database: u.pathname.slice(1), username: u.username, password: u.password, max: 20, connect_timeout: 2, transform: postgres.camel, onnotice: () => {} });
    const guard = makeGuard(new DatabaseService(sql));
    try {
      const t0 = Date.now();
      const r = await guard.canActivate(ctx({ id: U('08'), companyId: A, companyRole: 'civil_engineer' })).then(() => 'admitted', (e) => `${e.status}:${e.response?.code}`);
      console.log(`[unreachable] refused in ${Date.now() - t0} ms: ${r}`);
      expect(r).toBe('503:SESSION_CHECK_UNAVAILABLE');
    } finally { await sql.end({ timeout: 1 }); }
  }, 30_000);
});
