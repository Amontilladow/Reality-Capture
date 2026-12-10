import { Logger, ServiceUnavailableException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContactController, escapeHtml, toWhatsAppDigits } from './contact.controller';
import { ContactRequestDto } from './dto/contact-request.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (body: unknown) => pipe.transform(body, { type: 'body', metatype: ContactRequestDto }) as Promise<ContactRequestDto>;
const good = {
  name: 'Sara Ahmed', company: 'Gulf Builders', email: 'sara@example.com', phone: '+971 50 123 4567',
  question: 'Can we get a demo for our team?', source: 'landing', elapsedMs: 12000,
};

function make(sendImpl = jest.fn().mockResolvedValue(undefined)) {
  const config = { get: jest.fn().mockReturnValue('mail@m4os.com') } as unknown as ConfigService;
  return { ctrl: new ContactController({ send: sendImpl } as never, config), send: sendImpl };
}

beforeAll(() => { jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined); });

describe('ContactController', () => {
  it('emails mail@m4os.com with Reply-To the sender, WhatsApp falling back to the phone', async () => {
    const { ctrl, send } = make();
    await ctrl.submit(await validate(good));
    const [to, subject, text, html, replyTo] = send.mock.calls[0];
    expect(to).toBe('mail@m4os.com');
    expect(replyTo).toBe('sara@example.com');
    expect(subject).toBe('M4OS contact: Sara Ahmed (Gulf Builders)');
    expect(text).toContain('WhatsApp: +971 50 123 4567');
    expect(html).toContain('https://wa.me/971501234567');
  });

  it('escapes HTML and keeps the subject on one line', async () => {
    const { ctrl, send } = make();
    await ctrl.submit(await validate({ ...good, company: 'X\r\nBcc: a@b.c', question: '<script>alert(1)</script>' }));
    const [, subject, , html] = send.mock.calls[0];
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toContain('<script>');
    expect(escapeHtml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
  });

  it('silently drops trap-field and too-fast submissions', async () => {
    const { ctrl, send } = make();
    await ctrl.submit(await validate({ ...good, website: 'http://spam' }));
    await ctrl.submit(await validate({ ...good, elapsedMs: 500 }));
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects invalid input and unknown fields', async () => {
    await expect(validate({ ...good, email: 'nope' })).rejects.toBeDefined();
    await expect(validate({ ...good, phone: 'call me' })).rejects.toBeDefined();
    await expect(validate({ ...good, source: 'other' })).rejects.toBeDefined();
    await expect(validate({ ...good, extra: 1 })).rejects.toBeDefined();
  });

  it('returns 503 with a fallback address when email delivery fails', async () => {
    const { ctrl } = make(jest.fn().mockRejectedValue(new Error('SMTP down')));
    await expect(ctrl.submit(await validate(good))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('toWhatsAppDigits', () => {
  it('normalizes 00, + and local UAE formats to wa.me digits', () => {
    expect(toWhatsAppDigits('00971561434321')).toBe('971561434321');
    expect(toWhatsAppDigits('+971 56 143 4321')).toBe('971561434321');
    expect(toWhatsAppDigits('056 143 4321')).toBe('971561434321');
    expect(toWhatsAppDigits('+962 7 8103 3139')).toBe('962781033139');
  });
});
