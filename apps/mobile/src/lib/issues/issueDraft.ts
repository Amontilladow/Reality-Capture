// Pure rules for the "raise an issue" form: defaults, validation and the request body.
// Kept free of React and native modules so it can be unit tested.

export const ISSUE_TYPES = [
  { value: 'defect', label: 'Defect' },
  { value: 'punch_item', label: 'Punch item' },
  { value: 'safety_observation', label: 'Safety observation' },
  { value: 'quality_hold', label: 'Quality hold' },
  { value: 'coordination_clash', label: 'Coordination clash' },
  { value: 'inspection_point', label: 'Inspection point' },
  { value: 'rfi', label: 'RFI' },
  { value: 'general', label: 'General' },
] as const;

export const DISCIPLINES = ['MEP', 'ARC', 'STR', 'CIV', 'ELE', 'INFRA', 'LANDSCAPE', 'OTHER'] as const;

export const PRIORITIES = [
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
] as const;

export type IssueTypeValue = (typeof ISSUE_TYPES)[number]['value'];
export type DisciplineValue = (typeof DISCIPLINES)[number];
export type PriorityValue = (typeof PRIORITIES)[number]['value'];

export interface IssueDraft {
  title: string;
  description: string;
  issueType: IssueTypeValue;
  discipline: DisciplineValue;
  priority: PriorityValue;
  /** YYYY-MM-DD, the day the issue should be resolved by. */
  deadline: string;
}

export interface CreateIssueBody {
  title: string;
  description?: string;
  issueType: IssueTypeValue;
  discipline: DisciplineValue;
  priority: PriorityValue;
  deadline: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const toDateString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Higher priority gets a shorter default window; the person can change it. */
const DEFAULT_DAYS: Record<PriorityValue, number> = { critical: 1, high: 3, medium: 7, low: 14 };

export function defaultDeadline(now: Date, priority: PriorityValue): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + DEFAULT_DAYS[priority]);
  return toDateString(d);
}

export function emptyDraft(now: Date): IssueDraft {
  return { title: '', description: '', issueType: 'defect', discipline: 'OTHER', priority: 'medium', deadline: defaultDeadline(now, 'medium') };
}

export type DraftErrors = Partial<Record<'title' | 'deadline', string>>;

export function validateDraft(d: IssueDraft, today: string): DraftErrors {
  const errors: DraftErrors = {};
  const title = d.title.trim();
  if (title.length < 3) errors.title = 'Enter a title of at least 3 characters.';
  else if (title.length > 500) errors.title = 'The title must be 500 characters or fewer.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.deadline) || Number.isNaN(Date.parse(`${d.deadline}T00:00:00Z`))) {
    errors.deadline = 'Enter the deadline as YYYY-MM-DD.';
  } else if (d.deadline < today) {
    errors.deadline = 'The deadline cannot be in the past.';
  }
  return errors;
}

/** Midday UTC keeps the calendar day the same in every time zone from the UAE to the Americas. */
export function toCreateBody(d: IssueDraft): CreateIssueBody {
  const description = d.description.trim();
  return {
    title: d.title.trim(),
    ...(description ? { description } : {}),
    issueType: d.issueType,
    discipline: d.discipline,
    priority: d.priority,
    deadline: `${d.deadline}T12:00:00.000Z`,
  };
}
