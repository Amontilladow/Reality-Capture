import type { AuthenticatedUser } from '@engineeringos/types';
import { AiConnectionsController } from './ai-connections.controller';
import type { AiConnectionsService } from './ai-connections.service';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('AiConnectionsController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: AiConnectionsController;
  beforeEach(() => {
    svc = stub();
    ctrl = new AiConnectionsController(svc as unknown as AiConnectionsService);
  });

  it('status, connect and test act on the caller\'s own personal connection', async () => {
    expect(await ctrl.getStatus(u)).toEqual({ data: { from: 'getStatus', args: ['c1', 'u1'] }, error: null });
    const dto = { provider: 'anthropic', apiKey: 'k' } as never;
    expect(await ctrl.connect(u, dto)).toEqual({ data: { from: 'connect', args: ['c1', 'u1', dto] }, error: null });
    expect(await ctrl.testConnection(u)).toEqual({ data: { from: 'testConnection', args: ['c1', 'u1'] }, error: null });
  });

  it('disconnect removes the caller\'s credentials and reports connected: false', async () => {
    expect(await ctrl.disconnect(u)).toEqual({ data: { connected: false }, error: null });
    expect(svc.disconnect).toHaveBeenCalledWith('c1', 'u1');
  });
});
