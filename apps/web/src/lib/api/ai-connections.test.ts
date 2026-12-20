import { describe, it, expect } from 'vitest';
import { isAiConnectionCheckStale, AI_CONNECTION_RECHECK_MS } from './ai-connections.api';

// User test 19 Dec 2026: Settings > AI provider said "Connected" nine days
// after its last check, while the key had run out of credit.
describe('isAiConnectionCheckStale', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  it('re-checks a connection never checked', () => {
    expect(isAiConnectionCheckStale(null, now)).toBe(true);
    expect(isAiConnectionCheckStale(undefined, now)).toBe(true);
  });
  it('re-checks a connection last checked more than a day ago', () => {
    expect(isAiConnectionCheckStale('2026-12-10T08:00:00Z', now)).toBe(true);
    expect(isAiConnectionCheckStale(new Date(now - AI_CONNECTION_RECHECK_MS - 1).toISOString(), now)).toBe(true);
  });
  it('leaves a recent check alone', () => {
    expect(isAiConnectionCheckStale('2026-12-19T09:00:00Z', now)).toBe(false);
  });
});
