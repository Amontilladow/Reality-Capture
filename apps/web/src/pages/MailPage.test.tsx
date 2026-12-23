import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import MailPage from './MailPage';
import * as mail from '../lib/api/mail.api';

vi.mock('../lib/api/mail.api', () => ({
  archiveMailMessage: vi.fn(), downloadMailAttachment: vi.fn(), getMailMessage: vi.fn(), getMailStatus: vi.fn(), getMicrosoftAuthorizeUrl: vi.fn(),
  listMailAccounts: vi.fn(), listMailFolders: vi.fn(), listMailMessages: vi.fn(), removeMailAccount: vi.fn(), trashMailMessage: vi.fn(), updateMailMessage: vi.fn(),
}));
vi.mock('../components/layout/InboxSwitch', () => ({ InboxSwitch: () => null }));
vi.mock('../components/mail/MailBody', () => ({ MailBody: ({ text }: { text: string | null }) => <div data-testid="body">{text}</div> }));
vi.mock('../components/mail/ComposeModal', () => ({
  ComposeModal: ({ seed, onDone }: { seed: { mode: string; ownEmail: string } | null; onDone: (m: string) => void }) => (seed ? (
    <div role="dialog">Compose {seed.mode} as {seed.ownEmail}<button onClick={() => onDone('Message sent.')}>Finish</button></div>
  ) : null),
}));

const account = { id: 'a1', provider: 'microsoft', email: 'moe@m4.test', label: null, status: 'connected', lastUsedAt: null, createdAt: '' };
const folders = [
  { id: 'f-sent', name: 'Sent', role: 'sent', unread: 0, total: 3 },
  { id: 'f-in', name: 'INBOX', role: 'inbox', unread: 2, total: 10 },
  { id: 'f-x', name: 'Projects &amp; Bids', role: 'other', unread: 0, total: 1 },
];
const summary = { id: 'msg1', folderId: 'f-in', from: { name: 'Osama', address: 'osama@client.test' }, subject: 'IFC drawings', preview: 'Please review', receivedAt: '2026-12-14T08:00:00Z', isRead: false, isStarred: false, hasAttachments: true };
const detail = { ...summary, to: [{ address: 'moe@m4.test' }], cc: [{ address: 'aws@client.test' }], bcc: [], bodyHtml: null, bodyText: 'Rev C attached', attachments: [{ id: 'att1', name: 'A-101.pdf', contentType: 'application/pdf', size: 2 * 1048576 }] };

const original = window.location;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mail.getMailStatus).mockResolvedValue({ enabled: true });
  vi.mocked(mail.listMailAccounts).mockResolvedValue([account] as never);
  vi.mocked(mail.listMailFolders).mockResolvedValue(folders as never);
  vi.mocked(mail.listMailMessages).mockResolvedValue({ messages: [summary], nextCursor: null } as never);
  vi.mocked(mail.getMailMessage).mockResolvedValue(detail as never);
  vi.mocked(mail.updateMailMessage).mockResolvedValue({ updated: true });
  vi.mocked(mail.archiveMailMessage).mockResolvedValue({ archived: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, 'location', { value: original, configurable: true });
});

function renderPage(route = '/mail') {
  return renderWithProviders(<MailPage />, { route, path: '/mail' });
}

describe('MailPage', () => {
  it('says when mail is not enabled', async () => {
    vi.mocked(mail.getMailStatus).mockResolvedValue({ enabled: false });
    renderPage();
    expect(await screen.findByText('Mail Centre is not enabled for this workspace yet.')).toBeInTheDocument();
  });

  it('invites the user to connect a first account', async () => {
    vi.mocked(mail.listMailAccounts).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Connect your first email account' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add account' })).toHaveAttribute('href', '/projects/email-settings');
  });

  it('opens the inbox first, sorts folders by role and decodes folder names', async () => {
    renderPage();
    const aside = await screen.findByRole('complementary', { name: 'Accounts and folders' });
    await within(aside).findByText('Inbox');
    const names = within(aside).getAllByRole('button').map((b) => b.textContent);
    expect(names.indexOf('Inbox2')).toBeLessThan(names.indexOf('Sent Items'));
    expect(within(aside).getByText('Projects & Bids')).toBeInTheDocument();
    await waitFor(() => expect(mail.listMailMessages).toHaveBeenCalledWith('a1', { folderId: 'f-in', search: '', unread: false, starred: false, cursor: undefined }));
    expect(await screen.findByText('📎 IFC drawings')).toBeInTheDocument();
  });

  it('opens a message, marks it read and shows the reader actions', async () => {
    vi.mocked(mail.downloadMailAttachment).mockRejectedValue(new Error('Attachment expired'));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('📎 IFC drawings'));
    await waitFor(() => expect(mail.updateMailMessage).toHaveBeenCalledWith('a1', 'msg1', { isRead: true }));
    const reader = screen.getByRole('article', { name: 'Message' });
    expect(await within(reader).findByText('Osama <osama@client.test>')).toBeInTheDocument();
    expect(within(reader).getByText('aws@client.test')).toBeInTheDocument();
    expect(within(reader).getByTestId('body')).toHaveTextContent('Rev C attached');
    await user.click(within(reader).getByRole('button', { name: '📎 A-101.pdf · 2.0 MB' }));
    expect(await screen.findByText(/Attachment expired/)).toBeInTheDocument();
    await user.click(within(reader).getByRole('button', { name: 'Reply all' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Compose replyAll as moe@m4.test');
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText(/Message sent\./)).toBeInTheDocument();
  });

  it('stars and archives a message', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('📎 IFC drawings'));
    const reader = screen.getByRole('article', { name: 'Message' });
    await user.click(await within(reader).findByRole('button', { name: 'Star' }));
    await waitFor(() => expect(mail.updateMailMessage).toHaveBeenCalledWith('a1', 'msg1', { isStarred: true }));
    await user.click(within(reader).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(mail.archiveMailMessage).toHaveBeenCalledWith('a1', 'msg1'));
    expect(await screen.findByText(/Message archived\./)).toBeInTheDocument();
  });

  it('filters to unread and searches', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('📎 IFC drawings');
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    await waitFor(() => expect(mail.listMailMessages).toHaveBeenLastCalledWith('a1', expect.objectContaining({ unread: true })));
    await user.type(screen.getByLabelText('Search mail'), ' tender ');
    await waitFor(() => expect(mail.listMailMessages).toHaveBeenLastCalledWith('a1', expect.objectContaining({ search: 'tender' })));
  });

  it('asks a Microsoft account that needs reconnecting to sign in again', async () => {
    vi.mocked(mail.listMailAccounts).mockResolvedValue([{ ...account, status: 'authorization_required' }] as never);
    vi.mocked(mail.getMicrosoftAuthorizeUrl).mockResolvedValue({ url: 'https://login.microsoftonline.com/re' });
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { value: { ...original, assign }, configurable: true });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/This account needs to be reconnected/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compose' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Reconnect' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.microsoftonline.com/re'));
  });

  it('disconnects an account after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(mail.removeMailAccount).mockResolvedValue({ disconnected: true });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Disconnect account' }));
    expect(window.confirm).toHaveBeenCalledWith('Disconnect moe@m4.test? M4OS will delete its saved access. Your mailbox itself is not changed.');
    await waitFor(() => expect(mail.removeMailAccount).toHaveBeenCalledWith('a1'));
  });

  it('reports the Microsoft sign-in result from the redirect', async () => {
    renderPage('/mail?microsoft=declined');
    expect(await screen.findByText(/Microsoft sign-in was cancelled\./)).toBeInTheDocument();
  });
});
