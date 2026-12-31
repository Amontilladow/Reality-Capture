// Boots the real system for tests: built API + built IFC worker + PostgreSQL + Redis + the in-memory S3 stand-in.
// Nothing is mocked inside the application. Used by the Jest suites in this folder; also runs on its own:
//   STACK_PG_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres node apps/api/test/stack/stack.mjs
//
// SAFETY. The database server must be on localhost, and the harness only ever creates and drops its own database
// (m4os_stack_test). Child processes get an explicit environment and an empty working directory, so neither the
// caller's variables nor a developer's .env/.env.local can point them at a real service.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '../..');
const ifcDir = path.resolve(apiDir, '../ifc-service');
const DB_NAME = 'm4os_stack_test';
export const PASSWORD = 'Synthetic-Pass-1';

function adminUrl() {
  const raw = process.env.STACK_PG_ADMIN_URL;
  if (!raw) throw new Error('STACK_PG_ADMIN_URL is not set. Point it at a local PostgreSQL superuser; see docs/engineering/TESTING_RUNBOOK.md.');
  const url = new URL(raw);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('STACK_PG_ADMIN_URL must point at localhost. Refusing to run.');
  return url;
}

const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function waitFor(what, fn, child, log, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) break;
    if (await fn().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  const tail = log && existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(-40).join('\n') : '';
  throw new Error(`${what} did not become ready.\n${tail}`);
}

/** The browser tests pass their web address, which the API must allow. */
export async function startStack({ webOrigin = 'http://localhost:5173' } = {}) {
  const admin = adminUrl();
  for (const dir of [apiDir, ifcDir]) {
    if (!existsSync(path.join(dir, 'dist/main.js'))) throw new Error(`${dir}/dist is missing. Run: pnpm --filter api build && pnpm --filter ifc-service build`);
  }
  const { default: postgres } = await import('postgres');
  const { default: argon2 } = await import('argon2');
  const work = mkdtempSync(path.join(tmpdir(), 'm4os-stack-'));
  const children = [];
  const connect = (database) => postgres({ host: admin.hostname, port: Number(admin.port || 5432), username: decodeURIComponent(admin.username), password: decodeURIComponent(admin.password), database, max: 1, onnotice: () => {} });

  const run = (name, command, args, env) => {
    const log = path.join(work, `${name}.log`);
    const fd = openSync(log, 'a');
    const child = spawn(command, args, { cwd: work, env: { PATH: process.env.PATH, HOME: work, ...env }, stdio: ['ignore', fd, fd] });
    child.on('error', () => {}); // reported by waitFor
    children.push(child);
    return { child, log };
  };

  const stop = async () => {
    await Promise.all(children.map((c) => new Promise((resolve) => {
      if (c.exitCode !== null || c.signalCode !== null || !c.pid) return resolve();
      const kill = setTimeout(() => c.kill('SIGKILL'), 5_000);
      c.once('exit', () => { clearTimeout(kill); resolve(); });
      c.kill('SIGTERM');
    })));
    if (process.env.STACK_KEEP_LOGS) console.log(`Stack logs kept in ${work}`);
    else rmSync(work, { recursive: true, force: true });
    const sql = connect('postgres');
    await sql.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`).finally(() => sql.end());
  };

  try {
    const root = connect('postgres');
    await root.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await root.unsafe(`CREATE DATABASE ${DB_NAME}`);
    await root.end();

    const [apiPort, ifcPort, redisPort, s3Port] = [await freePort(), await freePort(), await freePort(), await freePort()];
    const s3 = `http://127.0.0.1:${s3Port}`;
    const jwtSecret = 'stack-test-access-secret-0123456789abcdef';
    const env = {
      NODE_ENV: 'test',
      DB_HOST: admin.hostname, DB_PORT: admin.port || '5432', DB_NAME, DB_SSL: 'false',
      DB_USER: 'app_user', DB_PASSWORD: decodeURIComponent(admin.password),
      REDIS_HOST: '127.0.0.1', REDIS_PORT: String(redisPort),
      S3_ENDPOINT: s3, S3_REGION: 'us-east-1', S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test', S3_BUCKET: 'stack-test', S3_PUBLIC_URL: `${s3}/stack-test`,
      JWT_ACCESS_SECRET: jwtSecret, JWT_REFRESH_SECRET: 'stack-test-refresh-secret-0123456789abcdef',
      INTERNAL_SERVICE_SECRET: 'stack-test-internal-secret-0123456789abc', CREDENTIAL_ENCRYPTION_KEY: 'stack-test-credential-key-0123456789abcd',
      ALLOWED_ORIGINS: webOrigin, FRONTEND_URL: webOrigin,
      PROJECT_ACCESS_MODE: 'enforce', REALITY_CAPTURE_PUBLIC: 'true',
      AI_SERVICE_URL: 'http://127.0.0.1:9', GIS_PREP_SERVICE_URL: 'http://127.0.0.1:9', // closed port: no AI service in this stack
    };

    const s3Proc = run('s3', process.execPath, [path.join(apiDir, 'test/live/fake-s3.mjs')], { PORT: String(s3Port) });
    await waitFor('Storage stand-in', async () => (await fetch(`${s3}/`)).ok, s3Proc.child, s3Proc.log);

    // From source, like `pnpm db:migrate`: the build does not copy the .sql files (the Dockerfile does).
    execFileSync(process.execPath, ['-r', 'ts-node/register', 'src/database/run-migrations.ts'], {
      cwd: apiDir, stdio: 'pipe',
      env: { PATH: process.env.PATH, HOME: work, ...env, DB_MIGRATOR_USER: decodeURIComponent(admin.username), DB_MIGRATOR_PASSWORD: decodeURIComponent(admin.password) },
    });
    const sql = connect(DB_NAME);
    await sql.unsafe(readFileSync(path.join(here, 'seed.sql'), 'utf8'));
    await sql`UPDATE users SET password_hash = ${await argon2.hash(PASSWORD)}`;
    await sql.end();

    const redis = run('redis', 'redis-server', ['--port', String(redisPort), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], {});
    const api = run('api', process.execPath, [path.join(apiDir, 'dist/main.js')], { ...env, PORT: String(apiPort) });
    const ifc = run('ifc', process.execPath, [path.join(ifcDir, 'dist/main.js')], { ...env, PORT: String(ifcPort) });
    const base = `http://127.0.0.1:${apiPort}/api/v1`;
    await waitFor('Redis', async () => readFileSync(redis.log, 'utf8').includes('Ready to accept connections'), redis.child, redis.log);
    await waitFor('API', async () => (await (await fetch(`${base}/health/ready`)).json()).status === 'ok', api.child, api.log);
    await waitFor('IFC worker', async () => (await fetch(`http://127.0.0.1:${ifcPort}/health`)).ok, ifc.child, ifc.log);
    return { base, jwtSecret, stop, work };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}

// No top-level await: Jest loads this file with require(), which refuses it.
async function runStandalone() {
  const stack = await startStack();
  console.log(`API: ${stack.base}\nPassword for every user in seed.sql: ${PASSWORD}\nLogs: ${stack.work}\nCtrl+C to stop.`);
  const end = () => stack.stop().then(() => process.exit(0));
  process.once('SIGINT', end);
  process.once('SIGTERM', end);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runStandalone().catch((error) => { console.error(error); process.exit(1); });
}
