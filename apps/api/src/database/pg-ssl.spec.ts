import { buildPgSsl, resolvePgSslMode } from './pg-ssl';

describe('buildPgSsl', () => {
  const CA = '-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----';

  it('disables TLS when DB_SSL is not "true"', () => {
    expect(buildPgSsl({ ssl: 'false', mode: 'require', caCert: CA })).toBe(false);
    expect(buildPgSsl({ ssl: undefined, mode: undefined, caCert: undefined })).toBe(false);
  });

  it('defaults to verify-ca: chain verified against the pinned CA', () => {
    const ssl = buildPgSsl({ ssl: 'true', mode: undefined, caCert: CA });
    expect(ssl).toMatchObject({ rejectUnauthorized: true, ca: CA });
  });

  it('require: encrypted, certificate not verified, CA ignored', () => {
    const ssl = buildPgSsl({ ssl: 'true', mode: 'require', caCert: CA });
    expect(ssl).toEqual({ rejectUnauthorized: false });
  });

  it('fails closed to verify-ca for unknown or misspelled modes', () => {
    expect(resolvePgSslMode('disable')).toBe('verify-ca');
    expect(resolvePgSslMode('requir')).toBe('verify-ca');
    expect(resolvePgSslMode(' REQUIRE ')).toBe('require');
  });
});
