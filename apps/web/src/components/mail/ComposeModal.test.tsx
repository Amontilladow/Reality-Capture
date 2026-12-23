import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { ComposeModal, type ComposeSeed } from './ComposeModal';
import { saveMailDraft, sendMail, type MailMessageDetail } from '../../lib/api/mail.api';

vi.mock('../../lib/api/mail.api', () => ({ saveMailDraft: vi.fn(), sendMail: vi.fn() }));

const original = {
  id: 'm1', folderId: 'inbox', subject: 'IFC drawings', preview: '', receivedAt: '2026-12-14T08:00:00Z', isRead: true, isStarred: false, hasAttachments: false,
  from: { name: 'Osama', address: 'osama@client.test' },
  to: [{ address: 'me@m4.test' }, { address: 'aws@client.test' }], cc: [{ address: 'Hadi@client.test' }], bcc: [],
  bodyText: 'Please review\nrev C', bodyHtml: null, attachments: [],
} as MailMessageDetail;

function renderModal(seed: ComposeSeed | null) {
  const onDone = vi.fn();
  renderWithProviders(<ComposeModal accountId="acc1" seed={seed} onClose={vi.fn()} onDone={onDone} />);
  return { onDone };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendMail).mockResolvedValue({ sent: true });
  vi.mocked(saveMailDraft).mockResolvedValue({ draftId: 'd1' });
});

describe('ComposeModal', () => {
  it('renders nothing without a seed', () => {
    renderModal(null);
    expect(screen.queryByLabelText('To')).not.toBeInTheDocument();
  });

  it('sends a new message to split recipients', async () => {
    const user = userEvent.setup();
    const { onDone } = renderModal({ mode: 'new', ownEmail: 'me@m4.test' });
    expect(screen.getByText('New message')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText('To'), 'a@x.test; b@x.test');
    await user.type(screen.getByLabelText('Subject'), 'Hello');
    await user.type(screen.getByLabelText('Message'), 'Body');
    await user.click(send);
    await waitFor(() => expect(sendMail).toHaveBeenCalledWith('acc1', {
      to: ['a@x.test', 'b@x.test'], cc: [], bcc: [], subject: 'Hello', bodyText: 'Body', inReplyTo: undefined,
    }, []));
    expect(onDone).toHaveBeenCalledWith('Message sent.');
  });

  it('prefills a reply with Re: and the quoted original', () => {
    renderModal({ mode: 'reply', original, ownEmail: 'me@m4.test' });
    expect(screen.getByText('Reply')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toHaveValue('osama@client.test');
    expect(screen.getByLabelText('Subject')).toHaveValue('Re: IFC drawings');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('> Please review\n> rev C');
  });

  it('reply-all copies everyone except me and the sender, lower-cased', async () => {
    const user = userEvent.setup();
    renderModal({ mode: 'replyAll', original, ownEmail: 'ME@m4.test' });
    expect(screen.getByLabelText('Cc')).toHaveValue('aws@client.test, hadi@client.test');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(saveMailDraft).toHaveBeenCalledWith('acc1', expect.objectContaining({
      to: ['osama@client.test'], cc: ['aws@client.test', 'hadi@client.test'], inReplyTo: { messageId: 'm1', mode: 'replyAll' },
    }), []));
  });

  it('forwards with an empty To and the original included', () => {
    renderModal({ mode: 'forward', original: { ...original, subject: 'Fwd: IFC drawings' }, ownEmail: 'me@m4.test' });
    expect(screen.getByText('Forward')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toHaveValue('');
    expect(screen.getByLabelText('Subject')).toHaveValue('Fwd: IFC drawings');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('From: osama@client.test');
  });

  it('blocks attachments over the size limit and shows send errors', async () => {
    vi.mocked(sendMail).mockRejectedValue(new Error('Mailbox needs reconnecting'));
    const user = userEvent.setup();
    renderModal({ mode: 'new', ownEmail: 'me@m4.test' });
    await user.type(screen.getByLabelText('To'), 'a@x.test');
    const big = new File(['x'], 'model.ifc');
    Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
    await user.upload(screen.getByLabelText('Attachments (up to 10 MB each, 20 MB total)'), big);
    expect(screen.getByText('Attachments are too large.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    const small = new File(['x'], 'note.txt');
    await user.upload(screen.getByLabelText('Attachments (up to 10 MB each, 20 MB total)'), small);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Mailbox needs reconnecting')).toBeInTheDocument();
    expect(vi.mocked(sendMail).mock.calls[0][2]).toEqual([small]);
  });

  it('reveals Cc and Bcc fields on demand', async () => {
    const user = userEvent.setup();
    renderModal({ mode: 'new', ownEmail: 'me@m4.test' });
    await user.click(screen.getByRole('button', { name: 'Add Cc / Bcc' }));
    await user.type(screen.getByLabelText('Bcc'), 'boss@m4.test');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(sendMail).toHaveBeenCalledWith('acc1', expect.objectContaining({ to: [], bcc: ['boss@m4.test'] }), []));
  });
});
