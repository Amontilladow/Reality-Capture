import { isBlockedAddress, safeRequest, SsrfBlockedError, validateUrlShape } from './ssrf-guard';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::1',
    'not-an-ip',
  ])('blocks %s', (a) => expect(isBlockedAddress(a)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '203.0.114.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows %s',
    (a) => expect(isBlockedAddress(a)).toBe(false),
  );
});

describe('validateUrlShape', () => {
  it.each([
    'http://example.com/', 'ftp://example.com/', 'https://user:pw@example.com/', 'https://example.com:8080/',
    'https://localhost/', 'https://foo.localhost/', 'https://db.internal/', 'https://127.0.0.1/',
    'https://[::1]/', 'https://169.254.169.254/latest/meta-data', 'https://2130706433/', 'garbage',
  ])('rejects %s', (u) => expect(() => validateUrlShape(u)).toThrow(SsrfBlockedError));

  it('accepts a plain public https URL', () => {
    expect(validateUrlShape('https://cal.example.com/dav/').hostname).toBe('cal.example.com');
  });

  it('honours an explicit port allow-list', () => {
    expect(() => validateUrlShape('https://example.com:8443/', [443, 8443])).not.toThrow();
  });
});

describe('safeRequest', () => {
  it('blocks a hostname that resolves to a private address (rebinding style)', async () => {
    await expect(
      safeRequest('https://evil.example.com/', {
        resolver: async () => [{ address: '10.0.0.5', family: 4 }],
      }),
    ).rejects.toThrow(/blocked address/);
  });

  it('blocks when any one of several resolved addresses is private', async () => {
    await expect(
      safeRequest('https://mixed.example.com/', {
        resolver: async () => [
          { address: '8.8.8.8', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('fails closed when the host does not resolve', async () => {
    await expect(
      safeRequest('https://nothing.example.com/', { resolver: async () => [] }),
    ).rejects.toThrow(/did not resolve/);
  });

  it('rejects http before any network activity', async () => {
    await expect(safeRequest('http://example.com/')).rejects.toThrow(/https/);
  });
});
