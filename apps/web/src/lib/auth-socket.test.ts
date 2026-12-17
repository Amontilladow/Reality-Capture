import { beforeEach, describe, expect, it, vi } from 'vitest';

const ioMock = vi.hoisted(() => vi.fn());
vi.mock('socket.io-client', () => ({ io: ioMock }));
vi.mock('./api/client', () => ({ refreshAccessToken: vi.fn() }));

import { useAuthStore } from '../store/auth.store';
import { createAuthSocket } from './auth-socket';

function fakeSocket() {
  return { on: vi.fn(), disconnect: vi.fn() };
}

describe('createAuthSocket', () => {
  beforeEach(() => {
    ioMock.mockReset();
    ioMock.mockImplementation(() => fakeSocket());
    useAuthStore.setState({ accessToken: 'token-1' });
  });

  it('does not connect until something subscribes', () => {
    const socket = createAuthSocket('/test');
    expect(ioMock).not.toHaveBeenCalled();
    expect(socket.getSnapshot()).toBeNull();

    const listener = vi.fn();
    socket.subscribe(listener);
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(ioMock.mock.calls[0][0]).toMatch(/\/test$/);
    expect(ioMock.mock.calls[0][1]).toMatchObject({ auth: { token: 'token-1' } });
    expect(socket.getSnapshot()).not.toBeNull();
    expect(listener).toHaveBeenCalled();
  });

  it('replaces the socket when the token changes and drops it on sign-out', () => {
    const socket = createAuthSocket('/test');
    socket.subscribe(() => undefined);
    const first = socket.getSnapshot();
    ioMock.mockClear();

    useAuthStore.setState({ accessToken: 'token-2' });
    expect(first?.disconnect).toHaveBeenCalled();
    expect(ioMock).toHaveBeenCalledWith(expect.stringMatching(/\/test$/), expect.objectContaining({ auth: { token: 'token-2' } }));
    expect(socket.getSnapshot()).not.toBe(first);

    useAuthStore.setState({ accessToken: null });
    expect(socket.getSnapshot()).toBeNull();
  });
});
