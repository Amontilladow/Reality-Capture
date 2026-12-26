import {
  cleanSubject, decideFiles, isReplySubject, matchIntakeAddress, plainBody, recipientForms, referencedNumber, safeFilename, senderAllowed, suggestDrawingFields,
} from './mail-intake.routing';
import type { MailIntakeAddress } from './mail-intake.types';
import type { OiAttachmentMeta } from './openinbox/openinbox.client';

const address = (over: Partial<MailIntakeAddress> = {}): MailIntakeAddress => ({
  id: 'a1', projectId: 'p1', address: 'ybv-rfi@m4os.com', target: 'rfi', documentCategory: null, rfiDiscipline: 'mechanical',
  fileAsUserId: 'u1', alertRole: 'bim_coordinator', allowedSenderDomains: [], isActive: true, ...over,
});
const att = (over: Partial<OiAttachmentMeta> = {}): OiAttachmentMeta => ({ id: 1, filename: 'a.pdf', contentType: 'application/pdf', size: 1000, inline: false, contentId: null, stored: true, ...over });

describe('mail intake routing', () => {
  it('reads every form of a recipient, including +tags', () => {
    expect(recipientForms([{ address: 'YBV-RFI+Consultant@M4OS.com' }, 'x@y.com', null, { address: 'not-an-address' }])).toEqual(['ybv-rfi+consultant@m4os.com', 'ybv-rfi@m4os.com', 'x@y.com']);
  });

  it('matches the configured address in To, Cc or delivered-to, and ignores inactive ones', () => {
    const list = [address({ id: 'off', address: 'ybv-rfi@m4os.com', isActive: false }), address({ id: 'docs', address: 'ybv-docs@m4os.com', target: 'document' })];
    expect(matchIntakeAddress(list, { to: [{ address: 'someone@else.com' }], cc: [{ address: 'YBV-Docs@m4os.com' }] })?.id).toBe('docs');
    expect(matchIntakeAddress(list, { to: [], cc: [], deliveredTo: 'ybv-docs+abc@m4os.com' })?.id).toBe('docs');
    expect(matchIntakeAddress(list, { to: [{ address: 'ybv-rfi@m4os.com' }], cc: [] })).toBeNull();
  });

  it('accepts any sender with no allow-list, and only listed domains or their subdomains with one', () => {
    expect(senderAllowed(address(), 'anyone@anywhere.org')).toBe(true);
    const a = address({ allowedSenderDomains: ['@pmc.ae', 'consultant.com'] });
    expect(senderAllowed(a, 'eng@pmc.ae')).toBe(true);
    expect(senderAllowed(a, 'eng@mail.consultant.com')).toBe(true);
    expect(senderAllowed(a, 'eng@evilconsultant.com')).toBe(false);
    expect(senderAllowed(a, 'eng@pmc.ae.attacker.io')).toBe(false);
  });

  it('recognises replies and cleans their subjects', () => {
    expect(isReplySubject('RE: Fwd: Sleeve clash')).toBe(true);
    expect(isReplySubject('رد: تعليقات')).toBe(true);
    expect(isReplySubject('Sleeve clash')).toBe(false);
    expect(cleanSubject('Re: FW:   Sleeve   clash ')).toBe('Sleeve clash');
  });

  it('finds an RFI or snag number quoted in a subject', () => {
    expect(referencedNumber('Re: YBV-M4-RFI-MEP-0012 sleeve')).toEqual({ kind: 'rfi', number: 'YBV-M4-RFI-MEP-0012' });
    expect(referencedNumber('re: ybv-snag-0007 photos')).toEqual({ kind: 'snag', number: 'YBV-SNAG-0007' });
    expect(referencedNumber('Re: meeting')).toBeNull();
  });

  it('gives the text part, or the HTML as text, capped', () => {
    expect(plainBody({ text: ' Hello ', html: '<b>x</b>', snippet: 's' })).toBe('Hello');
    expect(plainBody({ text: '', html: '<style>p{}</style><p>Line 1</p><p>Line&nbsp;2 &amp; more</p><script>alert(1)</script>', snippet: '' })).toBe('Line 1\n Line 2 & more');
    expect(plainBody({ text: 'x'.repeat(50), html: null, snippet: '' }, 10)).toMatch(/^x{10}\n\n\[Message shortened/);
  });

  it('cleans file names', () => {
    expect(safeFilename('../../etc/pass"wd?.pdf')).toBe('pass_wd_.pdf');
    expect(safeFilename('')).toBe('attachment');
  });

  it('decides which files a target accepts, and says why the rest were not filed', () => {
    const rule = { allowedExtensions: new Set(['pdf', 'jpg']), maxBytes: 5000, maxFiles: 2 };
    const out = decideFiles([
      att({ id: 1 }),
      att({ id: 2, filename: 'logo.png', contentType: 'image/png', inline: true }),
      att({ id: 3, filename: 'big.pdf', size: 9000 }),
      att({ id: 4, filename: 'a.exe' }),
      att({ id: 5, stored: false }),
      att({ id: 6, filename: 'b.jpg', contentType: 'image/jpeg' }),
      att({ id: 7, filename: 'c.pdf' }),
    ], 'rfi', rule);
    expect(out.map((d) => (d.ok ? 'ok' : d.reason))).toEqual(['ok', 'inline', 'size', 'type', 'not_stored', 'ok', 'too_many']);
  });

  it('keeps inline site photos for snags', () => {
    const out = decideFiles([att({ filename: 'IMG_1.jpg', contentType: 'image/jpeg', inline: true })], 'snag', { allowedExtensions: ['jpg'], maxBytes: 5000, maxFiles: 10 });
    expect(out[0].ok).toBe(true);
  });

  it('suggests a drawing number and revision from the file name', () => {
    expect(suggestDrawingFields('YBV-SD-MEP-0012_Rev B.pdf', 'Fwd: Shop drawings L1')).toEqual({ drawingNumber: 'YBV-SD-MEP-0012', revisionNumber: 'B', drawingTitle: 'Shop drawings L1' });
    expect(suggestDrawingFields('ybv-sd-mep-0013-R03.pdf', '')).toEqual({ drawingNumber: 'YBV-SD-MEP-0013', revisionNumber: '03', drawingTitle: 'ybv-sd-mep-0013' });
    expect(suggestDrawingFields('Layout.pdf', 'Layouts').revisionNumber).toBe('');
  });
});
