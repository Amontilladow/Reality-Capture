import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatBytes, timeAgo } from './format';

describe('timeAgo', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-17T12:00:00Z')); });
  afterEach(() => vi.useRealTimers());
  it('buckets into just now, minutes, hours and days', () => {
    expect(timeAgo('2026-12-17T11:59:30Z')).toBe('just now');
    expect(timeAgo('2026-12-17T11:55:00Z')).toBe('5m ago');
    expect(timeAgo('2026-12-17T09:00:00Z')).toBe('3h ago');
    expect(timeAgo('2026-12-15T12:00:00Z')).toBe('2d ago');
  });
});

describe('formatBytes', () => {
  it('formats binary units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
    expect(formatBytes('2048')).toBe('2.0 KB');
  });
  it('shows a dash for invalid input', () => {
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes('abc')).toBe('—');
  });
});
