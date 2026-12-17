import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatWidget } from './ChatWidget';
import { setChatPanelOpen } from '../../lib/chat-panel';
import { useAuthStore } from '../../store/auth.store';

const chat = vi.hoisted(() => ({
  listProjectChatMessages: vi.fn(), listDmThreads: vi.fn(), listDmMessages: vi.fn(), markChatRead: vi.fn(), getChatUnreadCount: vi.fn(),
}));
vi.mock('../../lib/api/chat.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/chat.api')>()), ...chat }));
vi.mock('../../lib/api/users.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/users.api')>()), listUsers: vi.fn().mockResolvedValue({ data: [] }) }));
vi.mock('../../lib/chat-socket', () => ({ subscribeToChatSocket: () => () => undefined, getChatSocketSnapshot: () => null }));

const msg = (id: string, channelId: string, body: string) => ({ id, channelType: 'dm' as const, channelId, fromUserId: 'u-other', fromUserName: 'Other', body, createdAt: '2026-12-17T10:00:00Z' });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function renderWidget() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><ChatWidget /></MemoryRouter></QueryClientProvider>);
}

describe('ChatWidget channel switching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ accessToken: 't', user: { id: 'me' } as never });
    setChatPanelOpen(true);
    chat.markChatRead.mockResolvedValue(undefined);
    chat.listDmThreads.mockResolvedValue([
      { channelId: 'ch-a', otherUserId: 'alice', otherUserName: 'Alice', unread: false },
      { channelId: 'ch-b', otherUserId: 'bob', otherUserName: 'Bob', unread: false },
    ]);
  });

  it('ignores a slow history response for a channel the user already left', async () => {
    const alice = deferred<{ data: { channelId: string; messages: ReturnType<typeof msg>[] } }>();
    chat.listDmMessages.mockImplementation((userId: string) =>
      userId === 'alice' ? alice.promise : Promise.resolve({ data: { channelId: 'ch-b', messages: [msg('b1', 'ch-b', 'hello from bob')] } }));
    const user = userEvent.setup();
    renderWidget();

    await user.click(await screen.findByRole('button', { name: /Alice/ }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(await screen.findByRole('button', { name: /Bob/ }));
    expect(await screen.findByText('hello from bob')).toBeInTheDocument();

    await act(async () => { alice.resolve({ data: { channelId: 'ch-a', messages: [msg('a1', 'ch-a', 'stale alice message')] } }); });

    expect(screen.getByText('hello from bob')).toBeInTheDocument();
    expect(screen.queryByText('stale alice message')).not.toBeInTheDocument();
    expect(chat.markChatRead).not.toHaveBeenCalledWith(expect.objectContaining({ channelId: 'ch-a' }));
  });

  it('shows a load failure instead of an empty conversation', async () => {
    chat.listDmMessages.mockRejectedValue(new Error('Network down'));
    const user = userEvent.setup();
    renderWidget();

    await user.click(await screen.findByRole('button', { name: /Alice/ }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not load messages'));
    expect(screen.queryByText(/No messages yet/)).not.toBeInTheDocument();
  });
});
