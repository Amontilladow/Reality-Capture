'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Rooms } = require('../lib/rooms');

const sink = () => { const ev = []; const fn = (e, d) => ev.push([e, d]); fn.events = ev; return fn; };

test('rejects invalid room ids and roles', () => {
  const r = new Rooms();
  assert.throws(() => r.join('bad id!', 'sender', sink()), { code: 'bad_room' });
  assert.throws(() => r.join('abcdefgh', 'admin', sink()), { code: 'bad_role' });
});

test('only one sender per room; receivers are announced', () => {
  const r = new Rooms();
  const s = sink();
  const { peer: sender } = r.join('room-0001', 'sender', s);
  assert.throws(() => r.join('room-0001', 'sender', sink()), { code: 'sender_exists' });
  const { peer: recv, peers } = r.join('room-0001', 'receiver', sink());
  assert.deepEqual(peers, [{ id: sender.id, role: 'sender' }]);
  assert.deepEqual(s.events.at(-1), ['peer-joined', { id: recv.id, role: 'receiver' }]);
});

test('relay requires the peer token and delivers to the target only', () => {
  const r = new Rooms();
  const s = sink(); const v = sink();
  const { peer: a } = r.join('room-0002', 'sender', s);
  const { peer: b } = r.join('room-0002', 'receiver', v);
  assert.throws(() => r.relay('room-0002', { from: a.id, token: 'nope', to: b.id, payload: 'x' }), { code: 'bad_token' });
  r.relay('room-0002', { from: a.id, token: a.token, to: b.id, payload: 'ciphertext' });
  assert.deepEqual(v.events.at(-1), ['signal', { from: a.id, payload: 'ciphertext' }]);
});

test('room is removed when the last peer leaves', () => {
  const r = new Rooms();
  const s = sink();
  const { peer: a } = r.join('room-0003', 'sender', sink());
  const { peer: b } = r.join('room-0003', 'receiver', s);
  r.leave('room-0003', a.id);
  assert.deepEqual(s.events.at(-1), ['peer-left', { id: a.id }]);
  r.leave('room-0003', b.id);
  assert.equal(r.stats().rooms, 0);
});

test('room size cap', () => {
  const r = new Rooms({ maxPeers: 2 });
  r.join('room-0004', 'sender', sink());
  r.join('room-0004', 'receiver', sink());
  assert.throws(() => r.join('room-0004', 'receiver', sink()), { code: 'room_full' });
});
