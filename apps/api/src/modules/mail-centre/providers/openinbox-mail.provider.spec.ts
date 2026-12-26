import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FakeOpenInbox, oiMessage } from '../../mail-intake/openinbox/fake-openinbox';
import { OpenInboxClient } from '../../mail-intake/openinbox/openinbox.client';
import { OpenInboxMailProvider } from './openinbox-mail.provider';

function setup() {
  const oi = new FakeOpenInbox();
  const provider = new OpenInboxMailProvider(new OpenInboxClient('https://mail.m4os.com', oi.key, oi.transport), 'ybv-rfi@m4os.com');
  return { oi, provider };
}

describe('OpenInboxMailProvider', () => {
  it('shows OpenInbox views as folders', async () => {
    const { provider } = setup();
    expect((await provider.listFolders()).map((f) => [f.id, f.role])).toEqual([
      ['inbox', 'inbox'], ['starred', 'starred'], ['drafts', 'drafts'], ['sent', 'sent'], ['archive', 'archive'], ['spam', 'spam'], ['trash', 'trash'],
    ]);
  });

  it('lists conversations with the opaque cursor, and refuses unknown folders and odd cursors', async () => {
    const { oi, provider } = setup();
    const page = await provider.listMessages({ folderId: 'inbox', limit: 25, cursor: 'abc:12' });
    expect(oi.calls.at(-1)!.path).toBe('/threads?view=inbox&limit=25&cursor=abc%3A12');
    expect(page).toEqual({ nextCursor: 'c2', messages: [expect.objectContaining({ id: '11', subject: 'Hello', isRead: true, isStarred: true, hasAttachments: true, from: { name: 'Ann', address: 'ann@x.com' } })] });
    await expect(provider.listMessages({ folderId: 'secret', limit: 25 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(provider.listMessages({ folderId: 'inbox', limit: 25, cursor: 'https://evil/x' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reads the newest message of a conversation', async () => {
    const { oi, provider } = setup();
    oi.messages.push(oiMessage({ id: 1, threadId: 40, sentAt: 1 }), oiMessage({ id: 2, threadId: 40, sentAt: 2, text: 'latest', attachments: [{ id: 8, filename: 'a.pdf', contentType: 'application/pdf', size: 3, inline: false, contentId: null, stored: true }] }));
    const d = await provider.getMessage('40');
    expect(d).toMatchObject({ id: '40', bodyText: 'latest', bodyHtml: null, attachments: [{ id: '8', name: 'a.pdf', contentType: 'application/pdf', size: 3 }] });
    await expect(provider.getMessage('../me')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('downloads only an attachment of that conversation', async () => {
    const { oi, provider } = setup();
    oi.attachments.set(8, { content: Buffer.from('x'), contentType: 'application/pdf', filename: 'a.pdf' });
    oi.attachments.set(99, { content: Buffer.from('other'), contentType: 'application/pdf', filename: 'other.pdf' });
    oi.messages.push(oiMessage({ id: 2, threadId: 40, attachments: [{ id: 8, filename: 'a.pdf', contentType: 'application/pdf', size: 1, inline: false, contentId: null, stored: true }] }));
    await expect(provider.getAttachment('40', '8')).resolves.toMatchObject({ name: 'a.pdf', content: Buffer.from('x') });
    await expect(provider.getAttachment('40', '99')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('acts on the whole conversation', async () => {
    const { oi, provider } = setup();
    await provider.setRead('40', true);
    await provider.setStarred('40', false);
    await provider.archive('40');
    await provider.trash('40');
    expect(oi.calls.map((c) => c.body)).toEqual([{ threadIds: [40], action: 'read' }, { threadIds: [40], action: 'unstar' }, { threadIds: [40], action: 'archive' }, { threadIds: [40], action: 'trash' }]);
  });

  it('sends from the account address, replies into the conversation, and encodes attachments', async () => {
    const { oi, provider } = setup();
    oi.messages.push(oiMessage({ id: 5, threadId: 40, sentAt: 5 }));
    await provider.send({ to: ['eng@pmc.ae'], cc: [], bcc: [], subject: 'Re: x', bodyText: 'ok', attachments: [{ filename: 'f.pdf', contentType: 'application/pdf', content: Buffer.from('pdf') }], inReplyTo: { messageId: '40', mode: 'reply' } });
    expect(oi.calls.at(-1)).toMatchObject({ method: 'POST', path: '/messages', body: { from: 'ybv-rfi@m4os.com', to: ['eng@pmc.ae'], inReplyTo: 5, attachments: [{ filename: 'f.pdf', contentType: 'application/pdf', content: Buffer.from('pdf').toString('base64') }] } });
  });

  it('refuses to send when the key may not send, and has no drafts', async () => {
    const { oi, provider } = setup();
    oi.mailboxes = [{ ...oi.mailboxes[0], canSend: false }];
    await expect(provider.send({ to: ['a@b.com'], cc: [], bcc: [], subject: 's', bodyText: 'b', attachments: [] })).rejects.toThrow('send permission');
    await expect(provider.saveDraft()).rejects.toBeInstanceOf(BadRequestException);
  });
});
