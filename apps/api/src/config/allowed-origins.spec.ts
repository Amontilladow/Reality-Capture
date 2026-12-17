import { isAllowedSocketOrigin, parseAllowedOrigins } from './allowed-origins';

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
