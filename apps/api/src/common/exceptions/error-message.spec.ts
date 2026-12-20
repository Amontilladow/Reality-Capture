import { errorMessage } from './error-message';

describe('errorMessage', () => {
  it('returns an Error message', () => {
    expect(errorMessage(new TypeError('bad input'))).toBe('bad input');
  });

  it('stringifies anything else that was thrown', () => {
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage(42)).toBe('42');
    expect(errorMessage(undefined)).toBe('undefined');
  });
});
