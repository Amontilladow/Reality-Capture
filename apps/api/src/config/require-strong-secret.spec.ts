import { MIN_SECRET_LENGTH, requireStrongSecret } from './require-strong-secret';

describe('requireStrongSecret', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('returns a value of at least MIN_SECRET_LENGTH characters', () => {
    process.env.TEST_SECRET = 'x'.repeat(MIN_SECRET_LENGTH);
    expect(requireStrongSecret('TEST_SECRET')).toBe('x'.repeat(MIN_SECRET_LENGTH));
  });

  it.each([undefined, '', 'x'.repeat(MIN_SECRET_LENGTH - 1)])('throws for %p', (value) => {
    if (value === undefined) delete process.env.TEST_SECRET;
    else process.env.TEST_SECRET = value;
    expect(() => requireStrongSecret('TEST_SECRET')).toThrow(`TEST_SECRET must be set to a random string of at least ${MIN_SECRET_LENGTH} characters.`);
  });
});
