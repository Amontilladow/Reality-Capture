import { resolveSafeHost, ALLOWED_IMAP_PORTS, ALLOWED_SMTP_PORTS } from './mail-host-guard';
import { signMailState, verifyMailState } from './mail-oauth-state.util';
import { signEmailOAuthState } from '../email-integration/oauth-state.util';

const pub = async () => [{ address: '203.0.114.10' }];
const priv = (a: string) => async () => [{ address: a }];

describe('resolveSafeHost', () => {
  it('accepts a public host on an allowed port and pins the validated address', async () => {
    expect(await resolveSafeHost('IMAP.Example.com', 993, ALLOWED_IMAP_PORTS, pub)).toEqual({ address: '203.0.114.10', servername: 'imap.example.com' });
  });
  it.each(['127.0.0.1', '10.0.0.5', '192.168.1.9', '169.254.169.254', '172.16.0.1', '::1', 'fd00::1', '0.0.0.0'])('refuses a host that resolves to %s', async (a) => {
    await expect(resolveSafeHost('mail.example.com', 993, ALLOWED_IMAP_PORTS, priv(a))).rejects.toThrow(/not allowed/);
  });
  it('refuses when ANY resolved address is private (rebinding mix)', async () => {
    await expect(resolveSafeHost('mail.example.com', 993, ALLOWED_IMAP_PORTS, async () => [{ address: '203.0.114.10' }, { address: '10.0.0.1' }])).rejects.toThrow();
  });
  it.each(['localhost', '10.0.0.1', 'bad host.com', 'a_b.example.com', '', 'x'.repeat(300) + '.com'])('refuses the host name %j', async (h) => {
    await expect(resolveSafeHost(h, 993, ALLOWED_IMAP_PORTS, pub)).rejects.toThrow();
  });
  it('refuses ports that are not mail ports', async () => {
    for (const port of [22, 80, 443, 5432, 6379, 25]) await expect(resolveSafeHost('mail.example.com', port, ALLOWED_SMTP_PORTS, pub)).rejects.toThrow(/Port/);
  });
  it('refuses a name that does not resolve', async () => {
    await expect(resolveSafeHost('mail.example.com', 993, ALLOWED_IMAP_PORTS, async () => { throw new Error('ENOTFOUND'); })).rejects.toThrow(/resolved/);
  });
});

describe('mail OAuth state', () => {
  const secret = 'test-secret';
  it('round-trips', () => {
    expect(verifyMailState(secret, signMailState(secret, 'c1', 'u1'))).toEqual({ companyId: 'c1', userId: 'u1' });
  });
  it('rejects tampering, a wrong secret, expiry and malformed input', () => {
    const s = signMailState(secret, 'c1', 'u1');
    const [p, sig] = s.split('.');
    const forged = Buffer.from(JSON.stringify({ companyId: 'c1', userId: 'victim', purpose: 'mail-centre-microsoft', issuedAt: Date.now() })).toString('base64url');
    expect(() => verifyMailState(secret, `${forged}.${sig}`)).toThrow(/signature/);
    expect(() => verifyMailState('other', s)).toThrow(/signature/);
    expect(() => verifyMailState(secret, 'garbage')).toThrow(/Malformed/);
    jest.useFakeTimers().setSystemTime(Date.now() + 11 * 60 * 1000);
    expect(() => verifyMailState(secret, s)).toThrow(/expired/);
    jest.useRealTimers();
    void p;
  });
  it('rejects a state minted by the existing Outlook integration (same secret, different purpose)', () => {
    expect(() => verifyMailState(secret, signEmailOAuthState(secret, 'c1', 'u1', 'microsoft'))).toThrow();
  });
});
