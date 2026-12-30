import { corsDecision, isAllowedSocketOrigin, parseAllowedOrigins, PERSONAL_SITE_ORIGIN } from './allowed-origins';

describe('parseAllowedOrigins', () => {
  it('trims entries and drops blanks', () => {
    expect(parseAllowedOrigins(' https://a.example , https://b.example,, ')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('defaults to the local web dev server when unset', () => {
    expect(parseAllowedOrigins(undefined)).toEqual(['http://localhost:5173']);
  });
});

describe('isAllowedSocketOrigin', () => {
  const saved = process.env.ALLOWED_ORIGINS;
  afterEach(() => {
    if (saved === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = saved;
  });

  it('reads ALLOWED_ORIGINS at call time', () => {
    process.env.ALLOWED_ORIGINS = 'https://app.example, https://admin.example';
    expect(isAllowedSocketOrigin('https://admin.example')).toBe(true);
    expect(isAllowedSocketOrigin('https://evil.example')).toBe(false);
  });

  it('lets clients with no Origin header through', () => {
    expect(isAllowedSocketOrigin(undefined)).toBe(true);
  });
});

describe('corsDecision', () => {
  const allowed = ['https://m4os.com', 'https://www.m4os.com'];

  it('keeps ALLOWED_ORIGINS on every route, with credentials', () => {
    expect(corsDecision('https://www.m4os.com', '/api/v1/projects', allowed)).toEqual({ origin: true, credentials: true });
  });

  it('lets moe.m4os.com read the public owner profile only, without credentials', () => {
    for (const path of ['/api/v1/public/owner-profile', '/api/v1/public/owner-profile/cv', '/api/v1/public/owner-profile/photo', '/api/v1/public/owner-profile?x=1']) {
      expect(corsDecision(PERSONAL_SITE_ORIGIN, path, allowed)).toEqual({ origin: true, credentials: false });
    }
  });

  it('refuses moe.m4os.com everywhere else', () => {
    for (const path of ['/api/v1/platform/owner-profile', '/api/v1/auth/login', '/api/v1/public/owner-profiles', '/api/v1/projects']) {
      expect(corsDecision(PERSONAL_SITE_ORIGIN, path, allowed)).toEqual({ origin: false, credentials: false });
    }
  });

  it('refuses unknown origins', () => {
    expect(corsDecision('https://evil.example', '/api/v1/public/owner-profile', allowed)).toEqual({ origin: false, credentials: false });
    expect(corsDecision(undefined, '/api/v1/projects', allowed).origin).toBe(false);
  });
});
