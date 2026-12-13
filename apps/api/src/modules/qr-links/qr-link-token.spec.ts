import { generateToken, hashToken, isTokenShape } from './qr-link-token';

describe('qr link token', () => {
  it('is 192 random bits in base64url and never repeats', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(isTokenShape(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('stores only a SHA-256 hash, which is stable and not the token', () => {
    const t = generateToken();
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
  });

  it('rejects anything that is not the right shape before touching the database', () => {
    for (const bad of ['', 'short', 'x'.repeat(33), `${'a'.repeat(31)}!`, '../../etc/passwd', undefined, 12345 as unknown]) {
      expect(isTokenShape(bad)).toBe(false);
    }
  });
});
