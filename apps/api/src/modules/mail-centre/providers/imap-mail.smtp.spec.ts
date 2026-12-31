import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { startSmtpServer } from '../../../test-utils/smtp-server';
import type { ComposeInput } from '../mail.types';
import { ImapMailProvider } from './imap-mail.provider';

jest.mock('imapflow', () => ({ ImapFlow: jest.fn() }));

describe('Mail Centre sending, against a real mail server', () => {
  let smtp: Awaited<ReturnType<typeof startSmtpServer>>;
  beforeAll(async () => { smtp = await startSmtpServer(); });
  afterAll(async () => { await smtp.close(); });

  const provider = (password = 'pw') => {
    (ImapFlow as unknown as jest.Mock).mockImplementation(() => ({ on: jest.fn(), connect: jest.fn(async () => undefined), logout: jest.fn(async () => undefined) }));
    return new ImapMailProvider(
      { imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: smtp.port, username: 'moe' },
      'moe@example.test', password, async (host) => ({ address: '127.0.0.1', servername: host }),
    );
  };

  it('delivers to every recipient, hides Bcc, and keeps the text, HTML and attachment intact', async () => {
    const file = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256));
    const message: ComposeInput = {
      to: ['a@x.test'], cc: ['c@x.test'], bcc: ['hidden@x.test'], subject: 'مخطط الموقع', bodyText: 'See attached.\n.dot', bodyHtml: '<p>See <b>attached</b>.</p>',
      attachments: [{ filename: 'مخطط A-101.pdf', contentType: 'application/pdf', content: file }],
    };
    await provider().send(message);
    const [mail] = smtp.mails;
    expect(mail).toMatchObject({ auth: '\0moe\0pw', from: 'moe@example.test', to: ['a@x.test', 'c@x.test', 'hidden@x.test'] });
    expect(mail.data).not.toContain('hidden@x.test');
    const parsed = await simpleParser(Buffer.from(mail.data, 'latin1'));
    expect(parsed.subject).toBe(message.subject);
    expect(parsed.text?.trim()).toBe(message.bodyText);
    expect(parsed.html).toContain(message.bodyHtml);
    expect(parsed.attachments[0]).toMatchObject({ filename: 'مخطط A-101.pdf', contentType: 'application/pdf' });
    expect(parsed.attachments[0].content.equals(file)).toBe(true);
  });

  it('checks the password when an account is added', async () => {
    await expect(provider().verifySmtp()).resolves.toBeUndefined();
    await expect(provider('wrong').verifySmtp()).rejects.toMatchObject({ code: 'EAUTH' });
  });
});
