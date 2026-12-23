import jwtConfig from './jwt.config';

describe('jwt config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const strong = 'x'.repeat(32);

  it('is registered under the "jwt" namespace', () => {
    expect(jwtConfig.KEY).toBe('CONFIGURATION(jwt)');
  });

  it('returns both secrets and the default lifetimes when the secrets are strong', () => {
    process.env.JWT_ACCESS_SECRET = strong;
    process.env.JWT_REFRESH_SECRET = 'y'.repeat(40);
    delete process.env.JWT_ACCESS_EXPIRES_IN;
    delete process.env.JWT_REFRESH_EXPIRES_IN;
    expect(jwtConfig()).toEqual({ accessSecret: strong, refreshSecret: 'y'.repeat(40), accessExpiresIn: '15m', refreshExpiresIn: '30d' });
  });

  it('honours explicit lifetimes', () => {
    process.env.JWT_ACCESS_SECRET = strong;
    process.env.JWT_REFRESH_SECRET = strong;
    process.env.JWT_ACCESS_EXPIRES_IN = '5m';
    process.env.JWT_REFRESH_EXPIRES_IN = '7d';
    expect(jwtConfig()).toMatchObject({ accessExpiresIn: '5m', refreshExpiresIn: '7d' });
  });

  it('refuses to start with a missing, empty or short access secret', () => {
    process.env.JWT_REFRESH_SECRET = strong;
    delete process.env.JWT_ACCESS_SECRET;
    expect(() => jwtConfig()).toThrow('JWT_ACCESS_SECRET must be set to a random string of at least 32 characters.');
    process.env.JWT_ACCESS_SECRET = '';
    expect(() => jwtConfig()).toThrow('JWT_ACCESS_SECRET');
    process.env.JWT_ACCESS_SECRET = 'x'.repeat(31);
    expect(() => jwtConfig()).toThrow('JWT_ACCESS_SECRET');
  });

  it('refuses to start with a weak refresh secret', () => {
    process.env.JWT_ACCESS_SECRET = strong;
    process.env.JWT_REFRESH_SECRET = 'change-me';
    expect(() => jwtConfig()).toThrow('JWT_REFRESH_SECRET must be set to a random string of at least 32 characters.');
  });
});
