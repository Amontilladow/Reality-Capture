import { resolveImpactLevel } from './rfis.service';

describe('resolveImpactLevel', () => {
  it('prefers the 4-state level over the legacy boolean', () => {
    expect(resolveImpactLevel('potential', true)).toBe('potential');
    expect(resolveImpactLevel('no', true)).toBe('no');
  });

  it('maps the legacy boolean when no level is sent', () => {
    expect(resolveImpactLevel(undefined, true)).toBe('yes');
    expect(resolveImpactLevel(undefined, false)).toBe('no');
  });

  it('returns undefined when neither is sent, so updates leave the columns alone', () => {
    expect(resolveImpactLevel(undefined, undefined)).toBeUndefined();
  });
});
