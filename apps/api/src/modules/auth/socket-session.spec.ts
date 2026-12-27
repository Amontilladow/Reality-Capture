import { authenticateSocket, type SocketSessionChecks } from './socket-session';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { sessionInvalidationOff } from '../../test-utils/session-invalidation-stub';

function checks(payload: Record<string, unknown>, opts: { companyActive?: boolean; denied?: boolean } = {}): SocketSessionChecks {
  return {
    jwtService: { verifyAsync: jest.fn().mockResolvedValue(payload) },
    db: { withSystemBypass: jest.fn().mockResolvedValue(opts.companyActive === false ? [] : [{ id: 'c1' }]) },
    sessionRevocation: { isDenied: jest.fn().mockResolvedValue(opts.denied ?? false) },
  } as unknown as SocketSessionChecks;
}

const future = () => Math.floor(Date.now() / 1000) + 600;
const base = () => ({ sub: 'u1', companyId: 'c1', companyRole: 'engineer', email: 'u@example.com', exp: future() });

describe('authenticateSocket', () => {
  it('accepts a valid token for an active company', async () => {
    const session = await authenticateSocket(checks(base()), 'token');
    expect(session.user).toMatchObject({ id: 'u1', companyId: 'c1', pendingApproval: false });
  });

  it('rejects a user who is still awaiting approval, as REST does', async () => {
    await expect(authenticateSocket(checks({ ...base(), pendingApproval: true }), 'token')).rejects.toThrow(/approval/);
  });

  it('rejects an expired token, a revoked session and an inactive company', async () => {
    await expect(authenticateSocket(checks({ ...base(), exp: 1 }), 'token')).rejects.toThrow();
    await expect(authenticateSocket(checks(base(), { denied: true }), 'token')).rejects.toThrow();
    await expect(authenticateSocket(checks(base(), { companyActive: false }), 'token')).rejects.toThrow();
  });

  it('rejects a missing token', async () => {
    await expect(authenticateSocket(checks(base()), undefined)).rejects.toThrow('No token');
  });
});

describe('NotificationsGateway handshake', () => {
  it('disconnects a pending-approval user instead of joining their room', async () => {
    const c = checks({ ...base(), pendingApproval: true });
    const gateway = new NotificationsGateway(c.jwtService, c.db, c.sessionRevocation, sessionInvalidationOff());
    const client = { handshake: { auth: { token: 't' } }, join: jest.fn(), disconnect: jest.fn() };
    await gateway.handleConnection(client as never);
    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalled();
  });
});
