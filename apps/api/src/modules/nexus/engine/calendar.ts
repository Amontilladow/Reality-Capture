// Working time on one calendar. Time is a number of minutes since 1970 (wall clock, read as UTC).
// A working day runs from 08:00 for hoursPerDay hours; lunch breaks and split shifts are not modelled.
import type { SourceCalendar } from '../parsers/schedule-model';

const DAY = 1440;
const START = 8 * 60;
const MAX_STEPS = 40_000; // > 100 years of days; guards against a calendar with no working days

export const toMinutes = (wall: string): number => Date.parse(`${wall.replace(' ', 'T')}:00Z`) / 60_000;
export const toWall = (min: number): string => new Date(Math.round(min) * 60_000).toISOString().slice(0, 16).replace('T', ' ');

export class WorkCalendar {
  private readonly weekdays: Set<number>;
  private readonly holidays: Set<number>;
  private readonly extra: Set<number>;
  readonly hoursPerDay: number;
  private readonly length: number;

  constructor(c: SourceCalendar) {
    this.weekdays = new Set(c.weekdays.length ? c.weekdays : [1, 2, 3, 4, 5]);
    const day = (d: string) => Math.floor(toMinutes(`${d} 00:00`) / DAY);
    this.holidays = new Set(c.holidays.map(day));
    this.extra = new Set(c.extraDays.map(day));
    this.hoursPerDay = Math.min(24, Math.max(1, c.hoursPerDay || 8));
    this.length = this.hoursPerDay * 60;
  }

  private works(day: number): boolean {
    if (this.extra.has(day)) return true;
    // 1 January 1970 was a Thursday.
    return this.weekdays.has((day + 4) % 7) && !this.holidays.has(day);
  }

  private dayStart(day: number): number {
    return day * DAY + Math.min(START, DAY - this.length);
  }

  /** The first working instant at or after t: where work can start. */
  next(t: number): number {
    let day = Math.floor(t / DAY);
    for (let i = 0; i < MAX_STEPS; i++, day++) {
      if (!this.works(day)) continue;
      const start = this.dayStart(day);
      if (t < start) return start;
      if (t < start + this.length) return t;
    }
    return t;
  }

  /** The last working instant at or before t: where work can finish. */
  prev(t: number): number {
    let day = Math.floor(t / DAY);
    for (let i = 0; i < MAX_STEPS; i++, day--) {
      if (!this.works(day)) continue;
      const start = this.dayStart(day);
      if (t > start + this.length) return start + this.length;
      if (t > start) return t;
    }
    return t;
  }

  add(t: number, hours: number): number {
    if (hours === 0) return t;
    let left = Math.abs(hours) * 60;
    if (hours > 0) {
      let at = this.next(t);
      for (let i = 0; i < MAX_STEPS; i++) {
        const room = this.dayStart(Math.floor(at / DAY)) + this.length - at;
        if (left <= room) return at + left;
        left -= room;
        at = this.next((Math.floor(at / DAY) + 1) * DAY);
      }
      return at;
    }
    let at = this.prev(t);
    for (let i = 0; i < MAX_STEPS; i++) {
      const room = at - this.dayStart(Math.floor(at / DAY));
      if (left <= room) return at - left;
      left -= room;
      at = this.prev(Math.floor(at / DAY) * DAY);
    }
    return at;
  }

  /** Working hours from a to b; negative when b is before a. */
  between(a: number, b: number): number {
    if (b < a) return -this.between(b, a);
    let total = 0;
    for (let day = Math.floor(a / DAY), i = 0; day <= Math.floor(b / DAY) && i < MAX_STEPS; day++, i++) {
      if (!this.works(day)) continue;
      const start = this.dayStart(day);
      total += Math.max(0, Math.min(b, start + this.length) - Math.max(a, start));
    }
    return total / 60;
  }
}
