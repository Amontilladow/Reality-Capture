import { dueInstantUtc, isReminderDue, reminderKey, REMINDER_GRACE_MINUTES } from './task-reminder-rules';

const DUBAI = 'Asia/Dubai'; // UTC+4, no DST

describe('dueInstantUtc', () => {
  it('converts a wall-clock time in the user\'s zone to the right UTC instant', () => {
    expect(dueInstantUtc('2026-12-11', '15:00', DUBAI).toISOString()).toBe('2026-12-11T11:00:00.000Z');
    expect(dueInstantUtc('2026-12-11', '01:30', DUBAI).toISOString()).toBe('2026-12-10T21:30:00.000Z');
  });
  it('treats a date-only task as due at 09:00 local', () => {
    expect(dueInstantUtc('2026-12-11', null, DUBAI).toISOString()).toBe('2026-12-11T05:00:00.000Z');
  });
  it('handles a DST zone', () => {
    expect(dueInstantUtc('2026-07-01', '12:00', 'Europe/London').toISOString()).toBe('2026-07-01T11:00:00.000Z');
    expect(dueInstantUtc('2026-12-01', '12:00', 'Europe/London').toISOString()).toBe('2026-12-01T12:00:00.000Z');
  });
});

describe('isReminderDue', () => {
  const base = { dueDate: '2026-12-11', dueTime: '15:00', remindMinutes: 30, remindedFor: null, timeZone: DUBAI };
  // due 11:00Z; window opens 10:30Z
  it('is not due before the window opens', () => {
    expect(isReminderDue(base, new Date('2026-12-11T10:29:00Z'))).toBe(false);
  });
  it('is due from the moment the window opens until the grace period after the due time', () => {
    expect(isReminderDue(base, new Date('2026-12-11T10:30:00Z'))).toBe(true);
    expect(isReminderDue(base, new Date('2026-12-11T11:00:00Z'))).toBe(true);
    expect(isReminderDue(base, new Date(Date.parse('2026-12-11T11:00:00Z') + REMINDER_GRACE_MINUTES * 60_000))).toBe(true);
    expect(isReminderDue(base, new Date(Date.parse('2026-12-11T11:00:00Z') + (REMINDER_GRACE_MINUTES + 1) * 60_000))).toBe(false);
  });
  it('is sent once per due time, and again after the task is rescheduled', () => {
    const sent = { ...base, remindedFor: reminderKey('2026-12-11', '15:00') };
    expect(isReminderDue(sent, new Date('2026-12-11T10:45:00Z'))).toBe(false);
    expect(isReminderDue({ ...sent, dueTime: '16:00' }, new Date('2026-12-11T11:45:00Z'))).toBe(true);
  });
  it('tolerates a seconds-precision time from the database', () => {
    expect(reminderKey('2026-12-11', '15:00:00')).toBe(reminderKey('2026-12-11', '15:00'));
  });
});
