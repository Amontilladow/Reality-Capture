'use strict';
/**
 * M4OS Share — signaling + static server. Zero runtime dependencies.
 *
 * Endpoints
 *   GET  /                         sender page (pick files, get a link)
 *   GET  /r/:room                  receiver page (link target; key is in #fragment)
 *   GET  /embed.js                 drop-in widget loader for host sites
 *   GET  /api/config               ICE (STUN/TURN) servers + allowed embed origins
 *   GET  /api/rooms/:room/events   Server-Sent Events signaling stream (?role=sender|receiver)
 *   POST /api/rooms/:room/signal   relay one encrypted signaling message to a peer
 *   GET  /healthz                  liveness + room counts
 *
 * Environment
 *   PORT                    default 8080
 *   EMBED_ALLOWED_ORIGINS   space-separated origins allowed to iframe the widget
 *                           (default "https://m4os.com https://www.m4os.com https://app.m4os.com")
 *   STUN_URLS               comma-separated (default Google + Cloudflare STUN)
 *   TURN_URLS               comma-separated turn:/turns: URLs (optional, strongly recommended)
 *   TURN_SECRET             coturn "use-auth-secret" shared secret -> short-lived credentials
 *   TURN_USERNAME / TURN_CREDENTIAL   static TURN credentials (alternative to TURN_SECRET)
 *   TRUST_PROXY             "1" to read client IP from X-Forwarded-For (set on Render)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Rooms, RoomError } = require('./lib/rooms');

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const EMBED_ORIGINS = (process.env.EMBED_ALLOWED_ORIGINS ||
  'https://m4os.com https://www.m4os.com https://app.m4os.com')
  .split(/\s+/).filter(Boolean);
const MAX_SIGNAL_BYTES = 64 * 1024;
const HEARTBEAT_MS = 20_000;

const rooms = new Rooms();

// ── Static assets ─────────────────────────────────────────────────────────
const STATIC = {
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/embed.js': ['embed.js', 'text/javascript; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const cache = new Map();
function readPublic(file) {
  if (!cache.has(file) || process.env.NODE_ENV !== 'production') {
    cache.set(file, fs.readFileSync(path.join(PUBLIC_DIR, file)));
  }
  return cache.get(file);
}

// ── Rate limiting (per IP token bucket) ───────────────────────────────────
const buckets = new Map();
function allow(ip, kind, perMinute) {
  const key = `${kind}:${ip}`;
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) { b = { tokens: perMinute, at: now }; buckets.set(key, b); }
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}
setInterval(() => {
  const cutoff = Date.now() - 5 * 60_000;
  for (const [k, b] of buckets) if (b.at < cutoff) buckets.delete(k);
}, 60_000).unref();

function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd) return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

// ── ICE config ────────────────────────────────────────────────────────────
function iceServers() {
  const list = [];
  const stun = (process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (stun.length) list.push({ urls: stun });

  const turn = (process.env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (turn.length) {
    if (process.env.TURN_SECRET) {
      // coturn REST API scheme: username = "<expiry>:<random>", credential = base64(HMAC-SHA1(secret, username))
      const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:${crypto.randomBytes(4).toString('hex')}`;
      const credential = crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
      list.push({ urls: turn, username, credential });
    } else if (process.env.TURN_USERNAME) {
      list.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL || '' });
    }
  }
  return list;
}

// ── Response helpers ──────────────────────────────────────────────────────
function securityHeaders(res, { page = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer'); // never leak share links
  if (page) {
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "media-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors 'self' ${EMBED_ORIGINS.join(' ')}`,
    ].join('; '));
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
}

function sendJson(res, status, body) {
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendError(res, err) {
  if (err instanceof RoomError) return sendJson(res, err.status, { error: err.code, message: err.message });
  console.error(err);
  return sendJson(res, 500, { error: 'internal', message: 'Internal error' });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new RoomError(413, 'too_large', 'Message too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ── Handlers ──────────────────────────────────────────────────────────────
function handleEvents(req, res, roomId, url) {
  const role = url.searchParams.get('role');
  let peer;
  let closed = false;
  const send = (event, data) => {
    if (closed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  try {
    const joined = rooms.join(roomId, role, send);
    peer = joined.peer;
    securityHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    send('hello', { peerId: peer.id, token: peer.token, peers: joined.peers });
  } catch (err) {
    return sendError(res, err);
  }
  const hb = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, HEARTBEAT_MS);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(hb);
    rooms.leave(roomId, peer.id);
  };
  req.on('close', cleanup);
  res.on('error', cleanup);
}

async function handleSignal(req, res, roomId) {
  try {
    const raw = await readBody(req, MAX_SIGNAL_BYTES);
    let msg;
    try { msg = JSON.parse(raw); } catch { throw new RoomError(400, 'bad_json', 'Invalid JSON'); }
    rooms.relay(roomId, msg || {});
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendError(res, err);
  }
}

function servePage(res) {
  securityHeaders(res, { page: true });
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(readPublic('index.html'));
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400).end(); return; }
  const p = url.pathname;
  const ip = clientIp(req);

  const roomMatch = p.match(/^\/api\/rooms\/([^/]+)\/(events|signal)$/);
  if (roomMatch) {
    const [, roomId, action] = roomMatch;
    if (action === 'events' && req.method === 'GET') {
      if (!allow(ip, 'sse', 60)) return sendJson(res, 429, { error: 'rate_limited', message: 'Too many connections' });
      return handleEvents(req, res, roomId, url);
    }
    if (action === 'signal' && req.method === 'POST') {
      if (!allow(ip, 'sig', 600)) return sendJson(res, 429, { error: 'rate_limited', message: 'Too many messages' });
      return void handleSignal(req, res, roomId);
    }
    return sendJson(res, 405, { error: 'method', message: 'Method not allowed' });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method', message: 'Method not allowed' });

  if (p === '/api/config') return sendJson(res, 200, { iceServers: iceServers(), embedOrigins: EMBED_ORIGINS });
  if (p === '/healthz') return sendJson(res, 200, { ok: true, ...rooms.stats() });
  if (p === '/' || /^\/r\/[A-Za-z0-9_-]{8,64}\/?$/.test(p)) return servePage(res);

  const asset = STATIC[p];
  if (asset) {
    securityHeaders(res);
    const headers = { 'Content-Type': asset[1], 'Cache-Control': 'public, max-age=300' };
    if (p === '/embed.js') headers['Access-Control-Allow-Origin'] = '*';
    res.writeHead(200, headers);
    return res.end(readPublic(asset[0]));
  }
  sendJson(res, 404, { error: 'not_found', message: 'Not found' });
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`M4OS Share listening on :${PORT}`));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { server, rooms };
