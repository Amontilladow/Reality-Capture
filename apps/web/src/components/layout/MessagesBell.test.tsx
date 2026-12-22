import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({
  listInbox: vi.fn(), getUnreadMessageCount: vi.fn(), markThreadRead: vi.fn(),
  getChatUnreadCount: vi.fn(), getMailStatus: vi.fn(), setChatPanelOpen: vi.fn(),
}));
vi.mock('../../lib/api/messaging.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/messaging.api')>()),
  listInbox: api.listInbox, getUnreadMessageCount: api.getUnreadMessageCount, markThreadRead: api.markThreadRead,
}));
vi.mock('../../lib/api/chat.api', () => ({ getChatUnreadCount: api.getChatUnreadCount }));
vi.mock('../../lib/api/mail.api', () => ({ getMailStatus: api.getMailStatus }));
vi.mock('../../lib/chat-panel', () => ({ setChatPanelOpen: api.setChatPanelOpen }));

import { MessagesBell } from './MessagesBell';

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname}{loc.search}</div>;
}

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>
        <MessagesBell />
        <Routes><Route path="*" element={<Where />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const threads = [
  { threadId: 't1', subject: 'Sleeve clash', bodySnippet: 'Please check the sleeve at grid C4', fromUserName: 'Rahul', createdAt: new Date().toISOString(), unread: true },
  { threadId: 't2', subject: 'Old note', body: 'Done', createdAt: new Date().toISOString(), unread: false },
];

describe('MessagesBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getUnreadMessageCount.mockResolvedValue({ count: 2 });
    api.getChatUnreadCount.mockResolvedValue({ count: 3 });
    api.getMailStatus.mockResolvedValue({ enabled: false });
    api.listInbox.mockResolvedValue({ data: threads, meta: {} });
    api.markThreadRead.mockResolvedValue({});
  });

  it('adds inbox and chat unread counts into the button label', async () => {
    renderIt();
    expect(await screen.findByRole('button', { name: 'Messages, 5 unread' })).toBeInTheDocument();
  });

  it('labels the button plainly when nothing is unread and does not load the list until opened', async () => {
    api.getUnreadMessageCount.mockResolvedValue({ count: 0 });
    api.getChatUnreadCount.mockResolvedValue({ count: 0 });
    renderIt();
    await waitFor(() => expect(api.getChatUnreadCount).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-expanded', 'false');
    expect(api.listInbox).not.toHaveBeenCalled();
  });

  it('opens the inbox preview with sender, subject and the chat count', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: 'Messages, 5 unread' }));
    expect(api.listInbox).toHaveBeenCalledWith({ perPage: 5 });
    expect(await screen.findByText('Rahul')).toBeInTheDocument();
    expect(screen.getByText('Please check the sleeve at grid C4')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('3 new')).toBeInTheDocument();
    expect(screen.queryByText('Email in M4OS')).not.toBeInTheDocument();
  });

  it('marks an unread thread read and navigates to it', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: /Messages/ }));
    await userEvent.click(await screen.findByText('Rahul'));
    await waitFor(() => expect(api.markThreadRead).toHaveBeenCalled());
    expect(api.markThreadRead.mock.calls[0][0]).toBe('t1');
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/messages?threadId=t1');
    expect(screen.queryByText('Inbox')).not.toBeInTheDocument();
  });

  it('does not mark an already-read thread', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: /Messages/ }));
    await userEvent.click(await screen.findByText('Unknown'));
    expect(api.markThreadRead).not.toHaveBeenCalled();
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/messages?threadId=t2');
  });

  it('shows an empty state, opens team chat, and offers email in M4OS when mail is enabled', async () => {
    api.listInbox.mockResolvedValue({ data: [], meta: {} });
    api.getMailStatus.mockResolvedValue({ enabled: true });
    renderIt();
    await waitFor(() => expect(api.getMailStatus).toHaveBeenCalled());
    await userEvent.click(await screen.findByRole('button', { name: /Messages/ }));
    expect(await screen.findByText('No messages yet.')).toBeInTheDocument();
    await userEvent.click(await screen.findByText('Email in M4OS'));
    expect(screen.getByTestId('where')).toHaveTextContent('/mail');
    await userEvent.click(screen.getByRole('button', { name: /Messages/ }));
    await userEvent.click(await screen.findByText('Team chat'));
    expect(api.setChatPanelOpen).toHaveBeenCalledWith(true);
  });

  it('Open inbox goes to the messages page', async () => {
    renderIt();
    await userEvent.click(await screen.findByRole('button', { name: /Messages/ }));
    await userEvent.click(screen.getByText('Open inbox'));
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/messages');
  });
});
