import { ShareSignalingService } from './share-signaling.service';

const sink = () => { const events: [string, unknown][] = []; const fn = (e: string, d: unknown) => { events.push([e, d]); }; return Object.assign(fn, { events }); };

describe('ShareSignalingService', () => {
  it('rejects bad ids/roles and a second sender', () => {
    const s = new ShareSignalingService();
    expect(() => s.join('bad id', 'sender', sink())).toThrow();
    expect(() => s.join('room-0001', 'admin', sink())).toThrow();
    s.join('room-0001', 'sender', sink());
    expect(() => s.join('room-0001', 'sender', sink())).toThrow(/already has a sender/);
  });
  it('announces peers and relays only with the right token', () => {
    const s = new ShareSignalingService();
    const a = sink(); const b = sink();
    const { peer: pa } = s.join('room-0002', 'sender', a);
    const { peer: pb, peers } = s.join('room-0002', 'receiver', b);
    expect(peers).toEqual([{ id: pa.id, role: 'sender' }]);
    expect(a.events.at(-1)).toEqual(['peer-joined', { id: pb.id, role: 'receiver' }]);
    expect(() => s.relay('room-0002', { from: pa.id, token: 'f'.repeat(32), to: pb.id, payload: 'x' })).toThrow(/Not a member/);
    s.relay('room-0002', { from: pa.id, token: pa.token, to: pb.id, payload: 'sealed' });
    expect(b.events.at(-1)).toEqual(['signal', { from: pa.id, payload: 'sealed' }]);
  });
  it('drops the room with its last peer', () => {
    const s = new ShareSignalingService();
    const b = sink();
    const { peer: pa } = s.join('room-0003', 'sender', sink());
    const { peer: pb } = s.join('room-0003', 'receiver', b);
    s.leave('room-0003', pa.id);
    expect(b.events.at(-1)).toEqual(['peer-left', { id: pa.id }]);
    s.leave('room-0003', pb.id);
    expect(s.stats()).toEqual({ rooms: 0, peers: 0 });
  });
});
