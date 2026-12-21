import { API_BASE } from '../api/client';
import { open, seal } from './crypto';

export interface SignalHandlers {
  hello?: (peers: { id: string; role: string }[]) => void;
  joined?: (peer: { id: string; role: string }) => void;
  left?: (peer: { id: string }) => void;
  signal?: (from: string, msg: SignalMessage) => void | Promise<void>;
  closed?: () => void;
}
export type SignalMessage =
  | { t: 'offer'; sdp: RTCSessionDescriptionInit }
  | { t: 'answer'; sdp: RTCSessionDescriptionInit }
  | { t: 'ice'; c: RTCIceCandidateInit };

// Signaling over the API: Server-Sent Events down, POST up. Every message is
// AES-GCM sealed with the link key, so the API relays ciphertext it can't read
// or forge. Messages are handled strictly in arrival order, so an ICE
// candidate is never processed before the offer that creates its connection.
export class Signaling {
  private es: EventSource;
  private me: string | null = null;
  private token: string | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly roomId: string, role: 'sender' | 'receiver', private readonly key: CryptoKey, handlers: SignalHandlers) {
    this.es = new EventSource(`${API_BASE}/share/rooms/${roomId}/events?role=${role}`);
    this.es.addEventListener('hello', (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      this.me = d.peerId;
      this.token = d.token;
      handlers.hello?.(d.peers);
    });
    this.es.addEventListener('peer-joined', (e) => handlers.joined?.(JSON.parse((e as MessageEvent).data)));
    this.es.addEventListener('peer-left', (e) => handlers.left?.(JSON.parse((e as MessageEvent).data)));
    this.es.addEventListener('signal', (e) => {
      const { from, payload } = JSON.parse((e as MessageEvent).data);
      this.chain = this.chain.then(async () => {
        let msg: SignalMessage;
        try { msg = await open<SignalMessage>(key, payload); } catch { return; } // wrong key or forged: drop
        await handlers.signal?.(from, msg);
      }).catch((err) => console.warn('share: signal handling failed', err));
    });
    this.es.onerror = () => { if (this.es.readyState === EventSource.CLOSED) handlers.closed?.(); };
  }

  async send(to: string, msg: SignalMessage): Promise<void> {
    if (!this.me || !this.token) return;
    await fetch(`${API_BASE}/share/rooms/${this.roomId}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.me, token: this.token, to, payload: await seal(this.key, msg) }),
    }).catch(() => undefined);
  }

  close() { this.es.close(); }
}

let iceConfig: Promise<RTCIceServer[]> | null = null;
export function getIceServers(): Promise<RTCIceServer[]> {
  iceConfig ??= fetch(`${API_BASE}/share/config`)
    .then((r) => r.json())
    .then((r) => (r?.data?.iceServers ?? []) as RTCIceServer[])
    .catch(() => {
      iceConfig = null;
      return [{ urls: ['stun:stun.l.google.com:19302'] }];
    });
  return iceConfig;
}

export interface Peer extends RTCPeerConnection {
  setRemote(sdp: RTCSessionDescriptionInit): Promise<void>;
  addRemoteIce(c: RTCIceCandidateInit): Promise<void>;
}

/** RTCPeerConnection that buffers ICE candidates arriving before the remote description. */
export async function createPeer(sig: Signaling, remoteId: string): Promise<Peer> {
  const pc = new RTCPeerConnection({ iceServers: await getIceServers() }) as Peer;
  pc.onicecandidate = (e) => { if (e.candidate) void sig.send(remoteId, { t: 'ice', c: e.candidate.toJSON() }); };
  const early: RTCIceCandidateInit[] = [];
  pc.addRemoteIce = async (c) => {
    if (pc.remoteDescription) await pc.addIceCandidate(c).catch(() => undefined);
    else early.push(c);
  };
  pc.setRemote = async (sdp) => {
    await pc.setRemoteDescription(sdp);
    for (const c of early.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
  };
  return pc;
}
