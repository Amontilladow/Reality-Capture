import type { ConfigService } from '@nestjs/config';
import { simpleParser, type AddressObject } from 'mailparser';
import { startSmtpServer } from '../../test-utils/smtp-server';
import { EmailService } from './email.service';

let smtp: Awaited<ReturnType<typeof startSmtpServer>>;
beforeAll(async () => { smtp = await startSmtpServer(); });
afterAll(async () => { await smtp.close(); });
beforeEach(() => { smtp.mails.length = 0; });

function service(over: Record<string, unknown> = {}): EmailService {
  const values: Record<string, unknown> = {
    'email.smtpHost': '127.0.0.1', 'email.smtpPort': smtp.port, 'email.smtpUser': 'resend', 'email.smtpPassword': 'secret',
    'email.smtpFrom': 'M4OS <noreply@mail.m4os.test>', ...over,
  };
  return new EmailService({ get: (key: string) => values[key] } as unknown as ConfigService);
}
const addresses = (a?: AddressObject | AddressObject[]) => [a ?? []].flat().flatMap((x) => x.value.map((v) => v.address));

describe('EmailService, against a real mail server', () => {
  it('signs in and delivers the message as it was written, in English and Arabic', async () => {
    const receipt = await service().send('sara@site.test', 'Inspection approved — تمت الموافقة', 'Line one\n.starts with a dot\nمرحبا', '<p>مرحبا <b>Sara</b></p>');
    expect(smtp.mails).toHaveLength(1);
    const [mail] = smtp.mails;
    expect(mail).toMatchObject({ auth: '\0resend\0secret', from: 'noreply@mail.m4os.test', to: ['sara@site.test'] });
    const parsed = await simpleParser(Buffer.from(mail.data, 'latin1'));
    expect(parsed.from?.value).toEqual([{ name: 'M4OS', address: 'noreply@mail.m4os.test' }]);
    expect(parsed.subject).toBe('Inspection approved — تمت الموافقة');
    expect(parsed.text?.trim()).toBe('Line one\n.starts with a dot\nمرحبا');
    expect(parsed.html).toContain('<p>مرحبا <b>Sara</b></p>');
    expect(receipt).toEqual({ messageId: parsed.messageId, accepted: ['sara@site.test'], rejected: [] });
  });

  it('sends to each address of a comma separated list, and replies go to the person who wrote', async () => {
    await service().send('a@owner.test, b@owner.test', 'Message', 'Hi', '<p>Hi</p>', 'visitor@client.test');
    expect(smtp.mails[0].to).toEqual(['a@owner.test', 'b@owner.test']);
    const parsed = await simpleParser(smtp.mails[0].data);
    expect(addresses(parsed.to)).toEqual(['a@owner.test', 'b@owner.test']);
    expect(addresses(parsed.replyTo)).toEqual(['visitor@client.test']);
  });

  it('accepts a plain sender address', async () => {
    await service({ 'email.smtpFrom': 'noreply@mail.m4os.test' }).send('sara@site.test', 'S', 'T', '<p>T</p>');
    expect(smtp.mails[0].from).toBe('noreply@mail.m4os.test');
  });

  it.each(['first.last+site@mail.test', "o'brien@mail.test", 'sara@موقع.test'])('delivers to %s', async (to) => {
    const receipt = await service().send(to, 'S', 'T', '<p>T</p>');
    expect(receipt.accepted).toHaveLength(1);
    expect(smtp.mails[0].to).toHaveLength(1);
  });

  it('reports the addresses that the server refused', async () => {
    const receipt = await service().send('sara@site.test, refused@site.test', 'S', 'T', '<p>T</p>');
    expect(receipt).toMatchObject({ accepted: ['sara@site.test'], rejected: ['refused@site.test'] });
  });

  it('fails when the server refuses every address, or the password, and when email is not set up', async () => {
    await expect(service().send('refused@site.test', 'S', 'T', '<p>T</p>')).rejects.toMatchObject({ code: 'EENVELOPE' });
    await expect(service({ 'email.smtpPassword': 'wrong' }).send('sara@site.test', 'S', 'T', '<p>T</p>')).rejects.toMatchObject({ code: 'EAUTH' });
    await expect(service({ 'email.smtpFrom': '' }).send('sara@site.test', 'S', 'T', '<p>T</p>')).rejects.toThrow('SMTP is not configured');
    expect(smtp.mails).toHaveLength(0);
  });

  it('cannot be made to add a header through the subject', async () => {
    await service().send('sara@site.test', 'Hello\r\nBcc: other@site.test', 'T', '<p>T</p>');
    expect(smtp.mails[0].to).toEqual(['sara@site.test']);
    expect(smtp.mails[0].data).not.toMatch(/^Bcc:/im);
  });
});
