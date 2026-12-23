import type { AuthenticatedUser } from '@engineeringos/types';
import { ChatController, ProjectChatController } from './chat.controller';
import type { ChatService } from './chat.service';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('chat controllers', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'project_manager' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  beforeEach(() => { svc = stub(); });

  it('ProjectChatController.messages passes tenant, caller and role so the service can check channel access', async () => {
    svc.getProjectChannelHistory.mockResolvedValueOnce({ data: [{ id: 'm1' }], page: 2, perPage: 50, total: 51, totalPages: 2 });
    const ctrl = new ProjectChatController(svc as unknown as ChatService);
    const q = { page: 2, perPage: 50 } as never;
    expect(await ctrl.messages(u, 'p1', q)).toEqual({ data: [{ id: 'm1' }], meta: { page: 2, perPage: 50, total: 51, totalPages: 2 }, error: null });
    expect(svc.getProjectChannelHistory).toHaveBeenCalledWith('c1', 'u1', 'project_manager', 'p1', q);
  });

  describe('ChatController', () => {
    let ctrl: ChatController;
    beforeEach(() => { ctrl = new ChatController(svc as unknown as ChatService); });

    it('dmThreads and unreadCount are scoped to the caller', async () => {
      expect(await ctrl.dmThreads(u)).toEqual({ data: { from: 'getDmThreads', args: ['c1', 'u1'] }, error: null });
      expect(await ctrl.unreadCount(u)).toEqual({ data: { from: 'getUnreadCount', args: ['c1', 'u1'] }, error: null });
    });

    it('dmMessages puts the channel id beside the messages in data, keeping meta the plain page counters', async () => {
      svc.getDmHistory.mockResolvedValueOnce({ channelId: 'ch1', data: [{ id: 'm1' }], page: 1, perPage: 50, total: 1, totalPages: 1 });
      const q = { page: 1 } as never;
      expect(await ctrl.dmMessages(u, 'u2', q)).toEqual({
        data: { channelId: 'ch1', messages: [{ id: 'm1' }] },
        meta: { page: 1, perPage: 50, total: 1, totalPages: 1 },
        error: null,
      });
      expect(svc.getDmHistory).toHaveBeenCalledWith('c1', 'u1', 'u2', q);
    });

    it('markRead marks the given channel read for the caller', async () => {
      const res = await ctrl.markRead(u, { channelType: 'dm', channelId: 'ch1' } as never);
      expect(svc.markRead).toHaveBeenCalledWith('c1', 'u1', 'dm', 'ch1');
      expect(res).toEqual({ data: { from: 'markRead', args: ['c1', 'u1', 'dm', 'ch1'] }, error: null });
    });
  });
});
