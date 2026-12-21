import { ConflictException, ForbiddenException, Injectable, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import { ROOM_ID_RE } from './share.constants';

type Role = 'sender' | 'receiver';
interface Peer { id: string; token: string; role: Role; send: (event: string, data: unknown) => void }

// In-memory signaling rooms for live (peer-to-peer) shares. The server only
// relays opaque payloads the browsers encrypted with the key in the share
// link's #fragment; it can neither read nor forge the WebRTC handshake, and
// no file bytes ever pass through it. A room disappears with its last peer.
// In memory by design: this needs the API to run as a single instance (it
// does; see render.yaml). Scaling out would need a shared pub/sub (Redis).
@Injectable()
export class ShareSignalingService {
  private readonly rooms = new Map<string, Map<string, Peer>>();
  readonly maxPeers = 21;
  readonly maxRooms = 5000;

  join(roomId: string, role: string, send: Peer['send']) {
    if (!ROOM_ID_RE.test(roomId)) throw new BadRequestException('Invalid share id.');
    if (role !== 'sender' && role !== 'receiver') throw new BadRequestException('Invalid role.');
    let room = this.rooms.get(roomId);
    if (!room) {
      if (this.rooms.size >= this.maxRooms) throw new ServiceUnavailableException('Sharing is busy. Please try again shortly.');
      room = new Map();
      this.rooms.set(roomId, room);
    }
    if (room.size >= this.maxPeers) throw new ConflictException('This share has too many receivers.');
    if (role === 'sender' && [...room.values()].some((p) => p.role === 'sender')) throw new ConflictException('This share already has a sender.');

    const peer: Peer = { id: randomBytes(8).toString('hex'), token: randomBytes(16).toString('hex'), role, send };
    const others = [...room.values()].map((p) => ({ id: p.id, role: p.role }));
    room.set(peer.id, peer);
    for (const p of room.values()) if (p.id !== peer.id) p.send('peer-joined', { id: peer.id, role });
    return { peer, peers: others };
  }

  leave(roomId: string, peerId: string) {
    const room = this.rooms.get(roomId);
    if (!room?.delete(peerId)) return;
    if (room.size === 0) { this.rooms.delete(roomId); return; }
    for (const p of room.values()) p.send('peer-left', { id: peerId });
  }

  relay(roomId: string, msg: { from: string; token: string; to: string; payload: string }) {
    const room = this.rooms.get(roomId);
    if (!room) throw new NotFoundException('Share not found.');
    const from = room.get(msg.from);
    if (!from || !safeEqual(from.token, msg.token)) throw new ForbiddenException('Not a member of this share.');
    const to = room.get(msg.to);
    if (!to) throw new NotFoundException('Peer has left.');
    to.send('signal', { from: msg.from, payload: msg.payload });
  }

  stats() {
    let peers = 0;
    for (const r of this.rooms.values()) peers += r.size;
    return { rooms: this.rooms.size, peers };
  }
}

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
