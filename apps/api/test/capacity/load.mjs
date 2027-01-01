// Read-traffic load test against the local stack (never production). Each virtual user requests one page of data
// per second from its own address, so the per-address rate limit does not distort the figures.
//   STACK_PG_ADMIN_URL=... node apps/api/test/capacity/load.mjs [seconds] [users ...]
// When run as root on Linux with cgroup v1, the API is held to 0.5 CPU and 512 MB, like its Render instance.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmdirSync } from 'node:fs';
import { startStack, PASSWORD } from '../stack/stack.mjs';

const [seconds = '30', ...levels] = process.argv.slice(2);
const PROJECT = 'c0000000-0000-4000-8000-000000000001';
const PATHS = ['/auth/me', '/projects', `/projects/${PROJECT}`, `/projects/${PROJECT}/documents`, `/projects/${PROJECT}/issues`, '/notifications'];
const address = (n) => `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
const percentile = (sorted, p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const stack = await startStack();
const groups = [];
let limited = false;
try {
  const pid = execFileSync('pgrep', ['-f', 'apps/api/dist/main.js']).toString().trim().split('\n')[0];
  try {
    for (const [controller, settings] of [['cpu', { 'cpu.cfs_period_us': 100000, 'cpu.cfs_quota_us': 50000 }], ['memory', { 'memory.limit_in_bytes': 512 * 1048576 }]]) {
      const dir = `/sys/fs/cgroup/${controller}/m4os-load`;
      mkdirSync(dir, { recursive: true });
      groups.push(dir);
      for (const [file, value] of Object.entries(settings)) writeFileSync(`${dir}/${file}`, String(value));
      writeFileSync(`${dir}/cgroup.procs`, pid);
    }
    limited = true;
  } catch { /* no cgroup v1: measured without the limit */ }

  const login = await fetch(`${stack.base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@a.test', password: PASSWORD }) });
  const token = (await login.json()).data.tokens.accessToken;
  let sequence = 0;

  for (const users of (levels.length ? levels : ['10', '25', '50', '100']).map(Number)) {
    const times = [];
    const failures = {};
    const end = Date.now() + Number(seconds) * 1000;
    await Promise.all(Array.from({ length: users }, async () => {
      const ip = address(++sequence);
      await sleep(Math.random() * 1000);
      for (let i = 0; Date.now() < end; i++) {
        const started = performance.now();
        let status = 'network';
        try {
          const res = await fetch(`${stack.base}${PATHS[i % PATHS.length]}`, { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': ip }, signal: AbortSignal.timeout(30000) });
          await res.arrayBuffer();
          status = res.status;
        } catch { /* counted below */ }
        const took = performance.now() - started;
        times.push(took);
        if (status !== 200) failures[status] = (failures[status] ?? 0) + 1;
        await sleep(Math.max(0, 1000 - took));
      }
    }));
    times.sort((a, b) => a - b);
    const rss = Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024);
    console.log(JSON.stringify({ users, limited, requests: times.length, perSecond: +(times.length / Number(seconds)).toFixed(1), p50: percentile(times, 50), p95: percentile(times, 95), p99: percentile(times, 99), failures, apiMB: rss }));
  }
} finally {
  await stack.stop();
  for (const dir of groups) { try { rmdirSync(dir); } catch { /* still in use */ } }
}
