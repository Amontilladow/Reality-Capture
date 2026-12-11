import { nextDueDate, resetSteps } from './task-repeat-rules';

describe('nextDueDate', () => {
  it('daily and weekly add 1 and 7 days, across month and year ends', () => {
    expect(nextDueDate('2026-12-31', 'daily')).toBe('2027-01-01');
    expect(nextDueDate('2026-12-11', 'weekly')).toBe('2026-12-18');
  });
  it('weekdays skip the weekend', () => {
    expect(nextDueDate('2026-12-11', 'weekdays')).toBe('2026-12-14'); // Friday -> Monday
    expect(nextDueDate('2026-12-14', 'weekdays')).toBe('2026-12-15');
  });
  it('monthly keeps the day, or the last day of a shorter month, and recovers it afterwards', () => {
    expect(nextDueDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextDueDate('2028-01-31', 'monthly')).toBe('2028-02-29');
    expect(nextDueDate('2026-12-15', 'monthly')).toBe('2027-01-15');
  });
  it('a task completed late jumps to its next future occurrence, never to a past one', () => {
    expect(nextDueDate('2026-12-01', 'daily', '2026-12-11')).toBe('2026-12-12');
    expect(nextDueDate('2026-11-03', 'weekly', '2026-12-11')).toBe('2026-12-15');
    expect(nextDueDate('2026-09-15', 'monthly', '2026-12-11')).toBe('2026-12-15');
    expect(nextDueDate('2026-12-14', 'weekdays', '2026-12-14')).toBe('2026-12-15');
  });
  it('completed early still moves forward one step', () => {
    expect(nextDueDate('2026-12-20', 'daily', '2026-12-11')).toBe('2026-12-21');
  });
});

describe('resetSteps', () => {
  it('unticks every step and keeps the text', () => {
    expect(resetSteps([{ text: 'a', done: true }, { text: 'b', done: false }])).toEqual([{ text: 'a', done: false }, { text: 'b', done: false }]);
  });
});
