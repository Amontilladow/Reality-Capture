// Pure rules for when a personal task or reminder should be announced. Kept free of the database so they are unit-tested.

/** A date-only task is reminded as if due at the start of the working day. */
export const DATE_ONLY_DUE_TIME = '09:00';
/** A reminder that is more than this long past its due time is no longer sent (a missed one is not replayed). */
export const REMINDER_GRACE_MINUTES = 60;

/** The UTC instant of `date` (YYYY-MM-DD) at `time` (HH:MM) on the wall clock of `tz`; DST-safe. */
export function dueInstantUtc(date: string, time: string | null, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time ?? DATE_ONLY_DUE_TIME).split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, hh, mm);
  let guess = target;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(guess)).map((x) => [x.type, x.value]),
    );
    guess += target - Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  }
  return new Date(guess);
}

/** Identifies one due time, so one reminder goes out per due time and a rescheduled task is reminded again. */
export function reminderKey(date: string, time: string | null): string {
  return `${date}T${time ? time.slice(0, 5) : ''}`;
}

export interface ReminderCandidate {
  dueDate: string;
  dueTime: string | null;
  remindMinutes: number;
  remindedFor: string | null;
  timeZone: string;
}

/** True when the reminder window has opened, has not closed, and this due time has not been reminded yet. */
export function isReminderDue(c: ReminderCandidate, now: Date): boolean {
  if (c.remindedFor === reminderKey(c.dueDate, c.dueTime)) return false;
  const due = dueInstantUtc(c.dueDate, c.dueTime, c.timeZone).getTime();
  const opens = due - c.remindMinutes * 60_000;
  return now.getTime() >= opens && now.getTime() <= due + REMINDER_GRACE_MINUTES * 60_000;
}
