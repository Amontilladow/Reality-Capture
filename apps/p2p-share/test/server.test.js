'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { server } = require('../server');

function sse(base, path) {
  return new Promise((resolve, reject) => {
    const req = http.get(base + path, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve({ status: res.statusCode }); }
      const events = [];
      const waiters = [];
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block); const data = /^data: (.*)$/m.exec(block);
          if (ev && data) { events.push({ event: ev[1], data: JSON.parse(data[1]) }); waiters.splice(0).forEach((w) => w()); }
        }
      });
      const next = (name) => new Promise((ok) => {
        const check = () => { const e = events.find((x) => x.event === name && !x.used); if (e) { e.used = true; ok(e.data); } else waiters.push(check); };
        check();
      });
      resolve({ status: 200, next, close: () => req.destroy() });
    });
    req.on('error', reject);
  });
}

test('signaling end to end over HTTP', async (t) => {
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;

  const cfg = await (await fetch(base + '/api/config')).json();
  assert.ok(Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0);

  const page = await fetch(base + '/r/abcdefghijkl');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/m4os\.com/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');

  const a = await sse(base, '/api/rooms/abcdefghijkl/events?role=sender');
  const helloA = await a.next('hello');
  const dup = await sse(base, '/api/rooms/abcdefghijkl/events?role=sender');
  assert.equal(dup.status, 409);

  const b = await sse(base, '/api/rooms/abcdefghijkl/events?role=receiver');
  const helloB = await b.next('hello');
  assert.deepEqual(helloB.peers, [{ id: helloA.peerId, role: 'sender' }]);
  assert.equal((await a.next('peer-joined')).id, helloB.peerId);

  const post = (body) => fetch(base + '/api/rooms/abcdefghijkl/signal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post({ from: helloA.peerId, token: 'x', to: helloB.peerId, payload: 'p' })).status, 403);
  assert.equal((await post({ from: helloA.peerId, token: helloA.token, to: helloB.peerId, payload: 'sealed' })).status, 200);
  assert.deepEqual(await b.next('signal'), { from: helloA.peerId, payload: 'sealed' });

  a.close();
  assert.equal((await b.next('peer-left')).id, helloA.peerId);
  b.close();
});
