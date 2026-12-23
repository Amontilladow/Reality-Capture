import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import EmailSettingsPage from './EmailSettingsPage';
import * as ei from '../../lib/api/email-integration.api';
import * as mail from '../../lib/api/mail.api';

vi.mock('../../lib/api/email-integration.api', () => ({
  getOutlookStatus: vi.fn(), getOutlookAuthorizeUrl: vi.fn(), testOutlookConnection: vi.fn(), disconnectOutlook: vi.fn(),
  getGmailStatus: vi.fn(), getGmailAuthorizeUrl: vi.fn(), testGmailConnection: vi.fn(), disconnectGmail: vi.fn(),
}));
vi.mock('../../lib/api/mail.api', () => ({ getMailStatus: vi.fn(), listMailAccounts: vi.fn(), removeMailAccount: vi.fn() }));
vi.mock('../../components/mail/AddAccountModal', () => ({
  AddAccountModal: ({ open, onAdded }: { open: boolean; onAdded: () => void }) => (open ? <div role="dialog"><button onClick={onAdded}>Finish adding</button></div> : null),
}));

const original = window.location;

function card(name: string) {
  return screen.getByRole('heading', { name }).parentElement!.parentElement as HTMLElement;
}

function renderPage(route = '/settings/email') {
  return renderWithProviders(<EmailSettingsPage />, { route, path: '/settings/email' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ei.getOutlookStatus).mockResolvedValue({ status: 'connected', connectedEmail: 'moe@m4.test' } as never);
  vi.mocked(ei.getGmailStatus).mockResolvedValue({ status: 'not_connected' } as never);
  vi.mocked(mail.getMailStatus).mockResolvedValue({ enabled: true });
  vi.mocked(mail.listMailAccounts).mockResolvedValue([
    { id: 'a1', provider: 'imap', email: 'site@m4.test', label: null, status: 'authorization_required', lastUsedAt: null, createdAt: '' },
  ]);
});
afterEach(() => Object.defineProperty(window, 'location', { value: original, configurable: true }));

describe('EmailSettingsPage', () => {
  it('lists mailboxes and disconnects one', async () => {
    vi.mocked(mail.removeMailAccount).mockResolvedValue({ disconnected: true });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('site@m4.test')).toBeInTheDocument();
    expect(screen.getByText('Reconnect needed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Mail' })).toHaveAttribute('href', '/mail');
    const row = screen.getByText('site@m4.test').closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(vi.mocked(mail.removeMailAccount).mock.calls[0][0]).toBe('a1'));
    expect(await screen.findByText('Mailbox disconnected and its saved credentials deleted.')).toBeInTheDocument();
  });

  it('hides the mailbox section when mail is switched off', async () => {
    vi.mocked(mail.getMailStatus).mockResolvedValue({ enabled: false });
    renderPage();
    await screen.findByText('moe@m4.test');
    expect(screen.queryByText('Your mailboxes')).not.toBeInTheDocument();
    expect(mail.listMailAccounts).not.toHaveBeenCalled();
  });

  it('adds a mailbox through the modal', async () => {
    vi.mocked(mail.listMailAccounts).mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('No mailbox connected yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add mailbox' }));
    await user.click(screen.getByRole('button', { name: 'Finish adding' }));
    expect(await screen.findByText('Mailbox connected.')).toBeInTheDocument();
  });

  it('shows each send-only provider and tests and disconnects Outlook', async () => {
    vi.mocked(ei.testOutlookConnection).mockResolvedValue({ ok: false, error: 'Token revoked' } as never);
    vi.mocked(ei.disconnectOutlook).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderPage();
    const outlook = card('Microsoft Outlook');
    expect(await within(outlook).findByText('moe@m4.test')).toBeInTheDocument();
    expect(within(outlook).getByText('Connected')).toBeInTheDocument();
    const gmail = card('Google Gmail');
    expect(await within(gmail).findByRole('button', { name: 'Connect Google Gmail' })).toBeInTheDocument();
    await user.click(within(outlook).getByRole('button', { name: 'Test connection' }));
    expect(await within(outlook).findByText('Token revoked')).toBeInTheDocument();
    await user.click(within(outlook).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(ei.disconnectOutlook).toHaveBeenCalled());
  });

  it('starts the Gmail OAuth redirect', async () => {
    Object.defineProperty(window, 'location', { value: { ...original, href: '' }, configurable: true });
    vi.mocked(ei.getGmailAuthorizeUrl).mockResolvedValue({ url: 'https://accounts.google.com/o/oauth2' } as never);
    const user = userEvent.setup();
    renderPage();
    const gmail = card('Google Gmail');
    await user.click(await within(gmail).findByRole('button', { name: 'Connect Google Gmail' }));
    await waitFor(() => expect(window.location.href).toBe('https://accounts.google.com/o/oauth2'));
  });

  it('reports the OAuth outcome from the callback redirect', async () => {
    renderPage('/settings/email?gmail=declined');
    expect(await screen.findByText('Connection cancelled')).toBeInTheDocument();
    expect(screen.getByText(/You declined the Google consent request, so Gmail was not connected/)).toBeInTheDocument();
  });

  it('shows a provider error message', async () => {
    vi.mocked(ei.getGmailStatus).mockResolvedValue({ status: 'error', lastErrorMessage: 'Refresh failed' } as never);
    renderPage('/settings/email?outlook=connected');
    expect(await screen.findByText('Outlook connected')).toBeInTheDocument();
    expect(await screen.findByText('Refresh failed')).toBeInTheDocument();
  });
});
