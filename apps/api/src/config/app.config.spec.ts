import { rolloutMode } from './app.config';

describe('rolloutMode', () => {
  const VAR = 'TEST_ROLLOUT_MODE';
  afterEach(() => { delete process.env[VAR]; });

  it('uses the fallback when unset or blank', () => {
    expect(rolloutMode(VAR, ['off', 'log', 'enforce'] as const, 'log')).toBe('log');
    process.env[VAR] = '  ';
    expect(rolloutMode(VAR, ['off', 'log', 'enforce'] as const, 'log')).toBe('log');
  });

  it('accepts a listed value, trimmed', () => {
    process.env[VAR] = ' enforce ';
    expect(rolloutMode(VAR, ['off', 'log', 'enforce'] as const, 'log')).toBe('enforce');
  });

  it('refuses to start on a typo instead of silently falling back', () => {
    process.env[VAR] = 'enforced';
    expect(() => rolloutMode(VAR, ['off', 'log', 'enforce'] as const, 'log'))
      .toThrow('TEST_ROLLOUT_MODE must be one of off, log, enforce (got "enforced").');
  });
});
