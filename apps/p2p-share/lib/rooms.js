'use strict';
/**
 * In-memory signaling rooms.
 *
 * The server only relays opaque, client-encrypted blobs between peers of a
 * room. It never sees file data (that travels peer-to-peer over WebRTC) and it
 * cannot read or forge signaling messages (they are AES-GCM encrypted with a
 * key that lives only in the share link's #fragment, which browsers never send
 * to a server).
 *
 * A room holds at most one sender and up to `maxPeers - 1` receivers. The room
 * disappears when its last peer disconnects, so a link dies with the sender's
 * tab, exactly like a live peer-to-peer share should.
 */
const crypto = require('node:crypto');

const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ROLES = new Set(['sender', 'receiver']);

class RoomError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

class Rooms {
  constructor({ maxPeers = 21, maxRooms = 10000 } = {}) {
    this.maxPeers = maxPeers;
    this.maxRooms = maxRooms;
    /** @type {Map<string, Map<string, {id:string, token:string, role:string, send:(event:string, data:any)=>void}>>} */
    this.rooms = new Map();
  }

  static validRoomId(id) {
    return typeof id === 'string' && ROOM_ID_RE.test(id);
  }

  /**
   * Adds a peer. `send(event, data)` pushes an event to that peer's stream.
   * Returns { peer, peers } where peers lists the others already present.
   */
  join(roomId, role, send) {
    if (!Rooms.validRoomId(roomId)) throw new RoomError(400, 'bad_room', 'Invalid room id');
    if (!ROLES.has(role)) throw new RoomError(400, 'bad_role', 'Invalid role');

    let room = this.rooms.get(roomId);
    if (!room) {
      // A receiver may open the link before the sender's stream is up; the
      // room is created either way so the UI can show "waiting for sender".
      if (this.rooms.size >= this.maxRooms) throw new RoomError(503, 'busy', 'Server is at capacity');
      room = new Map();
      this.rooms.set(roomId, room);
    }
    if (room.size >= this.maxPeers) throw new RoomError(409, 'room_full', 'This share has too many receivers');
    if (role === 'sender' && [...room.values()].some((p) => p.role === 'sender')) {
      throw new RoomError(409, 'sender_exists', 'This share already has a sender');
    }

    const peer = {
      id: crypto.randomBytes(8).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      role,
      send,
    };
    const others = [...room.values()].map((p) => ({ id: p.id, role: p.role }));
    room.set(peer.id, peer);
    for (const p of room.values()) {
      if (p.id !== peer.id) p.send('peer-joined', { id: peer.id, role });
    }
    return { peer, peers: others };
  }

  leave(roomId, peerId) {
    const room = this.rooms.get(roomId);
    if (!room || !room.has(peerId)) return;
    room.delete(peerId);
    if (room.size === 0) {
      this.rooms.delete(roomId);
      return;
    }
    for (const p of room.values()) p.send('peer-left', { id: peerId });
  }

  /** Relays an opaque payload from one authenticated peer to another. */
  relay(roomId, { from, token, to, payload }) {
    const room = this.rooms.get(roomId);
    if (!room) throw new RoomError(404, 'no_room', 'Share not found');
    const sender = room.get(from);
    if (!sender || typeof token !== 'string' || !safeEqual(sender.token, token)) {
      throw new RoomError(403, 'bad_token', 'Not a member of this share');
    }
    const target = room.get(to);
    if (!target) throw new RoomError(404, 'no_peer', 'Peer has left');
    if (typeof payload !== 'string' || payload.length === 0) {
      throw new RoomError(400, 'bad_payload', 'Payload must be a non-empty string');
    }
    target.send('signal', { from, payload });
  }

  stats() {
    let peers = 0;
    for (const r of this.rooms.values()) peers += r.size;
    return { rooms: this.rooms.size, peers };
  }
}

function safeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = { Rooms, RoomError };
