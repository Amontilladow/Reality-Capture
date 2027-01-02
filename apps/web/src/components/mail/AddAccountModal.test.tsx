import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { AddAccountModal } from './AddAccountModal';
import { addImapAccount, addOpenInboxAccount, getMailStatus, getMicrosoftAuthorizeUrl } from '../../lib/api/mail.api';
import { pick } from '../../test/pick';

vi.mock('../../lib/api/mail.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/mail.api')>()),
  addImapAccount: vi.fn(), getMicrosoftAuthorizeUrl: vi.fn(), addOpenInboxAccount: vi.fn(), getMailStatus: vi.fn(async () => ({ enabled: true })),
}));

const original = window.location;
const assign = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { value: { ...original, assign }, configurable: true });
});
afterEach(() => Object.defineProperty(window, 'location', { value: original, configurable: true }));

function renderModal() {
  const onAdded = vi.fn();
  renderWithProviders(<AddAccountModal open onClose={vi.fn()} onAdded={onAdded} />);
  return { onAdded };
}

describe('AddAccountModal', () => {
  it('sends Microsoft 365 users to Microsoft sign-in', async () => {
    vi.mocked(getMicrosoftAuthorizeUrl).mockResolvedValue({ url: 'https://login.microsoftonline.com/x' });
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByRole('tab', { name: 'Microsoft 365' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('button', { name: 'Continue with Microsoft' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://login.microsoftonline.com/x'));
  });

  it('shows a Microsoft error', async () => {
    vi.mocked(getMicrosoftAuthorizeUrl).mockRejectedValue(new Error('Mail is not configured'));
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('button', { name: 'Continue with Microsoft' }));
    expect(await screen.findByText('Mail is not configured')).toBeInTheDocument();
  });

  it('connects Gmail with the preset servers', async () => {
    vi.mocked(addImapAccount).mockResolvedValue({ id: 'a1' });
    const user = userEvent.setup();
    const { onAdded } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Gmail' }));
    expect(screen.getByText(/Use a Google app password/)).toBeInTheDocument();
    expect(screen.queryByLabelText('IMAP server')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Email address'), ' moe@gmail.com ');
    await user.type(screen.getByLabelText('App password'), 'abcd efgh');
    await user.click(screen.getByRole('button', { name: 'Connect account' }));
    await waitFor(() => expect(addImapAccount).toHaveBeenCalledWith({
      email: 'moe@gmail.com', password: 'abcd efgh', imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465,
    }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
  });

  it('lets other providers enter their own servers and shows errors', async () => {
    vi.mocked(addImapAccount).mockRejectedValue(new Error('Login failed'));
    const user = userEvent.setup();
    const { onAdded } = renderModal();
    await user.click(screen.getByRole('tab', { name: 'Other' }));
    await user.type(screen.getByLabelText('Email address'), 'site@m4.test');
    await user.type(screen.getByLabelText('App password'), 'pw');
    await user.type(screen.getByLabelText('IMAP server'), 'imap.m4.test');
    await user.type(screen.getByLabelText('SMTP server'), 'smtp.m4.test');
    await pick(user, screen.getAllByLabelText('Port')[1], '587 (STARTTLS)');
    await user.click(screen.getByRole('button', { name: 'Connect account' }));
    await waitFor(() => expect(addImapAccount).toHaveBeenCalledWith({
      email: 'site@m4.test', password: 'pw', imapHost: 'imap.m4.test', imapPort: 993, smtpHost: 'smtp.m4.test', smtpPort: 587,
    }));
    expect(await screen.findByText('Login failed')).toBeInTheDocument();
    expect(onAdded).not.toHaveBeenCalled();
  });
});

describe('AddAccountModal: OpenInbox', () => {
  it('is not offered while the API has OpenInbox off', async () => {
    vi.mocked(getMailStatus).mockResolvedValue({ enabled: true, openInbox: false });
    renderModal();
    await waitFor(() => expect(getMailStatus).toHaveBeenCalled());
    expect(screen.queryByRole('tab', { name: 'OpenInbox' })).not.toBeInTheDocument();
  });

  it('connects an OpenInbox mailbox with its address and API key', async () => {
    vi.mocked(getMailStatus).mockResolvedValue({ enabled: true, openInbox: true });
    vi.mocked(addOpenInboxAccount).mockResolvedValue({ id: 'o1' });
    const user = userEvent.setup();
    const { onAdded } = renderModal();
    await user.click(await screen.findByRole('tab', { name: 'OpenInbox' }));
    await user.type(screen.getByLabelText('OpenInbox address'), ' https://mail.m4os.com ');
    await user.type(screen.getByLabelText('API key'), 'oik_abc');
    await user.click(screen.getByRole('button', { name: 'Connect account' }));
    await waitFor(() => expect(addOpenInboxAccount).toHaveBeenCalledWith({ baseUrl: 'https://mail.m4os.com', apiKey: 'oik_abc', email: undefined }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
  });
});
