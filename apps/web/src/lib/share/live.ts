import { createPeer, type Peer, Signaling } from './signaling';
import type { FileSink } from './sink';

// Live (peer-to-peer) transfer over a WebRTC data channel. File bytes go
// browser to browser; the DTLS fingerprints travel inside the encrypted
// signaling, so the channel is end-to-end authenticated even against a
// compromised server or TURN relay.

const CHUNK = 64 * 1024;            // safe message size across Chrome, Firefox, Safari
const HIGH_WATER = 8 * 1024 * 1024; // pause reading while this much is queued
const LOW_WATER = 1024 * 1024;
const SLICE = 4 * 1024 * 1024;

export interface ManifestEntry { name: string; size: number; type: string }
type Control =
  | { t: 'manifest'; files: ManifestEntry[] }
  | { t: 'request'; i: number }
  | { t: 'start'; i: number; size: number }
  | { t: 'end'; i: number }
  | { t: 'received'; i: number };

export interface ReceiverView {
  id: string;
  label: string;
  state: 'connecting' | 'connected' | 'sending' | 'done' | 'failed' | 'left';
  detail: string;
  progress: number; // 0..1 of the current file
}

function waitDrain(dc: RTCDataChannel): Promise<void> {
  if (dc.bufferedAmount <= HIGH_WATER) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { dc.removeEventListener('bufferedamountlow', done); dc.removeEventListener('close', done); resolve(); };
    dc.addEventListener('bufferedamountlow', done);
    dc.addEventListener('close', done);
  });
}

// ── Sender ────────────────────────────────────────────────────────────────
// Control messages come from the other peer; a malformed one is dropped, not thrown inside the handler.
function parseControl(data: string): Control | null {
  try {
    const msg = JSON.parse(data) as Control | null;
    return msg && typeof msg === 'object' && typeof (msg as { t?: unknown }).t === 'string' ? msg : null;
  } catch {
    return null;
  }
}

export class LiveSender {
  private sig: Signaling;
  private peers = new Map<string, { pc: Peer; dc: RTCDataChannel; view: ReceiverView; queue: Promise<void>; delivered: number }>();
  private count = 0;
  readonly manifest: ManifestEntry[];

  constructor(roomId: string, key: CryptoKey, private readonly files: File[], private readonly onChange: (receivers: ReceiverView[]) => void) {
    this.manifest = files.map((f) => ({ name: f.name.slice(0, 255), size: f.size, type: f.type }));
    this.sig = new Signaling(roomId, 'sender', key, {
      joined: ({ id, role }) => { if (role === 'receiver') void this.connect(id); },
      left: ({ id }) => this.drop(id, 'left'),
      signal: async (from, msg) => {
        const p = this.peers.get(from);
        if (!p) return;
        if (msg.t === 'answer') await p.pc.setRemote(msg.sdp);
        else if (msg.t === 'ice') await p.pc.addRemoteIce(msg.c);
      },
    });
  }

  get busy() { return [...this.peers.values()].some((p) => p.view.state === 'sending'); }

  stop() {
    this.sig.close();
    for (const p of this.peers.values()) p.pc.close();
    this.peers.clear();
  }

  private emit() { this.onChange([...this.peers.values()].map((p) => ({ ...p.view }))); }

  private drop(id: string, state: ReceiverView['state']) {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.close();
    if (p.view.state !== 'done') { p.view.state = state; p.view.detail = state === 'left' ? 'Disconnected' : p.view.detail; }
    this.emit();
  }

  private async connect(remoteId: string) {
    const pc = await createPeer(this.sig, remoteId);
    const dc = pc.createDataChannel('files', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LOW_WATER;
    const view: ReceiverView = { id: remoteId, label: `Recipient ${++this.count}`, state: 'connecting', detail: 'Connecting…', progress: 0 };
    const p = { pc, dc, view, queue: Promise.resolve(), delivered: 0 };
    this.peers.set(remoteId, p);
    this.emit();

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        view.state = 'failed';
        view.detail = 'Could not connect. Their network blocks direct transfers.';
        this.emit();
      }
    };
    dc.onopen = () => {
      view.state = 'connected';
      view.detail = 'Connected';
      dc.send(JSON.stringify({ t: 'manifest', files: this.manifest } satisfies Control));
      this.emit();
    };
    dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const msg = parseControl(e.data);
      if (!msg) return;
      if (msg.t === 'request' && Number.isInteger(msg.i) && this.files[msg.i]) {
        p.queue = p.queue.then(() => this.sendFile(p, msg.i)).catch((err) => console.error('share: send failed', err));
      } else if (msg.t === 'received' && this.files[msg.i]) {
        p.delivered += 1;
        if (p.delivered >= this.files.length) {
          view.state = 'done';
          view.detail = 'All files delivered';
          view.progress = 1;
          this.emit();
        }
      }
    };

    await pc.setLocalDescription(await pc.createOffer());
    await this.sig.send(remoteId, { t: 'offer', sdp: pc.localDescription!.toJSON() });
  }

  private async sendFile(p: { pc: Peer; dc: RTCDataChannel; view: ReceiverView }, i: number) {
    const { dc, pc, view } = p;
    const file = this.files[i];
    const max = Math.min(CHUNK, pc.sctp?.maxMessageSize || CHUNK);
    view.state = 'sending';
    dc.send(JSON.stringify({ t: 'start', i, size: file.size } satisfies Control));
    let offset = 0;
    while (offset < file.size) {
      if (dc.readyState !== 'open') return;
      const buf = new Uint8Array(await file.slice(offset, offset + SLICE).arrayBuffer());
      for (let o = 0; o < buf.length; o += max) {
        await waitDrain(dc);
        if (dc.readyState !== 'open') return;
        dc.send(buf.subarray(o, o + max));
      }
      offset += buf.length;
      view.progress = offset / file.size;
      view.detail = `${file.name}: ${Math.round(view.progress * 100)}%`;
      this.emit();
    }
    dc.send(JSON.stringify({ t: 'end', i } satisfies Control));
    view.state = 'connected';
    view.detail = `${file.name}: sent`;
    this.emit();
  }
}

// ── Receiver ──────────────────────────────────────────────────────────────
export interface LiveReceiverEvents {
  manifest: (files: ManifestEntry[]) => void;
  progress: (i: number, received: number, size: number) => void;
  fileDone: (i: number, ok: boolean) => void;
  status: (s: 'waiting' | 'no-sender' | 'connected' | 'sender-left' | 'failed') => void;
}

export class LiveReceiver {
  private sig: Signaling;
  private pc: Peer | null = null;
  private dc: RTCDataChannel | null = null;
  private senderId: string | null = null;
  private jobs = new Map<number, { sink: FileSink; received: number; size: number }>();
  private current: number | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(roomId: string, key: CryptoKey, private readonly on: LiveReceiverEvents) {
    this.sig = new Signaling(roomId, 'receiver', key, {
      hello: (peers) => {
        if (!peers.some((p) => p.role === 'sender')) this.timer = setTimeout(() => this.on.status('no-sender'), 3000);
      },
      left: ({ id }) => { if (id === this.senderId) this.on.status('sender-left'); },
      signal: async (from, msg) => {
        if (msg.t === 'offer') {
          clearTimeout(this.timer);
          this.senderId = from;
          this.pc?.close();
          const pc = await createPeer(this.sig, from);
          this.pc = pc;
          pc.ondatachannel = (e) => this.setup(e.channel);
          pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.on.status('failed'); };
          await pc.setRemote(msg.sdp);
          await pc.setLocalDescription(await pc.createAnswer());
          await this.sig.send(from, { t: 'answer', sdp: pc.localDescription!.toJSON() });
        } else if (msg.t === 'ice') {
          await this.pc?.addRemoteIce(msg.c);
        }
      },
    });
  }

  get connected() { return this.dc?.readyState === 'open'; }

  request(i: number, sink: FileSink) {
    if (!this.dc || this.dc.readyState !== 'open') throw new Error('Not connected to the sender.');
    this.jobs.set(i, { sink, received: 0, size: 0 });
    this.dc.send(JSON.stringify({ t: 'request', i } satisfies Control));
  }

  close() {
    clearTimeout(this.timer);
    this.sig.close();
    this.pc?.close();
  }

  private setup(dc: RTCDataChannel) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => this.on.status('connected');
    dc.onmessage = (e) => {
      if (typeof e.data === 'string') { const msg = parseControl(e.data); if (msg) this.control(msg); return; }
      if (this.current === null) return;
      const job = this.jobs.get(this.current)!;
      const chunk = new Uint8Array(e.data as ArrayBuffer);
      job.received += chunk.length;
      this.writeChain = this.writeChain.then(() => job.sink.write(chunk));
      this.on.progress(this.current, job.received, job.size);
    };
  }

  private control(msg: Control) {
    if (msg.t === 'manifest') this.on.manifest(msg.files);
    else if (msg.t === 'start') {
      const job = this.jobs.get(msg.i);
      if (!job) return;
      job.size = msg.size;
      this.current = msg.i;
    } else if (msg.t === 'end' && this.current === msg.i) {
      const i = msg.i;
      const job = this.jobs.get(i)!;
      this.current = null;
      this.writeChain = this.writeChain.then(async () => {
        const ok = job.received === job.size;
        if (ok) await job.sink.close(); else await job.sink.abort();
        if (ok) this.dc?.send(JSON.stringify({ t: 'received', i } satisfies Control));
        this.on.fileDone(i, ok);
      });
    }
  }
}
