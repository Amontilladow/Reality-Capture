// Pure rules for repeating personal tasks, kept free of the database so they are unit-tested.

export const REPEAT_RULES = ['daily', 'weekdays', 'weekly', 'monthly'] as const;
export type RepeatRule = (typeof REPEAT_RULES)[number];

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The next due date (YYYY-MM-DD) after `date` for `rule`. Pure calendar arithmetic, so no time zone or DST
 * is involved. Monthly keeps the day of month, or the last day of a shorter month (31 Jan -> 28/29 Feb).
 * `after` is the earliest date the result may take (normally today): a task completed late jumps to its
 * next future occurrence instead of creating a backlog of overdue copies.
 */
export function nextDueDate(date: string, rule: RepeatRule, after?: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const step = (cur: Date, n: number): Date => {
    if (rule === 'daily') return addDays(cur, 1);
    if (rule === 'weekly') return addDays(cur, 7);
    if (rule === 'weekdays') {
      let next = addDays(cur, 1);
      while (next.getUTCDay() === 0 || next.getUTCDay() === 6) next = addDays(next, 1);
      return next;
    }
    // monthly: always counted from the original day of month, so 31 Jan -> 28 Feb -> 31 Mar
    const target = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)));
  };
  let cur = new Date(Date.UTC(y, m - 1, d));
  let n = 1;
  let next = step(cur, n);
  // Bounded loop: at most ~1 occurrence per day, and a task more than ten years late is not worth catching up.
  for (let i = 0; after && iso(next) <= after && i < 4000; i++) {
    cur = next;
    n++;
    next = step(cur, n);
  }
  return iso(next);
}

/** Checklist shown inside a task. */
export interface TaskStep { text: string; done: boolean }

/** A repeat copy starts with every step unticked, ready for the next round. */
export const resetSteps = (steps: TaskStep[]): TaskStep[] => steps.map((s) => ({ text: s.text, done: false }));
