import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Phase 2 (session invalidation): the API now answers 401 TOKEN_STALE to an access token issued before a
// role change or deactivation. This proves the desktop agent client's behaviour against a local stub
// server (no real API, no network): refresh once and retry on 401, never refresh on 403, never loop.
// Config is written to a temporary directory, never to the real agent config.
const dir = mkdtempSync(join(tmpdir(), 'agent-session-test-'));
process.env.AGENT_CONFIG_DIR = dir;

let server: Server; let base = '';
let refreshCalls = 0; let ingestCalls = 0;
let mode: 'ok' | 'stale-then-ok' | 'always-401' | 'forbidden' | 'refresh-401' = 'ok';
const CURRENT = 'access-new';

before(async () => {
  server = createServer((req, res) => {
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    let raw = ''; req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/auth/refresh') {
        refreshCalls++;
        if (mode === 'refresh-401') return send(401, { error: { code: 'UNAUTHORIZED' } });
        return send(200, { data: { tokens: { accessToken: CURRENT, refreshToken: 'refresh-2' } } });
      }
      if (req.url === '/workforce/activities/ingest') {
        ingestCalls++;
        if (mode === 'forbidden') return send(403, { error: { code: 'PROJECT_ACCESS_DENIED' } });
        if (mode === 'always-401') return send(401, { error: { code: 'TOKEN_STALE' } });
        const authorised = req.headers.authorization === `Bearer ${CURRENT}` || mode === 'ok';
        if (!authorised) return send(401, { error: { code: 'TOKEN_STALE' } });
        return send(200, { data: { total: 1, inserted: 1, duplicates: 0, rejected: 0 } });
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

async function client() {
  refreshCalls = 0; ingestCalls = 0;
  const cfg = { serverUrl: base, accessToken: 'access-old', refreshToken: 'refresh-1', deviceId: 'd', screenshotIntervalMinutes: 5, idleThresholdSeconds: 60 };
  writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg));
  const { createApiClient } = await import('./api-client.js');
  return createApiClient(cfg);
}

test('401 TOKEN_STALE: refreshes once, retries the request with the new token, and persists the new tokens', async () => {
  mode = 'stale-then-ok';
  const c = await client();
  const r = await c.ingestActivities([]);
  assert.equal(r.inserted, 1);
  assert.equal(refreshCalls, 1);
  assert.equal(ingestCalls, 2); // original + one retry
  assert.equal(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).accessToken, CURRENT);
});

test('two concurrent 401s share a single refresh', async () => {
  mode = 'stale-then-ok';
  const c = await client();
  await Promise.all([c.ingestActivities([]), c.ingestActivities([])]);
  assert.equal(refreshCalls, 1);
});

test('persistent 401 after a successful refresh is rejected, not retried in a loop', async () => {
  mode = 'always-401';
  const c = await client();
  await assert.rejects(() => c.ingestActivities([]));
  assert.equal(refreshCalls, 1);
  assert.equal(ingestCalls, 2);
});

test('refresh refused (account deactivated): the request is rejected', async () => {
  mode = 'refresh-401';
  const c = await client();
  await assert.rejects(() => c.ingestActivities([]));
  assert.equal(refreshCalls, 1);
});

test('403 PROJECT_ACCESS_DENIED: no refresh, rejected, and isForbidden() recognises it', async () => {
  mode = 'forbidden';
  const c = await client();
  let caught: unknown;
  await c.ingestActivities([]).catch((e) => { caught = e; });
  assert.ok(caught);
  assert.equal(c.isForbidden(caught), true);
  assert.equal(refreshCalls, 0);
  assert.equal(ingestCalls, 1);
});
