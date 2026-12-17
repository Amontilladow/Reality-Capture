import { describe, expect, it } from 'vitest';
import { formatDuration, guestMeetingUrl } from './meetings.api';

describe('meetings helpers', () => {
  it('formats durations for the history list', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(20)).toBe('< 1 min');
    expect(formatDuration(45 * 60)).toBe('45 min');
    expect(formatDuration(3600)).toBe('1 h 0 min');
    expect(formatDuration(5400)).toBe('1 h 30 min');
  });

  it('builds the guest address from this site, on the /m route', () => {
    expect(guestMeetingUrl('abc')).toBe(`${window.location.origin}/m/abc`);
  });
});

describe('meeting notification link', () => {
  it('opens the meeting page from a meeting invitation notification', async () => {
    const { notificationRoute } = await import('@engineeringos/types');
    expect(notificationRoute('meeting', 'p1', 'm1')).toBe('/meetings/m1');
    expect(notificationRoute('meeting', '', 'm1')).toBeNull();
  });
});
