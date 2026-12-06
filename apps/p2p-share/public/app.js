// M4OS Share client: browser-to-browser file transfer over WebRTC data channels.
//
// Security model
//  * File bytes travel directly between browsers (or via a TURN relay that only
//    sees DTLS-encrypted traffic). Nothing is uploaded or stored.
//  * The share link is  https://<host>/r/<roomId>#<key>. The #key never leaves
//    the browser. Every signaling message (SDP offers/answers, ICE candidates)
//    is AES-GCM encrypted with it, so the signaling server can neither read nor
//    tamper with the WebRTC handshake. Because the DTLS certificate fingerprints
//    live inside that encrypted SDP, the data channel is end-to-end encrypted
//    and authenticated against a malicious or compromised server.

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const EMBED = params.get('embed') === '1';
const CHUNK = 64 * 1024;            // safe across Chrome / Firefox / Safari
const HIGH_WATER = 8 * 1024 * 1024; // pause reading when this much is queued
const LOW_WATER = 1024 * 1024;

// ── Theming / embedding ──────────────────────────────────────────────────
if (EMBED) document.documentElement.dataset.embed = '';
if (params.get('theme') === 'light') document.documentElement.dataset.theme = 'light';
const accent = params.get('accent');
if (accent && /^[0-9a-fA-F]{6}$/.test(accent)) document.documentElement.style.setProperty('--accent', `#${accent}`);

function notifyParent(type, detail = {}) {
  if (window.parent !== window) window.parent.postMessage({ source: 'm4os-share', type, detail }, '*');
}
if (window.parent !== window) {
  // Host pages can switch theme live (no reload, so an active share survives).
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || !e.data || e.data.source !== 'm4os-share-host') return;
    if (e.data.type === 'theme') {
      if (e.data.theme === 'light') document.documentElement.dataset.theme = 'light';
      else delete document.documentElement.dataset.theme;
    }
  });
  new ResizeObserver(() => notifyParent('resize', { height: document.documentElement.scrollHeight }))
    .observe(document.body);
}

// ── Utilities ─────────────────────────────────────────────────────────────
const b64u = {
  enc(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};
const randomId = (n) => b64u.enc(crypto.getRandomValues(new Uint8Array(n)));

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

function show(view) {
  for (const id of ['v-pick', 'v-share', 'v-receive', 'v-error']) $(id).hidden = id !== view;
}

function fail(message) {
  $('error-text').textContent = message;
  $('error-home').hidden = EMBED && location.pathname.startsWith('/r/');
  show('v-error');
  notifyParent('error', { message });
}

function fileRow(file) {
  const li = document.createElement('li');
  li.className = 'file';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = file.name;
  name.title = file.name;
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = fmtBytes(file.size);
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.append(document.createElement('i'));
  li.append(name, meta, bar);
  return { li, meta, fill: bar.firstChild };
}

// ── Crypto (signaling encryption) ─────────────────────────────────────────
async function importKey(raw) {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64u.enc(out);
}
async function open(key, payload) {
  const bytes = b64u.dec(payload);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(new TextDecoder().decode(pt));
}

// ── Signaling (SSE down, POST up) ─────────────────────────────────────────
class Signaling {
  constructor(roomId, role, key, handlers) {
    Object.assign(this, { roomId, role, key, handlers, me: null, token: null });
    this.es = new EventSource(`/api/rooms/${roomId}/events?role=${role}`);
    this.es.addEventListener('hello', (e) => {
      const d = JSON.parse(e.data);
      this.me = d.peerId; this.token = d.token;
      handlers.hello?.(d.peers);
    });
    this.es.addEventListener('peer-joined', (e) => handlers.joined?.(JSON.parse(e.data)));
    this.es.addEventListener('peer-left', (e) => handlers.left?.(JSON.parse(e.data)));
    // Handle signals strictly in arrival order so an ICE candidate is never
    // processed before the offer that creates its connection.
    this.chain = Promise.resolve();
    this.es.addEventListener('signal', (e) => {
      const { from, payload } = JSON.parse(e.data);
      this.chain = this.chain.then(async () => {
        let msg;
        try { msg = await open(key, payload); } catch { return; } // forged / wrong key: drop silently
        await handlers.signal?.(from, msg);
      }).catch((err) => console.warn('signal handling failed', err));
    });
    this.es.onerror = () => {
      // EventSource retries on its own; when it reconnects the server issues a
      // new peer id, so in-flight handshakes restart via peer-joined.
      if (this.es.readyState === EventSource.CLOSED) handlers.closed?.();
    };
  }
  async send(to, msg) {
    if (!this.me) return;
    const res = await fetch(`/api/rooms/${this.roomId}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.me, token: this.token, to, payload: await seal(this.key, msg) }),
    });
    if (!res.ok && res.status !== 404) console.warn('signal failed', res.status);
  }
  close() { this.es.close(); }
}

let iceConfigPromise;
function getConfig() {
  iceConfigPromise ??= fetch('/api/config').then((r) => r.json()).catch(() => ({ iceServers: [], embedOrigins: [] }));
  return iceConfigPromise;
}

async function newPeerConnection(sig, remoteId) {
  const { iceServers } = await getConfig();
  const pc = new RTCPeerConnection({ iceServers });
  pc.onicecandidate = (e) => { if (e.candidate) sig.send(remoteId, { t: 'ice', c: e.candidate.toJSON() }); };
  // Candidates can overtake the offer/answer (separate HTTP requests), so hold
  // them until the remote description is in place.
  const early = [];
  pc.addRemoteIce = async (c) => {
    if (pc.remoteDescription) await pc.addIceCandidate(c).catch(() => {});
    else early.push(c);
  };
  pc.setRemote = async (sdp) => {
    await pc.setRemoteDescription(sdp);
    for (const c of early.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  };
  return pc;
}

function waitDrain(dc) {
  if (dc.bufferedAmount <= HIGH_WATER) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { dc.removeEventListener('bufferedamountlow', done); dc.removeEventListener('close', done); resolve(); };
    dc.addEventListener('bufferedamountlow', done);
    dc.addEventListener('close', done);
  });
}

// ═════════════════════════════════════════════════════════════════════════
// SENDER
// ═════════════════════════════════════════════════════════════════════════
async function startSender() {
  show('v-pick');
  const input = $('file-input');
  const drop = $('drop');
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files].filter((f) => f.size > 0 || f.type);
    if (files.length) share(files);
  });
  input.addEventListener('change', () => { if (input.files.length) share([...input.files]); });
}

async function share(files) {
  const roomId = randomId(12);
  const rawKey = crypto.getRandomValues(new Uint8Array(16));
  const key = await importKey(rawKey);
  const link = await buildLink(roomId, b64u.enc(rawKey));
  const manifest = files.map((f, i) => ({ i, name: f.name, size: f.size, type: f.type }));

  $('send-files').replaceChildren(...files.map((f) => fileRow(f).li));
  $('share-link').value = link;
  show('v-share');

  $('copy-btn').onclick = async () => {
    try { await navigator.clipboard.writeText(link); } catch { $('share-link').select(); document.execCommand('copy'); }
    $('copy-btn').textContent = 'Copied';
    setTimeout(() => { $('copy-btn').textContent = 'Copy link'; }, 1500);
  };
  if (navigator.share && !EMBED) {
    $('native-share-btn').hidden = false;
    $('native-share-btn').onclick = () => navigator.share({ title: 'Files for you', url: link }).catch(() => {});
  }

  const peers = new Map(); // remoteId -> { pc, dc, row }
  const setStatus = (text, ok = false) => {
    $('send-status').textContent = text;
    $('send-status').parentElement.classList.toggle('ok', ok);
  };

  const sig = new Signaling(roomId, 'sender', key, {
    hello: () => notifyParent('share-created', { url: link, files: manifest.map(({ name, size }) => ({ name, size })) }),
    joined: ({ id, role }) => { if (role === 'receiver') connect(id); },
    left: ({ id }) => drop(id, 'Disconnected'),
    signal: async (from, msg) => {
      const p = peers.get(from);
      if (!p) return;
      if (msg.t === 'answer') await p.pc.setRemote(msg.sdp);
      else if (msg.t === 'ice') await p.pc.addRemoteIce(msg.c);
    },
    closed: () => setStatus('Lost connection to the share server. Refresh to share again.'),
  });

  $('stop-btn').onclick = () => {
    sig.close();
    for (const id of [...peers.keys()]) drop(id, 'Stopped');
    location.href = location.pathname + location.search;
  };
  window.addEventListener('beforeunload', (e) => {
    if ([...peers.values()].some((p) => p.busy)) { e.preventDefault(); e.returnValue = ''; }
  });

  function peerRow(label) {
    const li = document.createElement('li');
    li.className = 'peer';
    const a = document.createElement('span'); a.textContent = label;
    const b = document.createElement('span'); b.className = 'muted'; b.textContent = 'Connecting…';
    const bar = document.createElement('div'); bar.className = 'bar'; bar.append(document.createElement('i'));
    li.append(a, b, bar);
    $('peers').append(li);
    return { li, state: b, fill: bar.firstChild };
  }

  function drop(id, why) {
    const p = peers.get(id);
    if (!p) return;
    p.pc.close();
    if (!p.finished) p.row.state.textContent = why;
    peers.delete(id);
    if (!peers.size) setStatus('Waiting for someone to open the link. Keep this tab open: the link stops working when you close it.');
  }

  let receiverCount = 0;
  async function connect(remoteId) {
    const pc = await newPeerConnection(sig, remoteId);
    const dc = pc.createDataChannel('files', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LOW_WATER;
    const p = { pc, dc, row: peerRow(`Receiver ${++receiverCount}`), busy: false, finished: false, queue: Promise.resolve() };
    peers.set(remoteId, p);

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        p.row.state.textContent = 'Could not connect (network blocks direct transfer)';
        notifyParent('error', { message: 'connection_failed' });
      }
    };
    dc.onopen = () => {
      p.row.state.textContent = 'Connected';
      setStatus('Connected. Transfer runs directly between your browsers.', true);
      dc.send(JSON.stringify({ t: 'manifest', files: manifest }));
      notifyParent('peer-connected', {});
    };
    dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const msg = JSON.parse(e.data);
      if (msg.t === 'request' && Number.isInteger(msg.i) && files[msg.i]) {
        p.queue = p.queue.then(() => sendFile(p, msg.i)).catch((err) => console.error(err));
      } else if (msg.t === 'received') {
        const total = files.reduce((s, f) => s + f.size, 0);
        p.received = (p.received || 0) + files[msg.i].size;
        if (p.received >= total) {
          p.finished = true;
          p.row.li.classList.add('done');
          p.row.state.textContent = 'All files delivered';
          notifyParent('transfer-complete', { role: 'sender' });
        }
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sig.send(remoteId, { t: 'offer', sdp: pc.localDescription.toJSON() });
  }

  async function sendFile(p, i) {
    const { dc, pc, row } = p;
    const file = files[i];
    const max = Math.min(CHUNK, pc.sctp?.maxMessageSize || CHUNK);
    p.busy = true;
    dc.send(JSON.stringify({ t: 'start', i, size: file.size }));
    let offset = 0;
    const started = performance.now();
    const SLICE = 4 * 1024 * 1024;
    while (offset < file.size) {
      if (dc.readyState !== 'open') { p.busy = false; return; }
      const buf = new Uint8Array(await file.slice(offset, offset + SLICE).arrayBuffer());
      for (let o = 0; o < buf.length; o += max) {
        await waitDrain(dc);
        if (dc.readyState !== 'open') { p.busy = false; return; }
        dc.send(buf.subarray(o, o + max));
      }
      offset += buf.length;
      const secs = (performance.now() - started) / 1000;
      row.state.textContent = `${file.name}: ${Math.round((offset / file.size) * 100)}% · ${fmtBytes(offset / Math.max(secs, 0.001))}/s`;
      row.fill.style.width = `${(offset / file.size) * 100}%`;
    }
    dc.send(JSON.stringify({ t: 'end', i }));
    p.busy = false;
  }
}

async function buildLink(roomId, keyStr) {
  // Optional: links that open on the host site (e.g. https://m4os.com/share),
  // where embed.js mounts the receiver. Only allowed for configured origins.
  const rb = params.get('rb');
  if (rb) {
    try {
      const u = new URL(rb);
      const { embedOrigins } = await getConfig();
      if (u.protocol === 'https:' && embedOrigins.includes(u.origin)) {
        u.hash = `m4s=${roomId}.${keyStr}`;
        return u.toString();
      }
    } catch { /* fall through to the default link */ }
  }
  return `${location.origin}/r/${roomId}#${keyStr}`;
}

// ═════════════════════════════════════════════════════════════════════════
// RECEIVER
// ═════════════════════════════════════════════════════════════════════════
async function startReceiver(roomId) {
  const keyStr = location.hash.slice(1);
  let key;
  try {
    const raw = b64u.dec(keyStr);
    if (raw.length !== 16) throw new Error();
    key = await importKey(raw);
  } catch {
    return fail('This link is incomplete. Ask the sender to copy the whole link, including the part after “#”.');
  }
  // Keep the key out of history/referrers once loaded.
  history.replaceState(null, '', location.pathname + location.search);

  show('v-receive');
  const setStatus = (text, ok = false) => {
    $('recv-text').textContent = text;
    $('recv-status').classList.toggle('ok', ok);
  };

  let pc, dc, senderId, manifest = [], rows = [], current = null;
  const pending = [];
  let senderTimer;

  const sig = new Signaling(roomId, 'receiver', key, {
    hello: (peers) => {
      if (!peers.some((p) => p.role === 'sender')) {
        senderTimer = setTimeout(() => setStatus('The sender is not online. This link only works while their tab is open.'), 4000);
      }
    },
    left: ({ id }) => {
      if (id === senderId && !manifest.every((_, i) => rows[i]?.done)) setStatus('The sender closed their tab. Ask them to share again.');
    },
    signal: async (from, msg) => {
      if (msg.t === 'offer') {
        clearTimeout(senderTimer);
        senderId = from;
        pc?.close();
        pc = await newPeerConnection(sig, from);
        pc.ondatachannel = (e) => setupChannel(e.channel);
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') {
            setStatus('Could not connect directly. A firewall may be blocking peer-to-peer traffic.');
            notifyParent('error', { message: 'connection_failed' });
          }
        };
        await pc.setRemote(msg.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sig.send(from, { t: 'answer', sdp: pc.localDescription.toJSON() });
      } else if (msg.t === 'ice' && pc) {
        await pc.addRemoteIce(msg.c);
      }
    },
  });

  function setupChannel(channel) {
    dc = channel;
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') return onControl(JSON.parse(e.data));
      if (!current) return;
      current.write(new Uint8Array(e.data));
    };
    dc.onclose = () => { if (current) setStatus('Connection closed before the transfer finished.'); };
  }

  function onControl(msg) {
    if (msg.t === 'manifest') {
      manifest = msg.files;
      const total = manifest.reduce((s, f) => s + f.size, 0);
      setStatus(`${manifest.length} file${manifest.length === 1 ? '' : 's'} · ${fmtBytes(total)} ready`, true);
      rows = manifest.map((f, i) => {
        const r = fileRow(f);
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.textContent = 'Download';
        btn.onclick = () => request(i, true);
        const wrap = document.createElement('span');
        wrap.className = 'meta-wrap';
        r.meta.replaceWith(wrap);
        wrap.append(r.meta, btn);
        r.btn = btn;
        return r;
      });
      $('recv-files').replaceChildren(...rows.map((r) => r.li));
      $('recv-actions').hidden = manifest.length < 2;
      $('download-all').onclick = () => { $('download-all').disabled = true; manifest.forEach((_, i) => request(i, false)); };
      notifyParent('files-offered', { files: manifest.map(({ name, size }) => ({ name, size })) });
    } else if (msg.t === 'start') {
      const job = pending.find((j) => j.i === msg.i);
      if (!job) return;
      current = job;
      job.begin(msg.size);
    } else if (msg.t === 'end') {
      if (current && current.i === msg.i) {
        const job = current;
        current = null;
        job.finish().then(() => dc.send(JSON.stringify({ t: 'received', i: msg.i })));
      }
    }
  }

  async function request(i, allowPicker) {
    const row = rows[i];
    if (row.requested) return;
    row.requested = true;
    row.btn.disabled = true;
    row.btn.textContent = 'Queued';
    const f = manifest[i];

    // Chromium outside a cross-origin iframe can stream straight to disk,
    // which keeps memory flat for multi-GB files. Everyone else buffers parts
    // in a Blob (Chrome spills large Blobs to disk; Safari/Firefox hold RAM).
    let writable = null;
    if (allowPicker && 'showSaveFilePicker' in window && window.top === window) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: f.name });
        writable = await handle.createWritable();
      } catch (err) {
        if (err.name === 'AbortError') { row.requested = false; row.btn.disabled = false; row.btn.textContent = 'Download'; return; }
      }
    }

    let received = 0, size = 0, started = 0, parts = [], partBytes = 0, writeChain = Promise.resolve();
    const job = {
      i,
      begin(s) { size = s; started = performance.now(); row.btn.textContent = 'Receiving'; },
      write(chunk) {
        received += chunk.length;
        if (writable) {
          writeChain = writeChain.then(() => writable.write(chunk));
        } else {
          parts.push(chunk); partBytes += chunk.length;
          if (partBytes > 16 * 1024 * 1024) { parts = [new Blob(parts)]; partBytes = 0; }
        }
        const secs = (performance.now() - started) / 1000;
        row.fill.style.width = `${size ? (received / size) * 100 : 100}%`;
        row.meta.textContent = `${fmtBytes(received)} / ${fmtBytes(size)} · ${fmtBytes(received / Math.max(secs, 0.001))}/s`;
      },
      async finish() {
        if (received !== size) { row.meta.textContent = 'Incomplete transfer'; return; }
        if (writable) {
          await writeChain;
          await writable.close();
        } else {
          const blob = new Blob(parts, { type: f.type || 'application/octet-stream' });
          parts = [];
          const url = URL.createObjectURL(blob);
          const a = Object.assign(document.createElement('a'), { href: url, download: f.name });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        }
        row.done = true;
        row.li.classList.add('done');
        row.btn.textContent = 'Saved';
        row.meta.textContent = fmtBytes(size);
        notifyParent('transfer-complete', { role: 'receiver', name: f.name, size });
        if (rows.every((r) => r.done)) { setStatus('All files received.', true); $('recv-actions').hidden = true; }
      },
    };
    pending.push(job);
    dc.send(JSON.stringify({ t: 'request', i }));
  }
}

// ── Boot ──────────────────────────────────────────────────────────────────
if (!window.RTCPeerConnection || !crypto.subtle) {
  fail('Your browser does not support direct transfers. Please use a current version of Chrome, Edge, Firefox or Safari.');
} else {
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9_-]{8,64})\/?$/);
  if (m) startReceiver(m[1]); else startSender();
}
