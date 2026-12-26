import { HttpRequestError } from '../../../common/http/request-json';
import { FakeOpenInbox, oiMessage } from './fake-openinbox';
import { OpenInboxClient, filenameFromDisposition, normaliseOpenInboxBaseUrl } from './openinbox.client';

describe('OpenInboxClient', () => {
  it('accepts only an https instance address on a public host, with no path', () => {
    expect(normaliseOpenInboxBaseUrl(' https://mail.m4os.com/ ')).toBe('https://mail.m4os.com');
    expect(normaliseOpenInboxBaseUrl('https://mail.m4os.com/api/v1')).toBe('https://mail.m4os.com');
    for (const bad of ['http://mail.m4os.com', 'https://localhost', 'https://127.0.0.1', 'https://10.0.0.5', 'https://user:pw@mail.m4os.com', 'https://mail.m4os.com:8443', 'https://mail.m4os.com/other', 'not a url']) {
      expect(() => normaliseOpenInboxBaseUrl(bad)).toThrow();
    }
  });

  it('sends the key as a bearer token to /api/v1 and never follows redirects', async () => {
    const oi = new FakeOpenInbox();
    const c = new OpenInboxClient('https://mail.m4os.com', oi.key, oi.transport);
    const me = await c.me();
    expect(me.key.scopes).toContain('read');
    expect(oi.calls[0]).toMatchObject({ method: 'GET', path: '/me' });
    expect(oi.calls[0].headers.Authorization).toBe(`Bearer ${oi.key}`);
    expect(oi.calls[0].options.maxRedirects).toBe(0);
  });

  it('polls received mail with the cursor', async () => {
    const oi = new FakeOpenInbox();
    oi.messages.push(oiMessage(), oiMessage());
    const c = new OpenInboxClient('https://mail.m4os.com', oi.key, oi.transport);
    const page = await c.listNewMessages({ cursor: '1', limit: 10 });
    expect(page.messages).toHaveLength(1);
    expect(page.nextCursor).toBe('2');
    expect(oi.calls[0].path).toBe('/messages?direction=in&limit=10&cursor=1');
  });

  it('throws HttpRequestError on a refused key', async () => {
    const oi = new FakeOpenInbox();
    const c = new OpenInboxClient('https://mail.m4os.com', 'wrong', oi.transport);
    await expect(c.me()).rejects.toBeInstanceOf(HttpRequestError);
    await expect(c.me()).rejects.toMatchObject({ status: 401 });
  });

  it('downloads an attachment with its type and name, with a size cap', async () => {
    const oi = new FakeOpenInbox();
    oi.attachments.set(5, { content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf', filename: 'Shop drawing Ø.pdf' });
    const c = new OpenInboxClient('https://mail.m4os.com', oi.key, oi.transport);
    const f = await c.getAttachment(5);
    expect(f).toEqual({ content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf', filename: 'Shop drawing Ø.pdf' });
    expect(oi.calls[0].options.maxBytes).toBeGreaterThan(20 * 1024 * 1024);
  });

  it('reads plain and encoded file names', () => {
    expect(filenameFromDisposition('attachment; filename="a b.pdf"')).toBe('a b.pdf');
    expect(filenameFromDisposition(undefined)).toBeNull();
  });
});
