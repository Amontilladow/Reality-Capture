import { newDeviceToken, newEnrollmentCode, normaliseEnrollmentCode, safeEqualHex, sha256Hex } from './cad-tokens';

describe('CAD agent credentials', () => {
  it('enrollment codes are 16 readable characters in 4 groups and differ each time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newEnrollmentCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
  });

  it('a typed code matches whatever case, spacing or look-alike letters were used', () => {
    const code = 'K7Q2-9MXA-4TRB-H3Z0';
    expect(normaliseEnrollmentCode(' k7q2 9mxa 4trb h3zo ')).toBe(code);
    expect(sha256Hex(normaliseEnrollmentCode('k7q29mxa4trbh3z0'))).toBe(sha256Hex(code));
  });

  it('device tokens are 256-bit and only their hash is meant to be stored', () => {
    const t = newDeviceToken();
    expect(t).toMatch(/^cad_[A-Za-z0-9_-]{43}$/);
    expect(sha256Hex(t)).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256Hex(t)).not.toContain(t.slice(4));
  });

  it('compares hashes in constant time and rejects different lengths', () => {
    const h = sha256Hex('x');
    expect(safeEqualHex(h, h)).toBe(true);
    expect(safeEqualHex(h, sha256Hex('y'))).toBe(false);
    expect(safeEqualHex(h, 'ab')).toBe(false);
  });
});
