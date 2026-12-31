// Serves the built web app the way Render does: the file, else the page folder's index.html, else a rewrite from
// render.yaml, else 404.html, with the headers from render.yaml. A page missing from render.yaml fails here too.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist-e2e');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };

export async function serveWeb(port) {
  if (!existsSync(path.join(dist, 'app-shell.html'))) throw new Error('apps/web/dist-e2e is missing. Run: pnpm --filter web build:e2e');
  const yaml = readFileSync(path.join(root, '../../render.yaml'), 'utf8').split(/name: engineeringos-web\n/)[1];
  const matcher = (glob) => new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')}$`);
  const rewrites = [...yaml.matchAll(/- type: rewrite\n\s+source: (\S+)\n\s+destination: (\S+)/g)].map(([, source, to]) => ({ match: matcher(source), to }));
  const headers = [...yaml.matchAll(/- path: (\S+)\n\s+name: (\S+)\n\s+value: (.+)/g)]
    .map(([, source, name, value]) => ({ match: matcher(source), name, value: value.replace(/^"(.*)"$/, '$1') }))
    .filter((h) => h.name !== 'Strict-Transport-Security'); // this server is plain HTTP
  if (!rewrites.length || !headers.length) throw new Error('No rewrites or headers read from render.yaml.');

  const file = (p) => { const f = path.join(dist, p); return f.startsWith(dist) && existsSync(f) && statSync(f).isFile() ? f : null; };
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const wanted = decodeURIComponent(pathname);
    const rewrite = rewrites.find((r) => r.match.test(wanted));
    const found = file(wanted) ?? file(path.join(wanted, 'index.html')) ?? (rewrite && file(rewrite.to));
    const target = found ?? path.join(dist, '404.html');
    for (const h of headers) if (h.match.test(wanted)) res.setHeader(h.name, h.value);
    res.setHeader('Content-Type', TYPES[path.extname(target)] ?? 'application/octet-stream');
    res.writeHead(found ? 200 : 404).end(readFileSync(target));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return server;
}

/**
 * Stands where Render's proxy stands: passes everything to the API and tells it the caller's address. Each test names
 * its address in its browser name (app.ts), because a page may not send that header itself.
 */
export async function frontApi(port, api) {
  const forward = (req) => ({ ...req.headers, 'x-forwarded-for': /client\/([\d.]+)/.exec(req.headers['user-agent'] ?? '')?.[1] ?? '127.0.0.1' });
  const server = createServer((req, res) => {
    const up = request({ host: api.hostname, port: api.port, method: req.method, path: req.url, headers: forward(req) }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    const up = connect(Number(api.port), api.hostname, () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(forward(req)).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const [a, b] of [[up, socket], [socket, up]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return server;
}
