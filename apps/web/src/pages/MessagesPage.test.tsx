import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import { useAuthStore } from '../store/auth.store';
import MessagesPage from './MessagesPage';
import * as msg from '../lib/api/messaging.api';
import { listUsers } from '../lib/api/users.api';
import { listProjects } from '../lib/api/projects.api';

vi.mock('../lib/api/messaging.api', async (orig) => ({
  ...(await orig<typeof import('../lib/api/messaging.api')>()),
  listInbox: vi.fn(), listSent: vi.fn(), getThread: vi.fn(), sendMessage: vi.fn(), replyToThread: vi.fn(), markThreadRead: vi.fn(),
}));
vi.mock('../lib/api/users.api', () => ({ listUsers: vi.fn() }));
vi.mock('../lib/api/projects.api', () => ({ listProjects: vi.fn() }));
vi.mock('../components/layout/InboxSwitch', () => ({ InboxSwitch: () => null }));
vi.mock('../components/email/EmailHistoryList', () => ({ EmailHistoryList: ({ projectId }: { projectId: string }) => <div>Email history for {projectId}</div> }));

const now = new Date().toISOString();

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'me', firstName: 'Moe' } as never });
  vi.mocked(msg.listInbox).mockResolvedValue({ data: [
    { threadId: 'th1', subject: 'IFC drawings', bodySnippet: 'Please review rev C', fromUserName: 'Osama', createdAt: now, unread: true },
    { threadId: 'th2', subject: 'Site visit', body: 'Tomorrow 9am', fromUserName: undefined, createdAt: now, unread: false },
  ] } as never);
  vi.mocked(msg.listSent).mockResolvedValue({ data: [] } as never);
  vi.mocked(msg.markThreadRead).mockResolvedValue({} as never);
  vi.mocked(msg.getThread).mockResolvedValue([
    { id: 'm1', subject: 'IFC drawings', body: 'Please review rev C', fromUserName: 'Osama', createdAt: now },
  ] as never);
  vi.mocked(msg.replyToThread).mockResolvedValue({} as never);
  vi.mocked(msg.sendMessage).mockResolvedValue({} as never);
  vi.mocked(listUsers).mockResolvedValue({ data: [
    { id: 'me', firstName: 'Moe', lastName: '', email: 'moe@m4.test' },
    { id: 'u2', firstName: 'Ali', lastName: 'Hamad', email: 'ali@m4.test' },
    { id: 'u3', firstName: '', lastName: '', email: 'aws@m4.test' },
  ] } as never);
});

function renderPage(route = '/messages') {
  return renderWithProviders(<MessagesPage />, { route, path: '/messages' });
}

describe('MessagesPage', () => {
  it('lists inbox threads with snippets and unknown senders', async () => {
    renderPage();
    expect(await screen.findByText('IFC drawings')).toBeInTheDocument();
    expect(screen.getByText('Please review rev C')).toBeInTheDocument();
    expect(screen.getByText('Tomorrow 9am')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(msg.listInbox).toHaveBeenCalledWith({ perPage: 100 });
  });

  it('opens an unread thread, marks it read and sends a reply', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('IFC drawings'));
    expect(msg.markThreadRead).toHaveBeenCalledWith('th1');
    expect(await screen.findByRole('heading', { name: 'IFC drawings' })).toBeInTheDocument();
    expect(msg.getThread).toHaveBeenCalledWith('th1');
    const reply = screen.getByRole('button', { name: 'Reply' });
    expect(reply).toBeDisabled();
    await user.type(screen.getByPlaceholderText('Write a reply…'), '  Reviewed, OK  ');
    await user.click(reply);
    await waitFor(() => expect(msg.replyToThread).toHaveBeenCalledWith('th1', 'Reviewed, OK'));
    await waitFor(() => expect(screen.getByPlaceholderText('Write a reply…')).toHaveValue(''));
    await user.click(screen.getByRole('button', { name: 'Back to inbox' }));
    expect(await screen.findByText('Site visit')).toBeInTheDocument();
  });

  it('does not mark an already-read thread and shows an empty thread state', async () => {
    vi.mocked(msg.getThread).mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Site visit'));
    expect(msg.markThreadRead).not.toHaveBeenCalled();
    expect(await screen.findByText('This thread has no messages.')).toBeInTheDocument();
  });

  it('shows the empty sent box', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('IFC drawings');
    await user.click(screen.getByRole('button', { name: 'Sent' }));
    expect(await screen.findByText('No sent messages yet.')).toBeInTheDocument();
  });

  it('picks a project for the email history tab', async () => {
    vi.mocked(listProjects).mockResolvedValue({ data: [{ id: 'p1', name: 'YBV' }] } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Email History' }));
    expect(await screen.findByText('Pick a project above to see its email history.')).toBeInTheDocument();
    expect(listProjects).toHaveBeenCalledWith({ perPage: 200 });
    await user.click(screen.getByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: 'YBV' }));
    expect(screen.getByText('Email history for p1')).toBeInTheDocument();
  });

  it('composes a message to chosen colleagues, never to oneself', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: '+ Compose' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Ali Hamad (ali@m4.test)')).toBeInTheDocument();
    expect(within(dialog).getByText('aws@m4.test')).toBeInTheDocument();
    expect(within(dialog).queryByText(/moe@m4.test/)).not.toBeInTheDocument();
    const send = within(dialog).getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByLabelText('Ali Hamad (ali@m4.test)'));
    const [subject] = within(dialog).getAllByRole('textbox');
    await user.type(subject, 'Commencement date');
    await user.type(within(dialog).getAllByRole('textbox')[1], 'Need IFC set');
    await user.click(send);
    await waitFor(() => expect(msg.sendMessage).toHaveBeenCalledWith({ subject: 'Commencement date', body: 'Need IFC set', recipientUserIds: ['u2'] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
