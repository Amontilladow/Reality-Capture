// Real-browser check (not part of `pnpm test`): node test/e2e.browser.mjs
// Two isolated Chromium contexts transfer two files peer-to-peer; checksums must match.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm4os-share-'));
const PORT = 18080, HOST_PORT = 18081;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const files = [['site-photo.bin', 48 * 1024 * 1024 + 123], ['notes.txt', 5000]].map(([n, s]) => {
  const p = path.join(tmp, n); fs.writeFileSync(p, crypto.randomBytes(s)); return p;
});

const srv = spawn(process.execPath, [path.join(dir, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), EMBED_ALLOWED_ORIGINS: `http://127.0.0.1:${HOST_PORT}` }, stdio: 'inherit',
});
const host = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><h1>Host platform</h1><div id="w" data-m4os-share data-theme="light"></div>
<script>window.events=[];document.addEventListener('m4os-share:share-created',e=>events.push(e.detail));</script>
<script src="http://127.0.0.1:${PORT}/embed.js"></script>`);
}).listen(HOST_PORT);
await new Promise((r) => setTimeout(r, 400));

const browser = await chromium.launch();
let ok = true;
try {
  // Sender runs inside the embed on the "host platform" page.
  const sendCtx = await browser.newContext();
  const hostPage = await sendCtx.newPage();
  hostPage.on('console', (m) => m.type() === 'error' && console.log('[sender]', m.text()));
  await hostPage.goto(`http://127.0.0.1:${HOST_PORT}/`);
  const frame = hostPage.frameLocator('iframe');
  await frame.locator('#file-input').setInputFiles(files);
  const link = await frame.locator('#share-link').inputValue();
  console.log('share link:', link);
  await hostPage.waitForFunction(() => window.events.length > 0);
  await hostPage.screenshot({ path: path.join(tmp, 'sender.png'), fullPage: true });

  const recvCtx = await browser.newContext({ acceptDownloads: true });
  const recv = await recvCtx.newPage();
  recv.on('console', (m) => m.type() === 'error' && console.log('[receiver]', m.text()));
  await recv.goto(link);
  await recv.locator('#download-all').waitFor({ state: 'visible', timeout: 20000 });
  if (recv.url().includes('#')) { console.log('FAIL: key left in URL'); ok = false; }
  const downloads = [];
  recv.on('download', (d) => downloads.push(d));
  const t0 = Date.now();
  await recv.locator('#download-all').click();
  await recv.locator('#recv-text', { hasText: 'All files received' }).waitFor({ timeout: 120000 });
  console.log(`transferred in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await recv.screenshot({ path: path.join(tmp, 'receiver.png'), fullPage: true });

  for (const d of downloads) {
    const src = files.find((f) => path.basename(f) === d.suggestedFilename());
    const got = fs.readFileSync(await d.path());
    const match = sha(got) === sha(fs.readFileSync(src));
    console.log(`${d.suggestedFilename()}: ${got.length} bytes, checksum ${match ? 'OK' : 'MISMATCH'}`);
    ok &&= match;
  }
  ok &&= downloads.length === files.length;
  await frame.locator('.peer.done').waitFor({ timeout: 10000 });
  console.log('sender saw delivery confirmation');
  console.log('screenshots in', tmp);
} catch (e) { console.error(e); ok = false; }
await browser.close(); srv.kill(); host.close();
console.log(ok ? 'E2E PASS' : 'E2E FAIL');
process.exit(ok ? 0 : 1);
