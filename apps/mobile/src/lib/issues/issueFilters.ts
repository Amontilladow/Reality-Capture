// The quick filters on the Issues list and the query each one sends to the existing issues API.

export type IssueFilter = 'mine' | 'open' | 'overdue' | 'all';

export const ISSUE_FILTERS: { value: IssueFilter; label: string }[] = [
  { value: 'mine', label: 'Assigned to me' },
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'all', label: 'All' },
];

export interface IssueListParams {
  page: number;
  perPage: number;
  status?: string;
  overdue?: boolean;
  myIssues?: boolean;
}

export function issueListParams(filter: IssueFilter, page: number, perPage = 20): IssueListParams {
  const base: IssueListParams = { page, perPage };
  if (filter === 'mine') return { ...base, myIssues: true };
  if (filter === 'open') return { ...base, status: 'open' };
  if (filter === 'overdue') return { ...base, overdue: true };
  return base;
}

const FINISHED = new Set(['closed', 'void', 'resolved']);
export const isFinished = (status: string) => FINISHED.has(status);

export const statusLabel = (status: string) => status.replace(/_/g, ' ');

export function isOverdue(deadline: string | undefined, status: string, now: Date): boolean {
  if (!deadline || isFinished(status)) return false;
  const t = Date.parse(deadline);
  return !Number.isNaN(t) && t < now.getTime();
}
