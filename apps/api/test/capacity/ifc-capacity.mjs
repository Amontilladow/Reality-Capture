// Runs synthetic IFC models through the real upload -> queue -> IFC worker -> PostgreSQL path and records
// duration and the worker's peak memory. Local only: it uses the same harness (and safety rules) as the stack tests.
//   STACK_PG_ADMIN_URL=... node apps/api/test/capacity/ifc-capacity.mjs <capMB|0> <sizeMB:kind> [...]
// capMB runs the worker inside a Linux cgroup (v1) with that memory limit, like the Render instance it deploys to.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startStack, PASSWORD } from '../stack/stack.mjs';
import { makeIfc } from './make-ifc.mjs';

const [capMb, ...cases] = process.argv.slice(2);
const PROJECT = 'c0000000-0000-4000-8000-000000000001';
const pidOfWorker = () => execFileSync('pgrep', ['-f', 'ifc-service/dist/main.js']).toString().trim().split('\n')[0];
const rss = (pid) => { try { return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024; } catch { return 0; } };

for (const spec of cases) {
  const [mb, kind = 'parametric'] = spec.split(':');
  const file = path.join(tmpdir(), `capacity-${mb}-${kind}.ifc`);
  const made = makeIfc(Number(mb) * 1024 * 1024, file, kind);
  const stack = await startStack();
  const group = '/sys/fs/cgroup/memory/m4os-capacity';
  const result = { case: spec, fileMB: +(statSync(file).size / 1048576).toFixed(1), elements: made.elements, capMB: Number(capMb) };
  try {
    const pid = pidOfWorker();
    if (Number(capMb)) {
      mkdirSync(group, { recursive: true });
      writeFileSync(`${group}/memory.limit_in_bytes`, String(Number(capMb) * 1048576));
      try { writeFileSync(`${group}/memory.memsw.limit_in_bytes`, String(Number(capMb) * 1048576)); } catch { /* no swap accounting */ }
      writeFileSync(`${group}/cgroup.procs`, pid);
    }
    const call = async (method, url, body, token) => {
      // A new client address per call, so status polling is not stopped by the per-IP rate limit.
      const res = await fetch(`${stack.base}${url}`, { method, headers: { 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
      return (await res.json()).data;
    };
    const token = (await call('POST', '/auth/login', { email: 'admin@a.test', password: PASSWORD })).tokens.accessToken;
    const models = `/projects/${PROJECT}/bim/models`;
    const link = await call('POST', `${models}/upload-url`, { filename: 'capacity.ifc' }, token);
    await fetch(link.uploadUrl, { method: 'PUT', body: readFileSync(file) });
    const started = Date.now();
    const model = await call('POST', models, { name: spec, storageKey: link.storageKey, originalFilename: 'capacity.ifc' }, token);
    let peak = 0, status;
    for (;;) {
      peak = Math.max(peak, rss(pid));
      if (rss(pid) === 0) { status = { status: 'worker killed (out of memory)' }; break; }
      status = await call('GET', `${models}/${model.id}/status`, undefined, token);
      if (status.status === 'ready' || status.status === 'failed' || Date.now() - started > 25 * 60_000) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    Object.assign(result, { status: status.status, seconds: +((Date.now() - started) / 1000).toFixed(1), workerPeakMB: Math.round(peak), error: status.processingError ?? undefined });
    const listed = (await call('GET', models, undefined, token)).find((m) => m.id === model.id);
    Object.assign(result, { viewable: listed.viewable, storedElements: listed.elementCount, warnings: listed.warnings?.length ? listed.warnings.slice(0, 2) : undefined });
  } catch (error) {
    result.harnessError = String(error.message).slice(0, 200);
  } finally {
    await stack.stop();
    rmSync(file, { force: true });
    try { execFileSync('rmdir', [group], { stdio: 'ignore' }); } catch { /* not created */ }
  }
  console.log(JSON.stringify(result));
}
