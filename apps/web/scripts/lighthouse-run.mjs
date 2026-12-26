// Measures the public pages of a built site (apps/web/dist) with Lighthouse, mobile profile, simulated
// throttling, 3 runs per page, median kept. Used by .github/workflows/lighthouse.yml to compare a pull request
// with its base on the same machine, so the numbers are comparable.
//
//   node scripts/lighthouse-run.mjs <dist dir> <label> <out.json> [path ...]
//
// The built site is served like Render serves it: a real file as-is, a clean URL from <path>/index.html,
// gzip compressed, anything else the 404 page. Needs Chrome (preinstalled on GitHub's ubuntu runners).
import http from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';

const run = promisify(execFile);
const [, , distArg, label, outFile, ...pathsArg] = process.argv;
if (!distArg || !label || !outFile) {
  console.error('usage: node scripts/lighthouse-run.mjs <dist> <label> <out.json> [path ...]');
  process.exit(2);
}
const dist = path.resolve(distArg);
const pages = pathsArg.length ? pathsArg : ['/', '/status', '/demo', '/developers'];
const RUNS = Number(process.env.LH_RUNS ?? 3);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain', '.xml': 'application/xml' };

async function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('..')) return null;
  for (const candidate of [clean, path.posix.join(clean, 'index.html')]) {
    const f = path.join(dist, candidate);
    try { if ((await stat(f)).isFile()) return f; } catch { /* next */ }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const file = await resolveFile(req.url ?? '/');
  const status = file ? 200 : 404;
  const body = await readFile(file ?? path.join(dist, '404.html'));
  const ext = path.extname(file ?? '.html');
  const headers = { 'Content-Type': TYPES[ext] ?? 'application/octet-stream', 'Cache-Control': req.url?.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
  const compressible = /text|javascript|json|xml|svg/.test(headers['Content-Type']);
  if (compressible && /gzip/.test(req.headers['accept-encoding'] ?? '')) {
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    res.end(zlib.gzipSync(body, { level: 9 }));
  } else {
    res.writeHead(status, headers);
    res.end(body);
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const results = {};
try {
  for (const p of pages) {
    const probe = await fetch(base + p);
    if (probe.status !== 200) { results[p] = null; console.log(`${label} ${p}: not on this build`); continue; }
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const out = path.join(os.tmpdir(), `lh-${label}-${p.replace(/\W+/g, '_') || 'home'}-${i}.json`);
      await run('npx', ['--yes', 'lighthouse@13.9.1', base + p, '--quiet', '--only-categories=performance', '--output=json', `--output-path=${out}`,
        '--chrome-flags=--headless=new --no-sandbox --disable-gpu'], { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 });
      const lhr = JSON.parse(await readFile(out, 'utf8'));
      const a = lhr.audits;
      runs.push({
        score: Math.round((lhr.categories.performance.score ?? 0) * 100),
        fcp: a['first-contentful-paint'].numericValue,
        lcp: a['largest-contentful-paint'].numericValue,
        tbt: a['total-blocking-time'].numericValue,
        cls: a['cumulative-layout-shift'].numericValue,
        si: a['speed-index'].numericValue,
        bytes: a['total-byte-weight'].numericValue,
      });
    }
    const pick = (k) => median(runs.map((r) => r[k]));
    results[p] = { score: pick('score'), fcp: pick('fcp'), lcp: pick('lcp'), tbt: pick('tbt'), cls: pick('cls'), si: pick('si'), bytes: pick('bytes'), runs: runs.length };
    console.log(`${label} ${p}: score ${results[p].score}, LCP ${(results[p].lcp / 1000).toFixed(2)} s, TBT ${Math.round(results[p].tbt)} ms, ${Math.round(results[p].bytes / 1024)} KiB`);
  }
} finally {
  server.close();
}
await writeFile(outFile, JSON.stringify({ label, measuredAt: new Date().toISOString(), lighthouse: '13.9.1', profile: 'mobile, simulated throttling', results }, null, 2));
